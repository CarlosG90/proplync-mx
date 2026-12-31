/**
 * WebListo Pro · the shop's own Mercado Pago (OAuth)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Buyers pay the shop, not WebListo. The owner presses "Conectar Mercado Pago",
 * approves in Mercado Pago and comes back to /panel with a code; the server trades
 * it for credentials that create orders in the shop's account. No commission.
 *
 * WHY THE CODE COMES BACK TO THE PANEL AND NOT TO A PUBLIC ADDRESS
 * The panel then posts it with the owner's session, and it is only accepted if the
 * signed `state` was made for that same shop. A link sent by someone else can't
 * attach an account to a shop.
 *
 * WHY THE CREDENTIALS ARE ENCRYPTED (AES-256-GCM, MINI_SECRETS_KEY)
 * They can charge in the shop's name. The shop's id is bound to the ciphertext, so
 * a row copied to another shop doesn't open either.
 *
 * WHY THE DAILY JOB RENEWS THEM
 * They last about six months. Renewing a month early, from one place, avoids two
 * requests spending the same renewal code.
 *
 * Off until MP_CLIENT_ID, MP_CLIENT_SECRET and MINI_SECRETS_KEY (32 bytes, base64)
 * exist in Vercel.
 * -----------------------------------------------------------------------------
 */
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { logDegraded } from './_proplync/_lib/health.js';
import { fetchOrder, paidAmount } from './_mercadopago.js';

const API = 'https://api.mercadopago.com';
const AUTH = 'https://auth.mercadopago.com/authorization';
const DAY = 86400000;

function secretKey(env = process.env) {
  const k = Buffer.from(String(env.MINI_SECRETS_KEY || ''), 'base64');
  return k.length === 32 ? k : null;
}
export const connectReady = (env = process.env) => !!(env.MP_CLIENT_ID && env.MP_CLIENT_SECRET && secretKey(env));

export function seal(value, agencyId, env = process.env) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', secretKey(env), iv);
  c.setAAD(Buffer.from(agencyId));
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(text, agencyId, env = process.env) {
  const raw = Buffer.from(String(text).replace(/^v1\./, ''), 'base64');
  const d = createDecipheriv('aes-256-gcm', secretKey(env), raw.subarray(0, 12));
  d.setAAD(Buffer.from(agencyId)); d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
}

const mac = (text, env) => createHmac('sha256', secretKey(env)).update(text).digest('base64url');
export function makeState(agencyId, env = process.env, now = Date.now()) {
  const body = `${agencyId}.${Math.floor(now / 1000) + 900}.${randomBytes(9).toString('base64url')}`;
  return `${body}.${mac('state:' + body, env)}`;
}
/** Was this state made here, for this shop, in the last 15 minutes? Pure. */
export function stateOk(state, agencyId, env = process.env, now = Date.now()) {
  const m = /^(([0-9a-f-]{36})\.(\d+)\.[\w-]+)\.([\w-]+)$/i.exec(String(state || ''));
  if (!m || m[2] !== agencyId || Number(m[3]) * 1000 < now) return false;
  const want = Buffer.from(mac('state:' + m[1], env)), got = Buffer.from(m[4]);
  return want.length === got.length && timingSafeEqual(want, got);
}
// PKCE without storing anything: the verifier is recomputed from the state.
const verifier = (state, env) => mac('pkce:' + state, env);

export function authUrl(agencyId, site, env = process.env, now = Date.now()) {
  const state = makeState(agencyId, env, now);
  return AUTH + '?' + new URLSearchParams({ client_id: env.MP_CLIENT_ID, response_type: 'code', platform_id: 'mp', state, redirect_uri: site + '/panel',
    code_challenge: createHash('sha256').update(verifier(state, env)).digest('base64url'), code_challenge_method: 'S256' });
}

async function tokenCall(params, env, fetchImpl) {
  const r = await fetchImpl(API + '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_id: env.MP_CLIENT_ID, client_secret: env.MP_CLIENT_SECRET, ...params }) });
  const d = await r.json().catch(() => ({}));
  // Only the status: the body of an error can repeat what we sent.
  if (!r.ok || !d.access_token || !d.refresh_token || d.user_id == null) throw new Error('mercadopago_oauth_' + r.status);
  return d;
}
const row = (agencyId, d, env, now) => ({ agency_id: agencyId, provider: 'mercadopago', account_id: String(d.user_id), secret: seal({ a: d.access_token, r: d.refresh_token }, agencyId, env),
  expires_at: new Date(now + (Number(d.expires_in) || 15552000) * 1000).toISOString(), live_mode: d.live_mode !== false, updated_at: new Date(now).toISOString() });

/** GET → { offered, connected } · POST { start } → { url } · POST { code, state } → connected · DELETE → forget it. */
export async function handleConnect(req, res, { auth, svc }, deps = {}) {
  const env = deps.env || process.env, now = deps.now || Date.now(), site = deps.site, id = auth.agencyId;
  if (!connectReady(env)) { res.status(req.method === 'GET' ? 200 : 503).json(req.method === 'GET' ? { offered: false, connected: false } : { error: 'connect_off' }); return; }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (req.method === 'GET') {
    const { data, error } = await svc.from('mini_connections').select('account_id').eq('agency_id', id).maybeSingle();
    if (error) throw error;
    res.status(200).json({ offered: true, connected: !!data }); return;
  }
  if (req.method === 'POST' && b.start) { res.status(200).json({ url: authUrl(id, site, env, now) }); return; }
  if (req.method === 'POST') {
    if (typeof b.code !== 'string' || !b.code || b.code.length > 300 || !stateOk(b.state, id, env, now)) { res.status(400).json({ error: 'connect_expired' }); return; }
    let d;
    try { d = await tokenCall({ grant_type: 'authorization_code', code: b.code, redirect_uri: site + '/panel', code_verifier: verifier(b.state, env) }, env, deps.fetch || fetch); }
    catch (err) { logDegraded('mini:connect', err); res.status(502).json({ error: 'connect_failed' }); return; }
    const { error } = await svc.from('mini_connections').upsert(row(id, d, env, now), { onConflict: 'agency_id' });
    if (error) throw error;
    res.status(201).json({ ok: true, connected: true }); return;
  }
  if (req.method === 'DELETE') {
    // First stop offering the payment, then forget the credentials.
    const { data: s, error: sErr } = await svc.from('mini_shop').select('pay_cash, pay_transfer').eq('agency_id', id).maybeSingle();
    if (sErr) throw sErr;
    if (s) {
      const { error } = await svc.from('mini_shop').update({ pay_online: false, ...(s.pay_cash || s.pay_transfer ? {} : { orders_on: false }) }).eq('agency_id', id);
      if (error) throw error;
    }
    const { error } = await svc.from('mini_connections').delete().eq('agency_id', id);
    if (error) throw error;
    res.status(200).json({ ok: true, connected: false }); return;
  }
  res.status(405).json({ error: 'method_not_allowed' });
}

/** The shop's credential, ready to use, or null when it isn't connected. */
export async function sellerToken(svc, agencyId, env = process.env) {
  if (!secretKey(env)) return null;
  const { data, error } = await svc.from('mini_connections').select('secret').eq('agency_id', agencyId).maybeSingle();
  if (error) throw error;
  return data ? unseal(data.secret, agencyId, env).a : null;
}

/** Daily: renew what ends within a month. */
export async function renewConnections(svc, deps = {}) {
  const env = deps.env || process.env, now = deps.now || Date.now(), out = { due: 0, renewed: 0, failed: 0 };
  if (!connectReady(env)) return out;
  const { data, error } = await svc.from('mini_connections').select('agency_id, secret').lt('expires_at', new Date(now + 30 * DAY).toISOString()).limit(100);
  if (error) throw error;
  for (const c of data || []) {
    out.due++;
    try {
      const d = await tokenCall({ grant_type: 'refresh_token', refresh_token: unseal(c.secret, c.agency_id, env).r }, env, deps.fetch || fetch);
      const { error: uErr } = await svc.from('mini_connections').update(row(c.agency_id, d, env, now)).eq('agency_id', c.agency_id);
      if (uErr) throw uErr;
      out.renewed++;
    } catch (err) { out.failed++; logDegraded('mini:connect-renew', err); }
  }
  return out;
}

const amount = (n) => Number(n).toFixed(2);
export const orderReference = (id) => 'pedido_' + id;

/** The buyer's order as a Checkout Pro order in the shop's account. Pure. */
export function buildShopOrder({ order, items, shopName, site }) {
  const list = items.map((x) => ({ title: `${x.name}${x.variant ? ' · ' + x.variant : ''}`.slice(0, 120), quantity: x.qty, unit_price: amount(x.price) }));
  if (Number(order.fee) > 0) list.push({ title: 'Envío', quantity: 1, unit_price: amount(order.fee) });
  return {
    type: 'online', processing_mode: 'manual', total_amount: amount(order.total), external_reference: orderReference(order.id),
    description: `Pedido ${order.number} · ${shopName}`.slice(0, 150), payer: { email: order.customer_email }, items: list,
    config: { online: { success_url: `${site}/pedido?pago=ok`, pending_url: `${site}/pedido?pago=pendiente`, failure_url: `${site}/pedido?pago=no`, auto_return: 'approved' } }
  };
}

/** → the payment address. The order's id is the idempotency key: a retry never makes a second charge. */
export async function createShopCheckout({ order, items, shopName, site, token, fetchImpl = fetch }) {
  const r = await fetchImpl(API + '/v1/orders', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-idempotency-key': order.id },
    body: JSON.stringify(buildShopOrder({ order, items, shopName, site })) });
  const d = await r.json().catch(() => ({}));
  const url = d.checkout_url || (d.config && d.config.online && d.config.online.checkout_url);
  if (!r.ok || !d.id || !/^https:\/\//.test(String(url))) throw new Error('mercadopago_shop_order_' + r.status);
  return { url, mpOrderId: String(d.id) };
}

/** Is this Mercado Pago order the full payment of ours? → null or the reason it isn't. Pure. */
export function paymentProblem(mp, order) {
  if (!mp || String(mp.id) !== String(order.mp_order_id)) return 'other_order';
  if (mp.external_reference !== orderReference(order.id)) return 'foreign_reference';
  if (mp.status !== 'processed') return 'status_' + (mp.status || 'unknown');
  if (mp.currency && mp.currency !== 'MXN') return 'wrong_currency';
  if (Math.abs(Number(mp.total_amount) - Number(order.total)) >= 0.01) return 'wrong_amount';
  if (Math.abs(paidAmount(mp) - Number(order.total)) >= 0.01) return 'not_fully_paid';
  return null;
}

/**
 * A Mercado Pago order id → is it one of our shops', and is it paid? Read again from Mercado Pago with
 * the shop's own credential: nothing in a notification is trusted. → { found: false } or { found, result, order }.
 */
export async function applyShopPayment(svc, mpOrderId, deps = {}) {
  const { data: order, error } = await svc.from('mini_orders').select('id, agency_id, number, total, paid_at, mp_order_id, customer_name').eq('mp_order_id', String(mpOrderId)).maybeSingle();
  if (error) throw error;
  if (!order) return { found: false };
  if (order.paid_at) return { found: true, result: 'repeated', order };
  const token = await (deps.sellerToken || sellerToken)(svc, order.agency_id, deps.env);
  if (!token) return { found: true, result: 'not_connected', order };
  const mp = await (deps.fetchOrder || fetchOrder)(order.mp_order_id, token);
  const problem = paymentProblem(mp, order);
  if (problem) return { found: true, result: problem, order };
  const { data: result, error: pErr } = await svc.rpc('mini_order_paid', { p_order: order.id, p_mp_order: order.mp_order_id });
  if (pErr) throw pErr;
  return { found: true, result, order };
}
