/**
 * WebListo Pro · products and stock (mini_products, supabase/035)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Stage 1 of the store: the owner keeps what they sell and how many are left,
 * and the page shows it. Called from panel.js ?resource=products and from
 * page.js / panel.js preview (loadStore).
 *
 * WHY THE PUBLIC NEVER GETS THE STOCK NUMBER
 * A buyer needs "sold out" or "only 3 left", not the shop's inventory. publicProduct
 * turns the count into that before it leaves the server.
 *
 * WHY IT TOLERATES THE TABLE OR COLUMN MISSING
 * Until 035 is applied there is no store: pages render as before. pro_until is
 * read on its own for the same reason, never added to AGENCY_FIELDS.
 * -----------------------------------------------------------------------------
 */
import { proActive } from './_proplync/_lib/plans.js';
import { loadShop, publicShop } from './_delivery.js';
import { logDegraded } from './_proplync/_lib/health.js';
import { productsFromText } from './_ai.js';

export const PRODUCT_FIELDS = 'id, name, variant, description, price, image, stock, available, sort';
export const MAX_PRODUCTS = 300;
export const MAX_IMPORT = 100;
export const LOW_STOCK = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_URL = /^https:\/\/\S+$/i;

/** 42P01 / 42703 from Postgres, or PostgREST's "not in the schema cache": 035 isn't applied yet. */
export const notMigrated = (err) => !!err && (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(err.code) || /mini_products|pro_until/.test(String(err.message)));

const text = (v, max, code) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') throw new Error('invalid_' + code);
  const s = v.replace(/\s+/g, ' ').trim();
  if (s.length > max) throw new Error(code + '_too_long');
  return s || null;
};

/** The owner's form → a clean row, or { error }. `partial` checks only the fields sent. Pure, for tests. */
export function cleanProduct(body, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const has = (k) => !partial || b[k] !== undefined;
  const out = {};
  try {
    if (has('name')) { out.name = text(b.name, 120, 'name'); if (!out.name) return { error: 'missing_name_product' }; }
    if (has('variant')) out.variant = text(b.variant, 60, 'variant');
    if (has('description')) out.description = text(b.description, 400, 'description');
    if (has('price')) {
      const n = b.price === null || b.price === '' || b.price === undefined || typeof b.price === 'boolean' ? NaN : Number(b.price);
      if (!Number.isFinite(n) || n < 0 || n > 1e7) return { error: 'invalid_price' };
      out.price = Math.round(n * 100) / 100;
    }
    if (has('stock')) {
      if (b.stock === null || b.stock === '' || b.stock === undefined) out.stock = null;
      else {
        const n = Number(b.stock);
        if (!Number.isInteger(n) || n < 0 || n > 100000 || typeof b.stock === 'boolean') return { error: 'invalid_stock' };
        out.stock = n;
      }
    }
    if (has('image')) {
      const u = text(b.image, 1000, 'image');
      if (u && !IMAGE_URL.test(u)) return { error: 'invalid_image' };
      out.image = u;
    }
    if (b.available !== undefined) out.available = b.available !== false;
    if (b.sort !== undefined) {
      const n = Number(b.sort);
      if (!Number.isInteger(n) || n < 0 || n > 100000) return { error: 'invalid_sort' };
      out.sort = n;
    }
  } catch (err) {
    return { error: err.message };
  }
  return { product: out };
}

export const productKey = (p) => `${p.name || ''}|${p.variant || ''}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** A row → what a visitor gets. Pure. */
export function publicProduct(p) {
  const counted = p.stock !== null && p.stock !== undefined;
  return {
    id: p.id, name: p.name, variant: p.variant || null, description: p.description || null,
    price: Number(p.price), image: p.image || null,
    out: counted && p.stock <= 0,
    left: counted && p.stock > 0 && p.stock <= LOW_STOCK ? p.stock : null
  };
}

/** The page's store, or null (not Pro, nothing to show, or not migrated). Never throws: a page must render. */
export async function loadStore(svc, agencyId, now = Date.now(), { preview = false } = {}) {
  try {
    const ag = await svc.from('agencies').select('pro_until').eq('id', agencyId).maybeSingle();
    if (ag.error) { if (!notMigrated(ag.error)) logDegraded('mini:store', ag.error); return null; }
    // The owner's preview also shows a shop never paid for, so they see it before buying. The public page never does.
    if (!proActive(ag.data, now) && !(preview && !ag.data?.pro_until)) return null;
    const { data, error } = await svc.from('mini_products').select(PRODUCT_FIELDS).eq('agency_id', agencyId).eq('available', true)
      .order('sort', { ascending: true }).order('created_at', { ascending: true }).limit(MAX_PRODUCTS);
    if (error) { if (!notMigrated(error)) logDegraded('mini:store', error); return null; }
    if (!data || !data.length) return null;
    // How to order (supabase/036). Without it the page keeps "Pedir" by WhatsApp or chat.
    let s = null;
    try { s = await loadShop(svc, agencyId); } catch (err) { logDegraded('mini:shop', err); }
    return { products: data.map(publicProduct), ...(s ? { shop: publicShop(s.shop, s.zones) } : {}) };
  } catch (err) {
    logDegraded('mini:store', err);
    return null;
  }
}

/**
 * The owner's side. GET: { offered, active, pro_until, products }. POST: one product,
 * { items: [...] } (bulk add, repeats skipped) or { paste } (read a price list; saves nothing).
 * PUT ?id= and DELETE ?id=. Writes need Pro.
 */
export async function handleProducts(req, res, { auth, svc }, deps = {}) {
  const id = req.query && req.query.id;
  if (id !== undefined && !UUID.test(String(id))) { res.status(400).json({ error: 'invalid_id' }); return; }
  const mine = () => svc.from('mini_products');

  const ag = await svc.from('agencies').select('pro_until').eq('id', auth.agencyId).maybeSingle();
  if (ag.error && !notMigrated(ag.error)) throw ag.error;
  const until = (ag.data && ag.data.pro_until) || null;
  const active = proActive(ag.data, deps.now);

  if (req.method === 'GET') {
    // Everyone gets the tab: the shop can be filled and previewed before paying (Tienda, plans.js pro_month).
    if (ag.error) { res.status(200).json({ offered: false, active: false, products: [] }); return; }
    const { data, error } = await mine().select(PRODUCT_FIELDS).eq('agency_id', auth.agencyId)
      .order('sort', { ascending: true }).order('created_at', { ascending: true }).limit(MAX_PRODUCTS);
    if (error) { if (!notMigrated(error)) throw error; res.status(200).json({ offered: false, active: false, products: [] }); return; }
    res.status(200).json({ offered: true, active, pro_until: until, products: data || [], limit: MAX_PRODUCTS });
    return;
  }

  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) { res.status(405).json({ error: 'method_not_allowed' }); return; }
  // Never paid: editing is free (nothing is public until loadStore sees a paid period). Ended: renew to edit.
  if (!active && until) { res.status(402).json({ error: 'upgrade_required' }); return; }

  if (req.method === 'DELETE') {
    if (!id) { res.status(400).json({ error: 'missing_id' }); return; }
    const { data, error } = await mine().delete().eq('id', id).eq('agency_id', auth.agencyId).select('id');
    if (error) throw error;
    if (!data || !data.length) { res.status(404).json({ error: 'not_found' }); return; }
    res.status(200).json({ ok: true });
    return;
  }

  if (req.method === 'PUT' || req.method === 'PATCH') {
    if (!id) { res.status(400).json({ error: 'missing_id' }); return; }
    const { product, error } = cleanProduct(req.body, { partial: true });
    if (error) { res.status(400).json({ error }); return; }
    if (!Object.keys(product).length) { res.status(400).json({ error: 'nothing_to_update' }); return; }
    const { data, error: uErr } = await mine().update({ ...product, updated_at: new Date().toISOString() })
      .eq('id', id).eq('agency_id', auth.agencyId).select(PRODUCT_FIELDS).maybeSingle();
    if (uErr) throw uErr;
    if (!data) { res.status(404).json({ error: 'not_found' }); return; }
    res.status(200).json({ product: data });
    return;
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (body.paste !== undefined) {
    const out = await (deps.productsFromText || productsFromText)(body.paste, deps);
    if (out.busy) { res.status(503).json({ error: 'ai_busy' }); return; }
    if (out.error) { res.status(out.error === 'no_products' ? 422 : 400).json({ error: out.error }); return; }
    res.status(200).json({ products: out.products });
    return;
  }

  const bulk = body.items !== undefined;
  const items = bulk ? body.items : [body];
  if (!Array.isArray(items) || !items.length || items.length > MAX_IMPORT) { res.status(400).json({ error: 'invalid_items' }); return; }
  const rows = [];
  for (const item of items) {
    const { product, error } = cleanProduct(item);
    if (error) { res.status(400).json({ error }); return; }
    rows.push(product);
  }
  const { data: have, error: hErr } = await mine().select('name, variant').eq('agency_id', auth.agencyId).limit(MAX_PRODUCTS);
  if (hErr) throw hErr;
  const count = (have || []).length;
  // A list pasted twice must not double the catalog; a single "add" is the owner's explicit choice.
  const seen = new Set((have || []).map(productKey));
  const fresh = bulk ? rows.filter((r) => !seen.has(productKey(r)) && seen.add(productKey(r))) : rows;
  if (count + fresh.length > MAX_PRODUCTS) { res.status(403).json({ error: 'product_limit_reached', limit: MAX_PRODUCTS }); return; }
  if (!fresh.length) { res.status(200).json({ products: [], skipped: rows.length }); return; }
  const insert = fresh.map((r, i) => ({ ...r, sort: r.sort !== undefined ? r.sort : (count + i) * 10, agency_id: auth.agencyId }));
  const { data, error: iErr } = await mine().insert(insert).select(PRODUCT_FIELDS);
  if (iErr) throw iErr;
  res.status(201).json(bulk ? { products: data || [], skipped: rows.length - fresh.length } : { product: data && data[0] });
}
