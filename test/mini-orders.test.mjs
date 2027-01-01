/* WebListo Pro: placing, following, delivering and paying an order through the real handlers and the real SQL
   (supabase/035-037), plus who may open which link. Mercado Pago is simulated. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { noPostgres as skip, startPostgres, migration } from './helpers/postgres.mjs';

Object.assign(process.env, { SUPABASE_URL: 'http://localhost', SUPABASE_SERVICE_ROLE_KEY: 'test', MP_CLIENT_ID: '1', MP_CLIENT_SECRET: 's', MINI_SECRETS_KEY: Buffer.alloc(32, 7).toString('base64') });
const M = '../mini/api/';
const order = (await import(M + 'order.js')).default;
const O = await import(M + '_orders.js'), D = await import(M + '_delivery.js'), C = await import(M + '_connect.js'), PR = await import(M + '_products.js');
const { cleanSubscription, sendPush } = await import(M + '_push.js');

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-1111-4111-8111-111111111111';
const FOOD = '33333333-0000-4000-8000-000000000001', LEASH = '33333333-0000-4000-8000-000000000002', site = 'https://weblisto.app';
let pg, svc, zone, courier;
const alerts = [], mails = [];
const mk = () => ({ c: 0, b: null, status(c) { this.c = c; return this; }, json(b) { this.b = b; return this; }, setHeader() {} });
const deps = { enforceRateLimit: async () => false, alertOwner: async (...a) => alerts.push(a), sendPush: async () => {}, mailBuyer: async (o, a, k) => mails.push(k) };
const pub = async (body, d = {}) => { const r = mk(); await order({ method: 'POST', body }, r, { ...deps, getServiceClient: () => svc, ...d }); return r; };
const own = async (h, method, body, query = {}, d = {}, agencyId = A) => { const r = mk(); await h({ method, body, query }, r, { auth: { agencyId }, svc }, { mailBuyer: deps.mailBuyer, ...d }); return r; };
const form = (o = {}) => ({ action: 'place', slug: 'huella', client_key: crypto.randomUUID(), items: [{ id: FOOD, qty: 2, price: 1 }], method: 'delivery', zone_id: zone, address: 'Calle 5 #3', name: 'Ana <b>', phone: '238 111 2233', payment: 'cash', expected: 936, ...o });
const stock = () => Number(pg.sql(`select stock from mini_products where id='${FOOD}'`));

before(() => {
  if (skip) return;
  pg = startPostgres(`
    create role anon; create role authenticated; create role service_role;
    create table agencies (id uuid primary key, name text, slug text, logo_url text, whatsapp_number text, plan text, plan_expires_at timestamptz, crm_until timestamptz);
    create function get_my_agency_id() returns uuid language sql as 'select null::uuid';
    create table mini_payments (product text);
    create table mini_cases (id uuid default gen_random_uuid(), agency_id uuid, source text constraint mini_cases_source_check check (true), status text, client_name text, client_phone text, stage text);
    create table mini_bot (agency_id uuid, contact_mode text, faq jsonb);
    ${migration('035_mini_products.sql')}\n${migration('036_mini_orders.sql')}\n${migration('037_mini_connections.sql')}
    insert into agencies (id, name, slug, plan, plan_expires_at, pro_until, whatsapp_number) values
      ('${A}','La Huella','huella','mini','2099-01-01','2099-01-01','+522381234567'), ('${B}','Otra','otra','mini','2099-01-01','2099-01-01',null);
    insert into mini_products (id, agency_id, name, price, stock) values ('${FOOD}','${A}','Croquetas',450.50,3), ('${LEASH}','${A}','Correa',180,null);`);
  svc = pg.client();
});
after(() => { if (pg) pg.stop(); });

test('settings: nothing can be sold until the shop says how it delivers and charges', { skip }, async () => {
  let r = await own(D.handleDelivery, 'GET');
  assert.equal(r.b.shop.orders_on, false);
  assert.equal((await own(D.handleDelivery, 'PUT', { orders_on: true })).b.error, 'need_zone');
  r = await own(D.handleDelivery, 'POST', { paste: 'Centro 30\nReforma: $45.50\nSan José gratis\nsin precio' });
  assert.equal(r.b.saved, 3); assert.deepEqual(r.b.bad, ['sin precio']);
  r = await own(D.handleDelivery, 'POST', { paste: 'CENTRO $35' });
  assert.equal(r.b.zones.length, 3, 'the same colonia changes its price');
  assert.equal((await own(D.handleDelivery, 'PUT', { orders_on: true, pickup_address: 'Av. 1', pay_online: true })).b.error, 'need_mercadopago');
  r = await own(D.handleDelivery, 'PUT', { orders_on: true, pickup_address: 'Av. 1', pay_transfer: true, transfer_info: 'BBVA\nCLABE 123' });
  assert.equal(r.c, 200);
  courier = (await own(D.handleDelivery, 'POST', { courier: { name: 'Luis', phone: '2381112233' } })).b.couriers[0];
  assert.equal(courier.phone, '522381112233');
  const store = await PR.loadStore(svc, A);
  zone = store.shop.zones.find((z) => /centro/i.test(z.name)).id;
  assert.ok(!JSON.stringify(store).includes('CLABE'), 'the bank details are only for who ordered');
  assert.equal((await own(D.handleDelivery, 'DELETE', null, { zone }, {}, B)).b.zones.length, 0);
  assert.equal((await PR.loadStore(svc, A)).shop.zones.length, 3, 'another shop deletes nothing here');
});

test('the buyer\'s form', () => {
  const ok = (o) => O.cleanCheckout({ items: [{ id: FOOD, qty: 1 }], client_key: A, method: 'pickup', payment: 'cash', name: 'Ana', phone: '2381112233', expected: 1, ...o });
  assert.equal(ok().order.phone, '522381112233'); assert.deepEqual(ok({ items: [{ id: FOOD, qty: 1, price: 0 }] }).items, [{ id: FOOD, qty: 1 }]);
  for (const [o, e] of [[{ items: [] }, 'empty_cart'], [{ items: [{ id: FOOD, qty: 1.5 }] }, 'empty_cart'], [{ items: [{ id: FOOD, qty: '2' }] }, 'empty_cart'], [{ name: ' ' }, 'missing_name'], [{ phone: '123' }, 'invalid_phone'],
    [{ email: 'x' }, 'invalid_email'], [{ payment: 'online' }, 'missing_email'], [{ method: 'delivery' }, 'unknown_zone'], [{ method: 'delivery', zone_id: A, address: 'x' }, 'missing_address'], [{ expected: null }, 'total_changed'],
    [{ client_key: 'x' }, 'invalid_request'], [{ notes: 'x'.repeat(401) }, 'text_too_long']]) assert.equal(ok(o).error, e, JSON.stringify(o));
});

test('an order from the cart to the door', { skip }, async () => {
  let r = await pub(form({ expected: 2 }));
  assert.equal(r.c, 409); assert.equal(r.b.error, 'total_changed'); assert.ok(r.b.store.products.length, 'the page gets the new prices');
  r = await pub(form());
  assert.equal(r.c, 201); assert.equal(alerts.length, 1);
  const token = r.b.token;
  assert.equal((await pub(form())).b.error, 'out_of_stock');
  r = await pub({ action: 'track', token });
  assert.equal(r.b.order.total, 936); assert.equal(r.b.order.transfer_info, null);
  for (const bad of [token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA'), 'x', '', null, token.replace(/^./, 'z'), token.split('.')[0]]) assert.equal((await pub({ action: 'track', token: bad })).c, 404);
  assert.equal((await pub({ action: 'courier', token })).c, 404, 'the buyer\'s link does not open the courier\'s page');

  const id = (await own(O.handleOrders, 'GET')).b.orders[0].id, put = (b, d) => own(O.handleOrders, 'PUT', b, { id }, d);
  assert.equal((await own(O.handleOrders, 'GET', null, {}, {}, B)).b.orders.length, 0);
  assert.equal((await own(O.handleOrders, 'PUT', { status: 'accepted' }, { id }, {}, B)).c, 404);
  assert.equal((await put({ status: 'delivered' })).c, 409, 'no step is skipped');
  assert.equal((await put({ status: 'accepted' })).c, 200);
  assert.equal((await pub({ action: 'cancel', token })).c, 409, 'accepted: the buyer has to ask the shop');
  const link = async (c) => (await put({ courier_id: c })).b.order.courier_url;
  const old = (await link(courier.id)).split('#')[1];
  await link(null);
  const now = (await link(courier.id)).split('#')[1];
  assert.equal((await pub({ action: 'courier', token: old })).c, 404, 'reassigning kills the previous link');
  r = await pub({ action: 'courier', token: now });
  assert.equal(r.b.order.collect, 936); assert.equal(r.b.order.address, 'Calle 5 #3');
  for (const status of ['delivered', 'cancelled', 'accepted']) assert.equal((await pub({ action: 'courier', token: now, status })).c, 409, status);
  assert.equal((await pub({ action: 'courier', token: now, status: 'on_way' })).c, 200);
  assert.equal((await pub({ action: 'courier', token: now, status: 'delivered' })).b.order.paid, true, 'cash is collected at the door');
  assert.deepEqual(mails, ['placed', 'on_way']);
  pg.sql(`update mini_orders set updated_at = now() - interval '2 days' where id = '${id}'`);
  r = await pub({ action: 'courier', token: now });
  assert.ok(r.b.order.closed && !r.b.order.address && !r.b.order.phone, 'a day later the link shows no address');
});

test('a transfer shows the account, the buyer can cancel, and is one client however many orders', { skip }, async () => {
  let r = await pub(form({ items: [{ id: FOOD, qty: 1 }], method: 'pickup', payment: 'transfer', expected: 450.5 }));
  const token = r.b.token;
  assert.match((await pub({ action: 'track', token })).b.order.transfer_info, /CLABE/);
  assert.equal(stock(), 0);
  assert.equal((await pub({ action: 'cancel', token })).b.order.status, 'cancelled');
  assert.equal(stock(), 1);
  assert.equal(pg.sql('select count(*) from mini_cases'), '1');
  assert.equal((await pub({ action: 'track', token })).b.order.shop.whatsapp, '+522381234567');
  pg.sql(`insert into mini_bot (agency_id, contact_mode, faq) values ('${A}', 'chat', '[]')`);
  assert.equal((await pub({ action: 'track', token })).b.order.shop.whatsapp, null, 'a hidden number stays hidden');
  assert.equal((await pub(form({ slug: 'nadie' }))).c, 404);
});

test('connecting Mercado Pago: signed for one shop, encrypted at rest, renewed', { skip }, async () => {
  const url = new URL((await own(C.handleConnect, 'POST', { start: true }, {}, { site })).b.url), state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('redirect_uri'), site + '/panel'); assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  let sent;
  const fetchOk = async (u, o) => { sent = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ access_token: 'TOKEN-A', refresh_token: 'R', user_id: 77, expires_in: 100 }) }; };
  const back = (st, who = A) => own(C.handleConnect, 'POST', { code: 'abc', state: st }, {}, { site, fetch: fetchOk }, who);
  assert.equal((await back(state.slice(0, -3) + 'AAA')).b.error, 'connect_expired');
  assert.equal((await back(state, B)).b.error, 'connect_expired', 'a link made for one shop does not work in another');
  assert.equal(C.stateOk(state, A, process.env, Date.now() + 16 * 60000), false);
  assert.equal(sent, undefined);
  assert.equal((await back(state)).c, 201); assert.ok(sent.code_verifier);
  const secret = pg.sql('select secret from mini_connections');
  assert.ok(!Buffer.from(secret.slice(3), 'base64').toString('latin1').includes('TOKEN'));
  assert.throws(() => C.unseal(secret, B)); assert.equal(await C.sellerToken(svc, A), 'TOKEN-A');
  assert.deepEqual(await C.renewConnections(svc, { fetch: fetchOk }), { due: 1, renewed: 1, failed: 0 });
  assert.equal(sent.grant_type, 'refresh_token');
  assert.match(pg.fails('set role authenticated; select * from mini_connections'), /permission denied/);
  assert.equal((await own(D.handleDelivery, 'PUT', { pay_online: true })).c, 200);
});

test('an online order is announced once, when Mercado Pago says it is fully paid', { skip }, async () => {
  let made; const before = alerts.length;
  const online = (d) => pub(form({ items: [{ id: FOOD, qty: 1 }], payment: 'online', email: 'a@b.mx', expected: 485.5 }), d);
  let r = await online({ createShopCheckout: async (a) => { made = a; return { url: 'https://mp.test/pay', mpOrderId: 'ORD1' }; } });
  assert.equal(r.b.pay_url, 'https://mp.test/pay'); assert.equal(made.token, 'TOKEN-A', 'charged in the shop\'s account');
  const token = r.b.token, sum = C.buildShopOrder(made);
  assert.equal(sum.total_amount, '485.50'); assert.equal(sum.items.reduce((s, x) => s + x.quantity * x.unit_price, 0), 485.5);
  assert.equal(alerts.length, before, 'not announced before it is paid');
  const says = (o = {}) => ({ fetchOrder: async () => ({ id: 'ORD1', status: 'processed', external_reference: 'pedido_' + made.order.id, total_amount: '485.50', total_paid_amount: '485.50', ...o }) });
  for (const bad of [{ status: 'action_required' }, { total_amount: '1.00' }, { total_paid_amount: '5' }, { external_reference: 'pedido_x' }, { id: 'ORD2' }, { currency: 'USD' }]) {
    assert.equal((await pub({ action: 'track', token }, says(bad))).b.order.status, 'pending_payment', JSON.stringify(bad));
  }
  r = await pub({ action: 'track', token }, says());
  assert.ok(r.b.order.status === 'new' && r.b.order.paid && !r.b.order.can_cancel); assert.equal(alerts.length, before + 1);
  assert.equal((await O.shopPaid(svc, 'ORD1', { ...deps, ...says() })).result, 'repeated'); assert.equal(alerts.length, before + 1);
  assert.equal((await O.shopPaid(svc, 'ORD-OTHER', deps)).found, false);
  assert.equal((await own(O.handleOrders, 'PUT', { paid: false }, { id: made.order.id })).b.error, 'paid_online');

  pg.sql(`update mini_products set stock = 2 where id = '${FOOD}'`);
  r = await online({ createShopCheckout: async () => { throw new Error('down'); } });
  assert.equal(r.b.error, 'payment_unavailable'); assert.equal(stock(), 2, 'if the payment page can\'t open, nothing stays on hold');
  assert.equal((await own(C.handleConnect, 'DELETE', null, {}, { site })).c, 200);
  assert.ok(!(await PR.loadStore(svc, A)).shop.pay.includes('online'));
});

test('before 036 is applied nothing breaks', async () => {
  const gone = { code: 'PGRST205', message: "Could not find the table 'public.mini_shop' in the schema cache" };
  const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, in: () => q, is: () => q, gte: () => q, maybeSingle: async () => ({ data: null, error: gone }), then: (ok) => Promise.resolve({ data: null, error: gone }).then(ok) };
  const s = { from: () => q, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.mini_expire_orders' } }) };
  assert.equal(await D.loadShop(s, A), null);
  assert.deepEqual(await O.settleOrders(s), { expired: 0, late: 0 });
  assert.equal((await O.shopPaid(s, 'X')).found, false);
  const r = mk(); await D.handleDelivery({ method: 'GET', query: {} }, r, { auth: { agencyId: A }, svc: s }); assert.deepEqual(r.b, { offered: false });
});

test('notifications go only to real browser services, and a dead device is forgotten', async () => {
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  assert.ok(cleanSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys })); assert.ok(cleanSubscription({ endpoint: 'https://web.push.apple.com/x', keys }));
  for (const endpoint of ['https://evil.com/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8080/x', 'https://169.254.169.254/', 'x']) assert.equal(cleanSubscription({ endpoint, keys }), null, endpoint);
  const removed = [], q = { select: () => q, eq: (c, v) => { if (c === 'endpoint') removed.push(v); return q; }, delete: () => q, limit: async () => ({ data: [{ endpoint: 'ok' }, { endpoint: 'dead' }], error: null }), then: (ok) => ok({ error: null }) };
  const out = await sendPush({ from: () => q }, A, { title: 'x' }, { env: { VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' }, webpush: { sendNotification: async (d) => { if (d.endpoint === 'dead') throw Object.assign(new Error('gone'), { statusCode: 410 }); } } });
  assert.equal(out.sent, 1); assert.deepEqual(removed, ['dead']);
  assert.equal((await sendPush(null, A, {}, { env: {} })).sent, 0);
});
