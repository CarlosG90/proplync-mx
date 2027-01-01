/* WebListo Pro, stage 1 (supabase/035): product rules, the Pro gate, what a visitor gets, and the price-list reader. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { cleanProduct, publicProduct, loadStore, handleProducts, MAX_PRODUCTS } = await import('../mini/api/_products.js');
const { cleanAiProducts, productsFromText } = await import('../mini/api/_ai.js');
const { buildModel, renderPage } = await import('../mini/api/page.js');
const { proActive, MINI_PLANS } = await import('../api/_lib/plans.js');

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const AG = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555';
const NOW = Date.parse('2027-01-10T12:00:00Z'), LATER = '2027-02-10T00:00:00Z', EARLIER = '2027-01-01T00:00:00Z';
const res = () => ({ statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} });

/* Just enough of supabase-js, in memory. `fail` answers a table with an error, as before the migration. */
function fakeSvc(db, fail = {}) {
  let n = 0;
  return { db, from(table) {
    let op = 'select', row = null; const tests = [];
    const add = (fn) => { tests.push(fn); return b; };
    const run = () => {
      if (fail[table]) return { data: null, error: fail[table] };
      const all = (db[table] ||= []), hit = all.filter((r) => tests.every((t) => t(r)));
      if (op === 'insert') {
        const added = (Array.isArray(row) ? row : [row]).map((r) => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, available: true, ...r }));
        all.push(...added); return { data: added, error: null };
      }
      if (op === 'update') { hit.forEach((r) => Object.assign(r, row)); return { data: hit, error: null }; }
      if (op === 'delete') { db[table] = all.filter((r) => !hit.includes(r)); return { data: hit, error: null }; }
      return { data: hit, error: null };
    };
    const b = {
      select: () => b, order: () => b, limit: () => b,
      eq: (c, v) => add((r) => r[c] === v),
      insert(r) { op = 'insert'; row = r; return b; }, update(p) { op = 'update'; row = p; return b; }, delete() { op = 'delete'; return b; },
      maybeSingle: async () => { const r = run(); return { data: r.error ? null : r.data[0] || null, error: r.error }; },
      single: async () => { const r = run(); return { data: r.error ? null : r.data[0], error: r.error }; },
      then: (ok, ko) => Promise.resolve(run()).then(ok, ko)
    };
    return b;
  } };
}
const auth = { agencyId: AG };
async function call(svc, method, { body, id, deps } = {}) {
  const r = res();
  await handleProducts({ method, query: id ? { id } : {}, body }, r, { auth, svc }, { now: NOW, ...deps });
  return r;
}
const pro = (over = {}) => ({ agencies: [{ id: AG, pro_until: LATER }], mini_products: [], ...over });

test('the form: name and price are required, stock is a whole number or not counted', () => {
  const ok = cleanProduct({ name: '  Croquetas   premium ', variant: '10 kg', price: '450.555', stock: '3' }).product;
  assert.deepEqual([ok.name, ok.variant, ok.price, ok.stock], ['Croquetas premium', '10 kg', 450.56, 3]);
  assert.equal(cleanProduct({ name: 'Pan', price: 8, stock: '' }).product.stock, null);
  assert.equal(cleanProduct({ name: 'Pan', price: 0 }).product.price, 0);
  for (const [body, error] of [
    [{ price: 5 }, 'missing_name_product'], [{ name: 'x' }, 'invalid_price'], [{ name: 'x', price: -1 }, 'invalid_price'],
    [{ name: 'x', price: true }, 'invalid_price'], [{ name: 'x', price: 1, stock: 1.5 }, 'invalid_stock'], [{ name: 'x', price: 1, stock: -2 }, 'invalid_stock'],
    [{ name: 'x', price: 1, image: 'javascript:alert(1)' }, 'invalid_image'], [{ name: 'x'.repeat(121), price: 1 }, 'name_too_long']
  ]) assert.equal(cleanProduct(body).error, error, JSON.stringify(body));
  // A partial update touches only what was sent.
  assert.deepEqual(cleanProduct({ stock: 0 }, { partial: true }).product, { stock: 0 });
});

test('a visitor never gets the stock number, only "sold out" or "few left"', () => {
  const row = { id: 'a', name: 'Pan', price: '8.00', stock: 40 };
  const many = publicProduct(row);
  assert.deepEqual([many.price, many.out, many.left, 'stock' in many], [8, false, null, false]);
  assert.equal(publicProduct({ ...row, stock: 0 }).out, true);
  assert.equal(publicProduct({ ...row, stock: 3 }).left, 3);
  assert.deepEqual([publicProduct({ ...row, stock: null }).out, publicProduct({ ...row, stock: null }).left], [false, null]);
});

test('the store shows only for a paid Pro page, hides hidden products, and survives a missing migration', async () => {
  const products = [{ id: '1', agency_id: AG, name: 'Pan', price: 8, stock: null, available: true },
    { id: '2', agency_id: AG, name: 'Oculto', price: 1, available: false }, { id: '3', agency_id: OTHER, name: 'Ajeno', price: 1, available: true }];
  const db = (pro_until) => ({ agencies: [{ id: AG, pro_until }], mini_products: products });
  assert.deepEqual((await loadStore(fakeSvc(db(LATER)), AG, NOW)).products.map((p) => p.name), ['Pan']);
  assert.equal(await loadStore(fakeSvc(db(EARLIER)), AG, NOW), null);
  assert.equal(await loadStore(fakeSvc(db(null)), AG, NOW), null);
  assert.equal(await loadStore(fakeSvc(db(LATER), { agencies: { code: '42703', message: 'column agencies.pro_until does not exist' } }), AG, NOW), null);
  assert.equal(await loadStore(fakeSvc(db(LATER), { mini_products: { code: 'PGRST205', message: 'mini_products' } }), AG, NOW), null);
});

test('writes need Pro; a lapsed owner can still see their products', async () => {
  const lapsed = fakeSvc({ agencies: [{ id: AG, pro_until: EARLIER }], mini_products: [{ id: '1', agency_id: AG, name: 'Pan', price: 8 }] });
  const got = await call(lapsed, 'GET');
  assert.deepEqual([got.body.offered, got.body.active, got.body.products.length], [true, false, 1]);
  assert.equal((await call(lapsed, 'POST', { body: { name: 'x', price: 1 } })).statusCode, 402);
  assert.equal((await call(lapsed, 'DELETE', { id: '00000000-0000-4000-8000-000000000001' })).statusCode, 402);
  const never = await call(fakeSvc({ agencies: [{ id: AG }] }), 'GET');
  // Never paid: the tab is there and the shop can be filled before buying.
  assert.deepEqual([never.body.offered, never.body.active, never.body.products], [true, false, []]);
  assert.equal((await call(fakeSvc({ agencies: [{ id: AG }], mini_products: [] }), 'POST', { body: { name: 'x', price: 1 } })).statusCode, 201);
});

test('bulk add skips repeats, keeps variants apart and respects the limit', async () => {
  const svc = fakeSvc(pro({ mini_products: [{ id: '1', agency_id: AG, name: 'Croquetas', variant: '10 kg', price: 450 }] }));
  const items = [{ name: 'croquetas', variant: '10 KG', price: 450 }, { name: 'Croquetas', variant: '20 kg', price: 800 },
    { name: 'Croquetas', variant: '20 kg', price: 800 }, { name: 'Correa', price: 90, stock: 4 }];
  const r = await call(svc, 'POST', { body: { items } });
  assert.deepEqual([r.statusCode, r.body.products.length, r.body.skipped], [201, 2, 2]);
  assert.ok(svc.db.mini_products.every((p) => p.agency_id === AG));
  const full = fakeSvc(pro({ mini_products: Array.from({ length: MAX_PRODUCTS }, (_, i) => ({ agency_id: AG, name: 'p' + i, price: 1 })) }));
  assert.equal((await call(full, 'POST', { body: { name: 'uno más', price: 1 } })).body.error, 'product_limit_reached');
  assert.equal((await call(svc, 'POST', { body: { items: [] } })).body.error, 'invalid_items');
});

test('an owner can change only their own product', async () => {
  const id = '00000000-0000-4000-8000-00000000000a';
  const svc = fakeSvc(pro({ mini_products: [{ id, agency_id: OTHER, name: 'Ajeno', price: 5 }] }));
  assert.equal((await call(svc, 'PUT', { id, body: { price: 1 } })).statusCode, 404);
  assert.equal((await call(svc, 'DELETE', { id })).statusCode, 404);
  assert.equal(svc.db.mini_products[0].price, 5);
});

test('pasting a list: only lines with a price, nothing saved, busy is not a crash', async () => {
  const list = [{ name: 'Croquetas', variant: '10 kg', price: 450, stock: 3 }, { name: 'Croquetas', variant: '10 kg', price: 450 },
    { name: 'Baño', price: null }, { name: 'Correa', price: '90', stock: -1 }];
  assert.deepEqual(cleanAiProducts(list), [{ name: 'Croquetas', variant: '10 kg', price: 450, stock: 3 }, { name: 'Correa', variant: null, price: 90, stock: null }]);
  const groqChat = async () => ({ choices: [{ message: { content: JSON.stringify({ products: list }) } }] });
  assert.equal((await productsFromText('Croquetas 10 kg $450', { groqChat })).products.length, 2);
  assert.equal((await productsFromText('hola', { groqChat })).error, 'text_too_short');
  assert.equal((await productsFromText('lista larga de cosas', { groqChat: async () => { throw new Error('429 rate'); } })).busy, true);
  const svc = fakeSvc(pro());
  const r = await call(svc, 'POST', { body: { paste: 'Croquetas 10 kg $450' }, deps: { groqChat } });
  assert.equal(r.body.products.length, 2);
  assert.equal(svc.db.mini_products.length, 0);
});

test('the page: store in the model only when there is one, and its preview names the products', () => {
  const agency = { name: 'Mascotas', slug: 'mascotas', plan: 'mini', plan_expires_at: new Date(Date.now() + 864e5).toISOString(), business_type: 'commerce', services: [] };
  assert.equal('store' in buildModel(agency, []), false);
  const model = buildModel(agency, [], Date.now(), { store: { products: [publicProduct({ id: '1', name: 'Croquetas', price: 450, image: 'https://x/y.jpg', stock: 2 })] } });
  const html = renderPage(read('mini/p.html'), model);
  assert.match(html, /og:title" content="Mascotas · Productos"/);
  assert.match(html, /og:image" content="https:\/\/x\/y.jpg"/);
  // A paused page shows nothing to buy.
  assert.equal('store' in buildModel({ ...agency, plan_expires_at: '2020-01-01T00:00:00Z' }, [], Date.now(), { store: model.store }), false);
});

test('Tienda is on sale, and only the server may write products', () => {
  assert.equal(MINI_PLANS.pro_month.sold, true);
  assert.equal(proActive({ pro_until: LATER }, NOW), true);
  assert.equal(proActive({}, NOW), false);
  const sql = read('supabase/035_mini_products.sql');
  assert.match(sql, /enable row level security/);
  assert.ok(!/for (insert|update|delete)/.test(sql));
});

test('a shop never paid can be filled and previewed, but the public sees nothing', async () => {
  const db = { agencies: [{ id: AG, pro_until: null }], mini_products: [{ id: '1', agency_id: AG, name: 'Pan', price: 8, available: true }] };
  assert.equal(await loadStore(fakeSvc(db), AG, NOW), null);
  assert.equal((await loadStore(fakeSvc(db), AG, NOW, { preview: true })).products.length, 1);
  db.agencies[0].pro_until = EARLIER;
  assert.equal(await loadStore(fakeSvc(db), AG, NOW, { preview: true }), null);
});
