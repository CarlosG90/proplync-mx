// Mercado Pago Checkout Pro (Orders API) for WebListo (mini/api/_mercadopago.js, mini/api/pay.js, panel.js ?action=checkout):
// an order is believed only after it is read back from Mercado Pago, must be fully paid at the plans.js price, and activates once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const mp = await import('../mini/api/_mercadopago.js');
const { default: payHook } = await import('../mini/api/pay.js');
const { handleCheckout } = await import('../mini/api/panel.js');

const AG = '11111111-2222-4333-8444-555555555555';
const NOW = Date.parse('2026-12-11T12:00:00Z');
const SECRET = 'whsec-test';

function fakeRes() {
  return { statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} };
}
const noLimit = async () => false;

/* Just the Supabase calls applyOrder makes, with a unique index on mini_payments.mp_order_id. */
function fakeSvc(seed) {
  const db = JSON.parse(JSON.stringify(seed));
  const calls = [];
  function q(table) {
    const st = { op: 'select', filters: [], patch: null, row: null };
    const rows = () => (db[table] = db[table] || []).filter((r) => st.filters.every(([c, v]) => r[c] === v));
    const run = () => {
      calls.push([table, st.op]);
      if (st.op === 'insert') {
        if (table === 'mini_payments' && db[table].some((r) => r.mp_order_id === st.row.mp_order_id)) return { error: { code: '23505' } };
        (db[table] = db[table] || []).push({ ...st.row }); return { error: null };
      }
      if (st.op === 'update') { rows().forEach((r) => Object.assign(r, st.patch)); return { error: null }; }
      if (st.op === 'delete') { const keep = new Set(rows()); db[table] = db[table].filter((r) => !keep.has(r)); return { error: null }; }
      return { data: rows(), error: null };
    };
    const b = {
      select() { return b; }, eq(c, v) { st.filters.push([c, v]); return b; },
      insert(r) { st.op = 'insert'; st.row = r; return b; }, update(p) { st.op = 'update'; st.patch = p; return b; },
      delete() { st.op = 'delete'; return b; },
      maybeSingle() { const r = run(); return Promise.resolve({ data: r.data ? r.data[0] || null : null, error: r.error }); },
      then(ok, ko) { return Promise.resolve(run()).then(ok, ko); }
    };
    return b;
  }
  return { db, calls, from: q };
}
const seed = () => ({
  agencies: [{ id: AG, name: 'QA', slug: 'qa', plan: 'mini', plan_expires_at: null, crm_until: null }],
  listings: [{ agency_id: AG, status: 'draft' }, { agency_id: AG, status: 'published' }],
  mini_payments: [], events: []
});
const OID = 'ORD01JQ4S4KY8HWQ6NA5PXB65B3D3';
const paidOrder = (over = {}) => ({
  id: OID, status: 'processed', status_detail: 'accredited', currency: 'MXN', total_amount: '249.00', total_paid_amount: '249.00',
  external_reference: `mini_${AG}_page`, live_mode: true,
  transactions: { payments: [{ id: 'PAY01JQ4S4KY8HWQ6NA5PXB65B3D4', status: 'processed', amount: '249.00', paid_amount: '249.00' }] }, ...over
});

test('reference: round-trips, and refuses anything that is not ours', () => {
  assert.deepEqual(mp.parseReference(mp.makeReference(AG, 'crm')), { agencyId: AG, product: 'crm' });
  assert.match(mp.makeReference(AG, 'page'), /^[A-Za-z0-9_-]{1,64}$/, 'Orders: max 64 chars, letters/digits/-/_');
  for (const bad of ['', 'mini_abc_page', `mini_${AG}_vip`, `other_${AG}_page`, `mini_${AG}_page_x`, `mini:${AG}:page`]) assert.equal(mp.parseReference(bad), null, bad);
});

test('order: Orders API body with the plans.js price as strings, our reference, payer email and return URLs on our site', () => {
  const o = mp.buildOrder({ agency: { id: AG, slug: 'qa' }, product: 'page', email: 'a@b.co', site: 'https://mini.example' });
  assert.equal(o.type, 'online');
  assert.equal(o.processing_mode, 'manual');
  assert.equal(o.total_amount, '249.00');
  assert.equal(o.items[0].unit_price, '249.00');
  assert.equal(o.items[0].quantity, 1);
  assert.equal(o.external_reference, `mini_${AG}_page`);
  assert.equal(o.payer.email, 'a@b.co');
  assert.equal(o.config.online.success_url, 'https://mini.example/panel?mp=ok');
  assert.equal(o.config.online.auto_return, 'approved');
  assert.equal(mp.buildOrder({ agency: { id: AG }, product: 'crm', email: 'a@b.co', site: 'x' }).total_amount, '149.00');
});

test('createCheckout: POST /v1/orders with an idempotency key, returns checkout_url; no email or no URL → error', async () => {
  let call = null;
  const fetchImpl = async (url, init) => { call = { url, init }; return { ok: true, status: 201, json: async () => ({ id: OID, checkout_url: 'https://www.mercadopago.com.mx/checkout/v1/redirect?x=1' }) }; };
  const out = await mp.createCheckout({ agency: { id: AG }, product: 'page', email: 'a@b.co', site: 'https://s', token: 'tok', fetchImpl });
  assert.equal(call.url, 'https://api.mercadopago.com/v1/orders');
  assert.ok(call.init.headers['x-idempotency-key']);
  assert.equal(out.url, 'https://www.mercadopago.com.mx/checkout/v1/redirect?x=1');
  assert.equal(out.orderId, OID);
  await assert.rejects(mp.createCheckout({ agency: { id: AG }, product: 'page', email: '', site: 's', token: 't', fetchImpl }), /payer_email_missing/);
  const bad = async () => ({ ok: false, status: 400, json: async () => ({ message: 'bad' }) });
  await assert.rejects(mp.createCheckout({ agency: { id: AG }, product: 'page', email: 'a@b.co', site: 's', token: 't', fetchImpl: bad }), /mercadopago_order_400/);
});

test('signature: the HMAC Mercado Pago sends passes; a wrong secret, id or missing header fails', () => {
  const ts = '1765454400', rid = 'req-1';
  const v1 = createHmac('sha256', SECRET).update(`id:987;request-id:${rid};ts:${ts};`).digest('hex');
  const signature = `ts=${ts},v1=${v1}`;
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '987', secret: SECRET }), true);
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '988', secret: SECRET }), false);
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '987', secret: 'other' }), false);
  assert.equal(mp.verifySignature({ signature: undefined, requestId: rid, dataId: '987', secret: SECRET }), false);
  // Order ids are alphanumeric: Mercado Pago signs them in lower case.
  const v2 = createHmac('sha256', SECRET).update(`id:${OID.toLowerCase()};request-id:${rid};ts:${ts};`).digest('hex');
  assert.equal(mp.verifySignature({ signature: `ts=${ts},v1=${v2}`, requestId: rid, dataId: OID, secret: SECRET }), true);
  // Forms Mercado Pago's simulator may use instead: the id as sent, or no request-id. Still need the secret.
  const v3 = createHmac('sha256', SECRET).update(`id:${OID};request-id:${rid};ts:${ts};`).digest('hex');
  assert.equal(mp.signatureMatch({ signature: `ts=${ts},v1=${v3}`, requestId: rid, dataId: OID, secret: SECRET }), 'as_sent');
  const v4 = createHmac('sha256', SECRET).update(`id:${OID.toLowerCase()};ts:${ts};`).digest('hex');
  assert.equal(mp.signatureMatch({ signature: `ts=${ts},v1=${v4}`, requestId: rid, dataId: OID, secret: SECRET }), 'lower_no_request_id');
  assert.equal(mp.signatureMatch({ signature: `ts=${ts},v1=${v3}`, requestId: rid, dataId: OID, secret: 'other' }), null);
});

test('checkOrder: only processed, MXN, fully paid at the exact price, and our reference', () => {
  assert.equal(mp.checkOrder(paidOrder()).ok, true);
  assert.equal(mp.checkOrder(paidOrder({ status: 'action_required' })).reason, 'status_action_required');
  assert.equal(mp.checkOrder(paidOrder({ currency: 'USD' })).reason, 'wrong_currency');
  assert.equal(mp.checkOrder(paidOrder({ total_amount: '1.00', total_paid_amount: '1.00' })).reason, 'wrong_amount');
  assert.equal(mp.checkOrder(paidOrder({ total_paid_amount: '100.00' })).reason, 'not_fully_paid');
  assert.equal(mp.checkOrder(paidOrder({ external_reference: 'someone-else' })).reason, 'foreign_reference');
  assert.equal(mp.checkOrder(paidOrder({ external_reference: `mini_${AG}_crm`, total_amount: '149.00', total_paid_amount: '149.00' })).product, 'crm');
  // Without total_paid_amount, the processed payments are summed (a failed attempt does not count).
  const noTotal = paidOrder({ total_paid_amount: undefined, transactions: { payments: [{ id: 'P1', status: 'failed', amount: '249.00' }, { id: 'P2', status: 'processed', paid_amount: '249.00' }] } });
  assert.equal(mp.checkOrder(noTotal).ok, true);
});

test('applyOrder: activates the page 90 days, publishes drafts, and a repeat notification does nothing', async () => {
  const svc = fakeSvc(seed());
  const order = paidOrder();
  const out = await mp.applyOrder(svc, order, mp.checkOrder(order), NOW);
  assert.equal(out.applied, true);
  assert.equal(svc.db.agencies[0].plan_expires_at, '2027-03-11T12:00:00.000Z');
  assert.ok(svc.db.listings.every((l) => l.status === 'published'));
  assert.ok(svc.db.mini_payments[0].applied_at);
  assert.equal(svc.db.mini_payments[0].mp_order_id, OID);
  assert.equal(svc.db.mini_payments[0].mp_payment_id, 'PAY01JQ4S4KY8HWQ6NA5PXB65B3D4');
  assert.equal(svc.db.events[0].name, 'mini_activated');
  const again = await mp.applyOrder(svc, order, mp.checkOrder(order), NOW);
  assert.deepEqual(again, { duplicate: true });
  assert.equal(svc.db.agencies[0].plan_expires_at, '2027-03-11T12:00:00.000Z', 'not extended twice');
});

test('applyOrder: the client list gets 30 days; a non-WebListo agency keeps the payment row for the operator', async () => {
  const svc = fakeSvc(seed());
  const order = paidOrder({ id: 'ORD5', external_reference: `mini_${AG}_crm`, total_amount: '149.00', total_paid_amount: '149.00' });
  await mp.applyOrder(svc, order, mp.checkOrder(order), NOW);
  assert.equal(svc.db.agencies[0].crm_until, '2027-01-10T12:00:00.000Z');

  const s2 = seed(); s2.agencies[0].plan = 'pro';
  const svc2 = fakeSvc(s2);
  const out = await mp.applyOrder(svc2, paidOrder(), mp.checkOrder(paidOrder()), NOW);
  assert.equal(out.reason, 'not_a_mini_page');
  assert.equal(svc2.db.mini_payments.length, 1);
  assert.equal(svc2.db.agencies[0].plan_expires_at, null);
});

function hookReq({ id = OID, signed = true, type = 'order' } = {}) {
  const ts = '1765454400', rid = 'req-9';
  const v1 = createHmac('sha256', SECRET).update(`id:${id.toLowerCase()};request-id:${rid};ts:${ts};`).digest('hex');
  return { method: 'POST', query: { 'data.id': id, type }, body: { type, action: 'order.processed', data: { id } },
    headers: signed ? { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid } : {} };
}
const env = { MERCADOPAGO_ACCESS_TOKEN: 'tok', MERCADOPAGO_WEBHOOK_SECRET: SECRET };

const noShop = async () => ({ found: false });   // not an order of a WebListo Pro shop (test/mini-orders.test.mjs)
test('webhook: unsigned → 401 and Mercado Pago is never called', async () => {
  let fetched = 0;
  const res = fakeRes();
  await payHook(hookReq({ signed: false }), res, { env, enforceRateLimit: noLimit, shopPaid: noShop, getServiceClient: () => ({}), fetchOrder: async () => { fetched++; } });
  assert.equal(res.statusCode, 401);
  assert.equal(fetched, 0);
});

test('webhook: signed + approved → activates, tells the operator; not configured → 503', async () => {
  const svc = fakeSvc(seed());
  const notes = [];
  const res = fakeRes();
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, shopPaid: noShop, fetchOrder: async () => paidOrder(), getServiceClient: () => svc, notifyOperator: async (m) => notes.push(m) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.applied, true);
  assert.ok(svc.db.agencies[0].plan_expires_at);
  assert.match(notes[0].subject, /pago recibido/);

  const r2 = fakeRes();
  await payHook(hookReq(), r2, { env: {}, enforceRateLimit: noLimit });
  assert.equal(r2.statusCode, 503);
});

test('webhook: an unpaid order is acknowledged (200) without touching the database', async () => {
  const svc = fakeSvc(seed());
  const res = fakeRes();
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, shopPaid: noShop, fetchOrder: async () => paidOrder({ status: 'action_required' }), getServiceClient: () => svc, notifyOperator: async () => {} });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ignored, 'status_action_required');
  assert.equal(svc.calls.length, 0);
});

test('webhook: a legacy "payment" notification is acknowledged (200) and never read back', async () => {
  let fetched = 0;
  const res = fakeRes();
  await payHook(hookReq({ id: '987', type: 'payment' }), res, { env, enforceRateLimit: noLimit, shopPaid: noShop, getServiceClient: () => ({}), fetchOrder: async () => { fetched++; } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ignored, 'not_an_order');
  assert.equal(fetched, 0);
});

test('webhook: an order Mercado Pago does not know (their "Simular notificación") → 200, not retried; other read errors → 500', async () => {
  const res = fakeRes();
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, shopPaid: noShop, getServiceClient: () => ({}), fetchOrder: async () => { throw new Error('mercadopago_order_read_404'); } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ignored, 'order_not_found');

  const r400 = fakeRes();
  await payHook(hookReq(), r400, { env, enforceRateLimit: noLimit, shopPaid: noShop, getServiceClient: () => ({}), fetchOrder: async () => { throw new Error('mercadopago_order_read_400'); } });
  assert.equal(r400.statusCode, 200);

  const r2 = fakeRes();
  await payHook(hookReq(), r2, { env, enforceRateLimit: noLimit, shopPaid: noShop, getServiceClient: () => ({}), fetchOrder: async () => { throw new Error('mercadopago_order_read_502'); } });
  assert.equal(r2.statusCode, 500);
});

test('checkout: signed-in WebListo owner gets a Mercado Pago link; no token → 503; bad product → 400', async () => {
  const svc = fakeSvc(seed());
  const auth = async () => ({ agencyId: AG, user: { email: 'o@x.co' } });
  let got = null;
  const res = fakeRes();
  await handleCheckout({ method: 'POST', body: { product: 'page' }, headers: { host: 'mini.example' } }, res, {
    env: { MERCADOPAGO_ACCESS_TOKEN: 'tok' }, enforceRateLimit: noLimit, requireAgencyUser: auth, getServiceClient: () => svc,
    createCheckout: async (a) => { got = a; return { url: 'https://www.mercadopago.com.mx/checkout/x' }; }
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, 'https://www.mercadopago.com.mx/checkout/x');
  assert.equal(got.product, 'page');
  assert.equal(got.agency.id, AG);

  const r2 = fakeRes();
  await handleCheckout({ method: 'POST', body: { product: 'page' }, headers: {} }, r2, { env: {}, enforceRateLimit: noLimit, requireAgencyUser: auth });
  assert.equal(r2.statusCode, 503);
  const r3 = fakeRes();
  await handleCheckout({ method: 'POST', body: { product: 'vip' }, headers: {} }, r3, { env: { MERCADOPAGO_ACCESS_TOKEN: 'tok' }, enforceRateLimit: noLimit, requireAgencyUser: auth });
  assert.equal(r3.statusCode, 400);
});

test('webhook: an order of a WebListo Pro shop is settled there and never read with our own account', async () => {
  const res = fakeRes(); let fetched = 0;
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, getServiceClient: () => ({}), shopPaid: async () => ({ found: true, result: 'paid' }), fetchOrder: async () => { fetched++; } });
  assert.deepEqual([res.statusCode, res.body.shop, fetched], [200, 'paid', 0]);
});
