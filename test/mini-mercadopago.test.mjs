// Mercado Pago Checkout Pro for Mini (mini/api/_mercadopago.js, mini/api/pay.js, panel.js ?action=checkout):
// a payment is believed only after it is read back from Mercado Pago, must match plans.js, and activates once.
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

/* Just the Supabase calls applyPayment makes, with a unique index on mini_payments.mp_payment_id. */
function fakeSvc(seed) {
  const db = JSON.parse(JSON.stringify(seed));
  const calls = [];
  function q(table) {
    const st = { op: 'select', filters: [], patch: null, row: null };
    const rows = () => (db[table] = db[table] || []).filter((r) => st.filters.every(([c, v]) => r[c] === v));
    const run = () => {
      calls.push([table, st.op]);
      if (st.op === 'insert') {
        if (table === 'mini_payments' && db[table].some((r) => r.mp_payment_id === st.row.mp_payment_id)) return { error: { code: '23505' } };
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
const approved = (over = {}) => ({ id: 987, status: 'approved', currency_id: 'MXN', transaction_amount: 249, external_reference: `mini:${AG}:page`, live_mode: true, ...over });

test('reference: round-trips, and refuses anything that is not ours', () => {
  assert.deepEqual(mp.parseReference(mp.makeReference(AG, 'crm')), { agencyId: AG, product: 'crm' });
  for (const bad of ['', 'mini:abc:page', `mini:${AG}:vip`, `other:${AG}:page`, `mini:${AG}:page:x`]) assert.equal(mp.parseReference(bad), null, bad);
});

test('preference: price from plans.js, MXN, our reference, webhook and return URLs on our site', () => {
  const p = mp.buildPreference({ agency: { id: AG, slug: 'qa' }, product: 'page', email: 'a@b.co', site: 'https://mini.example' });
  assert.equal(p.items[0].unit_price, 249);
  assert.equal(p.items[0].currency_id, 'MXN');
  assert.equal(p.external_reference, `mini:${AG}:page`);
  assert.equal(p.notification_url, 'https://mini.example/api/pay');
  assert.equal(p.back_urls.success, 'https://mini.example/panel?mp=ok');
  assert.equal(mp.buildPreference({ agency: { id: AG }, product: 'crm', site: 'x' }).items[0].unit_price, 149);
});

test('signature: the HMAC Mercado Pago sends passes; a wrong secret, id or missing header fails', () => {
  const ts = '1765454400', rid = 'req-1';
  const v1 = createHmac('sha256', SECRET).update(`id:987;request-id:${rid};ts:${ts};`).digest('hex');
  const signature = `ts=${ts},v1=${v1}`;
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '987', secret: SECRET }), true);
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '988', secret: SECRET }), false);
  assert.equal(mp.verifySignature({ signature, requestId: rid, dataId: '987', secret: 'other' }), false);
  assert.equal(mp.verifySignature({ signature: undefined, requestId: rid, dataId: '987', secret: SECRET }), false);
});

test('checkPayment: only approved, MXN, the exact price and our reference', () => {
  assert.equal(mp.checkPayment(approved()).ok, true);
  assert.equal(mp.checkPayment(approved({ status: 'pending' })).reason, 'status_pending');
  assert.equal(mp.checkPayment(approved({ currency_id: 'USD' })).reason, 'wrong_currency');
  assert.equal(mp.checkPayment(approved({ transaction_amount: 1 })).reason, 'wrong_amount');
  assert.equal(mp.checkPayment(approved({ external_reference: 'someone-else' })).reason, 'foreign_reference');
  assert.equal(mp.checkPayment(approved({ external_reference: `mini:${AG}:crm`, transaction_amount: 149 })).product, 'crm');
});

test('applyPayment: activates the page 90 days, publishes drafts, and a repeat notification does nothing', async () => {
  const svc = fakeSvc(seed());
  const pay = approved();
  const out = await mp.applyPayment(svc, pay, mp.checkPayment(pay), NOW);
  assert.equal(out.applied, true);
  assert.equal(svc.db.agencies[0].plan_expires_at, '2027-03-11T12:00:00.000Z');
  assert.ok(svc.db.listings.every((l) => l.status === 'published'));
  assert.ok(svc.db.mini_payments[0].applied_at);
  assert.equal(svc.db.events[0].name, 'mini_activated');
  const again = await mp.applyPayment(svc, pay, mp.checkPayment(pay), NOW);
  assert.deepEqual(again, { duplicate: true });
  assert.equal(svc.db.agencies[0].plan_expires_at, '2027-03-11T12:00:00.000Z', 'not extended twice');
});

test('applyPayment: the client list gets 30 days; a non-Mini agency keeps the payment row for the operator', async () => {
  const svc = fakeSvc(seed());
  const pay = approved({ id: 5, external_reference: `mini:${AG}:crm`, transaction_amount: 149 });
  await mp.applyPayment(svc, pay, mp.checkPayment(pay), NOW);
  assert.equal(svc.db.agencies[0].crm_until, '2027-01-10T12:00:00.000Z');

  const s2 = seed(); s2.agencies[0].plan = 'pro';
  const svc2 = fakeSvc(s2);
  const out = await mp.applyPayment(svc2, approved(), mp.checkPayment(approved()), NOW);
  assert.equal(out.reason, 'not_a_mini_page');
  assert.equal(svc2.db.mini_payments.length, 1);
  assert.equal(svc2.db.agencies[0].plan_expires_at, null);
});

function hookReq({ id = '987', signed = true } = {}) {
  const ts = '1765454400', rid = 'req-9';
  const v1 = createHmac('sha256', SECRET).update(`id:${id};request-id:${rid};ts:${ts};`).digest('hex');
  return { method: 'POST', query: { type: 'payment', 'data.id': id }, body: {}, headers: signed ? { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid } : {} };
}
const env = { MERCADOPAGO_ACCESS_TOKEN: 'tok', MERCADOPAGO_WEBHOOK_SECRET: SECRET };

test('webhook: unsigned → 401 and Mercado Pago is never called', async () => {
  let fetched = 0;
  const res = fakeRes();
  await payHook(hookReq({ signed: false }), res, { env, enforceRateLimit: noLimit, fetchPayment: async () => { fetched++; } });
  assert.equal(res.statusCode, 401);
  assert.equal(fetched, 0);
});

test('webhook: signed + approved → activates, tells the operator; not configured → 503', async () => {
  const svc = fakeSvc(seed());
  const notes = [];
  const res = fakeRes();
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, fetchPayment: async () => approved(), getServiceClient: () => svc, notifyOperator: async (m) => notes.push(m) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.applied, true);
  assert.ok(svc.db.agencies[0].plan_expires_at);
  assert.match(notes[0].subject, /pago recibido/);

  const r2 = fakeRes();
  await payHook(hookReq(), r2, { env: {}, enforceRateLimit: noLimit });
  assert.equal(r2.statusCode, 503);
});

test('webhook: a pending payment is acknowledged (200) without touching the database', async () => {
  const svc = fakeSvc(seed());
  const res = fakeRes();
  await payHook(hookReq(), res, { env, enforceRateLimit: noLimit, fetchPayment: async () => approved({ status: 'pending' }), getServiceClient: () => svc, notifyOperator: async () => {} });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ignored, 'status_pending');
  assert.equal(svc.calls.length, 0);
});

test('checkout: signed-in Mini owner gets a Mercado Pago link; no token → 503; bad product → 400', async () => {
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
