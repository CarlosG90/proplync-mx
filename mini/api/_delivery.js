/**
 * WebListo Pro · how a shop takes orders: delivery, pickup, payment, zones, couriers
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * The owner's settings for orders (mini_shop, mini_delivery_zones, mini_couriers,
 * supabase/036) and what a buyer is told about them. Panel: ?resource=delivery.
 *
 * WHY ZONES ARE COLONIAS WITH A PRICE, NOT A MAP
 * A local shop already thinks "Centro 30, Reforma 45". It pastes that list. A
 * colonia that isn't there can't be ordered to; the page sends the buyer to ask.
 *
 * WHY ORDERS ARE TAKEN OUTSIDE THE HOURS
 * Selling at 11 p.m. is the point. The page tells the buyer the hours (the browser works
 * out whether it's open: the page can be a cached copy).
 * -----------------------------------------------------------------------------
 */
import { proActive } from './_proplync/_lib/plans.js';
import { TIME_ZONES } from './_agenda.js';
import { notMigrated as noProducts } from './_products.js';

export const SHOP_FIELDS = 'orders_on, delivery, pickup, min_order, days, from_time, to_time, tz, eta, pickup_address, pay_cash, pay_transfer, pay_online, transfer_info';
export const DEFAULT_SHOP = { orders_on: false, delivery: true, pickup: true, min_order: 0, days: [1, 2, 3, 4, 5, 6], from_time: '09:00', to_time: '19:00',
  tz: 'America/Mexico_City', eta: null, pickup_address: null, pay_cash: true, pay_transfer: false, pay_online: false, transfer_info: null };
export const MAX_ZONES = 200;
export const MAX_COURIERS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The tables of 036/037 aren't there yet. */
export const notMigrated = (err) => noProducts(err) || (!!err && (err.code === 'PGRST202' || /mini_(shop|orders|order_items|delivery_zones|couriers|push|connections)/.test(String(err.message)) && /does not exist|schema cache/.test(String(err.message))));

export const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const oneLine = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max + 1);

/** A phone as typed → digits with country code (10 digits = Mexico), or null. Pure. */
export function phoneDigits(v) {
  const s = String(v == null ? '' : v).trim();
  if (!/^[0-9+()\-.\s]{8,30}$/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (d.length === 10 && s[0] !== '+') d = '52' + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

function money(v, max = 1e6) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null;
}

/** The settings form → only the fields sent, checked, or { error }. Pure. */
export function cleanShop(body) {
  const b = body && typeof body === 'object' ? body : {}, out = {};
  for (const k of ['orders_on', 'delivery', 'pickup', 'pay_cash', 'pay_transfer', 'pay_online']) if (b[k] !== undefined) out[k] = b[k] === true;
  if (b.min_order !== undefined) { out.min_order = b.min_order === '' || b.min_order === null ? 0 : money(b.min_order); if (out.min_order === null) return { error: 'invalid_price' }; }
  if (b.days !== undefined) {
    const d = Array.isArray(b.days) ? [...new Set(b.days.map(Number))].sort() : [];
    if (!d.length || d.some((x) => !Number.isInteger(x) || x < 0 || x > 6)) return { error: 'need_day' };
    out.days = d;
  }
  for (const k of ['from_time', 'to_time']) if (b[k] !== undefined) { if (!HHMM.test(String(b[k]))) return { error: 'invalid_hours' }; out[k] = b[k]; }
  if (b.tz !== undefined) { if (!TIME_ZONES.includes(b.tz)) return { error: 'invalid_tz' }; out.tz = b.tz; }
  for (const [k, max] of [['eta', 80], ['pickup_address', 200]]) {
    if (b[k] !== undefined) { const s = oneLine(b[k], max); if (s.length > max) return { error: 'text_too_long' }; out[k] = s || null; }
  }
  if (b.transfer_info !== undefined) {
    const s = String(b.transfer_info == null ? '' : b.transfer_info).replace(/[ \t]+/g, ' ').trim();   // line breaks kept: bank, name, CLABE
    if (s.length > 400) return { error: 'text_too_long' };
    out.transfer_info = s || null;
  }
  return { shop: out };
}

/** Can this shop take orders as set? → the first thing missing, or null. Pure. */
export function shopBlocker(shop, { zones = 0, connected = false } = {}) {
  if (!shop.delivery && !shop.pickup) return 'need_method';
  if (shop.delivery && !zones) return 'need_zone';
  if (shop.pickup && !shop.pickup_address) return 'need_pickup_address';
  if (!shop.pay_cash && !shop.pay_transfer && !shop.pay_online) return 'need_payment';
  if (shop.pay_transfer && !shop.transfer_info) return 'need_transfer_info';
  if (shop.pay_online && !connected) return 'need_mercadopago';
  if (!(shop.from_time < shop.to_time)) return 'invalid_hours';
  return null;
}

/** "Centro 30\nReforma $45.50" → [{ name, key, fee }]; lines without a price are reported. Pure. */
export function zonesFromText(text) {
  const zones = [], bad = [], seen = new Set();
  for (const raw of String(text || '').slice(0, 12000).split(/\n|;/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const free = /^(.*?)[\s:–-]*\b(gratis|sin costo)\.?$/i.exec(line);
    const m = free ? [line, free[1], '0'] : /^(.*?)[\s:=–-]*\$?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:pesos|mxn)?\.?$/i.exec(line);
    const name = m && oneLine(m[1].replace(/[\s:$–-]+$/, ''), 80), fee = m && money(m[2].replace(',', '.'), 1e5), key = plain(name);
    if (!m || !key || name.length > 80 || fee === null) { bad.push(line.slice(0, 60)); continue; }
    if (seen.has(key)) continue;
    seen.add(key); zones.push({ name, key, fee });
  }
  return { zones, bad };
}

/** What the page's cart needs. The bank details are not here: only someone who ordered sees them. Pure. */
export function publicShop(shop, zones) {
  return {
    delivery: shop.delivery && zones.length > 0, pickup: shop.pickup, min: Number(shop.min_order) || 0,
    pay: [shop.pay_cash && 'cash', shop.pay_transfer && 'transfer', shop.pay_online && 'online'].filter(Boolean),
    days: shop.days, from: shop.from_time, to: shop.to_time, tz: shop.tz, eta: shop.eta || null, pickup_address: shop.pickup_address || null,
    zones: zones.map((z) => ({ id: z.id, name: z.name, fee: Number(z.fee) }))
  };
}

/** The shop with its zones, or null when it takes no orders (or 036 isn't applied). */
export async function loadShop(svc, agencyId) {
  const [s, z] = await Promise.all([
    svc.from('mini_shop').select(SHOP_FIELDS).eq('agency_id', agencyId).maybeSingle(),
    svc.from('mini_delivery_zones').select('id, name, key, fee').eq('agency_id', agencyId).order('name', { ascending: true }).limit(MAX_ZONES)
  ]);
  for (const r of [s, z]) if (r.error) { if (notMigrated(r.error)) return null; throw r.error; }
  if (!s.data || !s.data.orders_on) return null;
  return { shop: { ...DEFAULT_SHOP, ...s.data }, zones: z.data || [] };
}

/** GET settings · PUT settings · POST { paste } | { zone } | { courier } · DELETE ?zone= | ?courier= */
export async function handleDelivery(req, res, { auth, svc }, deps = {}) {
  const q = req.query || {}, body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = auth.agencyId;
  const fail = (code, error) => res.status(code).json({ error });
  const read = async () => {
    const [s, z, c, m] = await Promise.all([
      svc.from('mini_shop').select(SHOP_FIELDS).eq('agency_id', id).maybeSingle(),
      svc.from('mini_delivery_zones').select('id, name, key, fee').eq('agency_id', id).order('name', { ascending: true }).limit(MAX_ZONES),
      svc.from('mini_couriers').select('id, name, phone').eq('agency_id', id).order('name', { ascending: true }).limit(MAX_COURIERS),
      svc.from('mini_connections').select('agency_id').eq('agency_id', id).maybeSingle()
    ]);
    for (const r of [s, z, c]) if (r.error) throw r.error;
    if (m.error && !notMigrated(m.error)) throw m.error;
    return { shop: { ...DEFAULT_SHOP, ...(s.data || {}) }, zones: z.data || [], couriers: c.data || [], connected: !!m.data };
  };
  let cur;
  try { cur = await read(); } catch (err) {
    if (!notMigrated(err)) throw err;
    if (req.method === 'GET') { res.status(200).json({ offered: false }); return; }
    fail(503, 'not_ready'); return;
  }
  const out = (c, code = 200, more = {}) => res.status(code).json({ offered: true, time_zones: TIME_ZONES, ...c, online_offered: !!(deps.onlineOffered || (() => false))(), ...more });
  if (req.method === 'GET') { out(cur); return; }

  const ag = await svc.from('agencies').select('pro_until').eq('id', id).maybeSingle();
  if (ag.error) throw ag.error;
  // Turning orders off must always work, also after the plan ends.
  // Same rule as products: settings can be prepared before the first payment; a lapsed shop must renew.
  if (!proActive(ag.data, deps.now) && ag.data?.pro_until && !(req.method === 'PUT' && body.orders_on === false && Object.keys(body).length === 1)) { fail(402, 'upgrade_required'); return; }

  if (req.method === 'PUT') {
    const { shop, error } = cleanShop(body);
    if (error) { fail(400, error); return; }
    const next = { ...cur.shop, ...shop };
    const missing = next.orders_on ? shopBlocker(next, { zones: cur.zones.length, connected: cur.connected }) : null;
    if (missing) { fail(400, missing); return; }
    const { error: uErr } = await svc.from('mini_shop').upsert({ agency_id: id, ...next, updated_at: new Date().toISOString() }, { onConflict: 'agency_id' });
    if (uErr) throw uErr;
    out({ ...cur, shop: next }); return;
  }
  if (req.method === 'POST' && body.courier) {
    const name = oneLine(body.courier.name, 80), phone = phoneDigits(body.courier.phone);
    if (!name || name.length > 80) { fail(400, 'missing_courier_name'); return; }
    if (!phone) { fail(400, 'invalid_phone'); return; }
    if (cur.couriers.length >= MAX_COURIERS) { fail(403, 'too_many'); return; }
    const { error } = await svc.from('mini_couriers').insert({ agency_id: id, name, phone });
    if (error) throw error;
    out(await read(), 201); return;
  }
  if (req.method === 'POST') {
    const { zones, bad } = zonesFromText(body.paste);
    if (!zones.length) { fail(422, 'no_zones'); return; }
    if (new Set([...cur.zones.map((z) => z.key), ...zones.map((z) => z.key)]).size > MAX_ZONES) { fail(403, 'too_many'); return; }
    // Pasting a colonia again updates its price.
    const { error } = await svc.from('mini_delivery_zones').upsert(zones.map((z) => ({ agency_id: id, ...z })), { onConflict: 'agency_id,key' });
    if (error) throw error;
    out(await read(), 201, { saved: zones.length, bad }); return;
  }
  if (req.method === 'DELETE') {
    const table = q.zone ? 'mini_delivery_zones' : 'mini_couriers', row = q.zone || q.courier;
    if (!UUID.test(String(row || ''))) { fail(400, 'invalid_id'); return; }
    if (q.zone && cur.shop.orders_on && cur.shop.delivery && cur.zones.length === 1 && cur.zones[0].id === row) { fail(400, 'need_zone'); return; }
    const { error } = await svc.from(table).delete().eq('id', row).eq('agency_id', id);
    if (error) throw error;
    out(await read()); return;
  }
  fail(405, 'method_not_allowed');
}
