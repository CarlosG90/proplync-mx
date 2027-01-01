/**
 * WebListo · Mercado Pago Checkout Pro (Orders API): create an order, check it, activate once
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Until now a customer paid by hand and an operator ran `scripts/mini.mjs activate`.
 * With Checkout Pro the customer pays on Mercado Pago's own page (card, OXXO, SPEI,
 * Mercado Pago balance; we never see card data), Mercado Pago calls our webhook
 * (mini/api/pay.js), and the page or the client list switches on by itself.
 *
 *   createCheckout   the panel's "Pagar con Mercado Pago" (mini/api/panel.js ?action=checkout)
 *   verifySignature  the webhook's x-signature check (HMAC-SHA256 with the webhook secret)
 *   checkOrder       pure: is this order paid, in MXN, for the right amount and a known product?
 *   applyOrder       record it once (mini_payments, supabase/028) and extend the paid period
 *
 * WHY ORDERS AND NOT PREFERENCES
 * Mercado Pago labels the Preferences API "legacy": still supported, but new features only
 * ship on Orders and new integrations are told to use it (developers docs, Checkout Pro
 * overview, read 2026-12-20). WebListo had not charged anyone yet, so it starts on Orders:
 * POST /v1/orders (type "online"), the buyer pays at checkout_url, the webhook topic is
 * "order" and data.id is the order id (ORD...). The app's webhook URL and its "Order"
 * event are set in Mercado Pago's panel (Your integrations → WebListo → Webhooks).
 *
 * WHY THE WEBHOOK BODY IS NEVER TRUSTED
 * The notification only says "order <id> changed". We read the order back from
 * Mercado Pago's API with our own token, and the amount and product come from
 * api/_lib/plans.js, not from anything the browser sent. The signature check stops
 * strangers from making us call the API; the API read is what we believe.
 *
 * WHY A PAYMENT ACTIVATES ONCE
 * Mercado Pago retries notifications and sends several per order (one per status change).
 * mini_payments has a unique mp_order_id: the insert is the lock. A second notification hits the unique
 * index (23505) and does nothing. If the activation fails after the insert, the row is
 * removed so Mercado Pago's next retry tries again.
 *
 * Env (WebListo's Vercel project): MERCADOPAGO_ACCESS_TOKEN (production or test credentials),
 * MERCADOPAGO_WEBHOOK_SECRET (Your integrations → Webhooks), MINI_SITE_URL (public address).
 * -----------------------------------------------------------------------------
 */

import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { MINI_PLANS, extendUntil, extendCrm } from './_proplync/_lib/plans.js';

const API = 'https://api.mercadopago.com';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What each product costs and buys. Prices live in plans.js; this only names them. */
export const PRODUCTS = {
  starter: { ...MINI_PLANS.starter, title: 'WebListo · primer mes' },
  page: { ...MINI_PLANS.page, title: 'WebListo · Página por 3 meses' },
  page_year: { ...MINI_PLANS.page_year, title: 'WebListo · Página por 1 año' },
  negocio: { ...MINI_PLANS.negocio, title: 'WebListo · Negocio por 3 meses' },
  page_month: { ...MINI_PLANS.page_month, title: 'WebListo · Página por 1 mes' },
  negocio_month: { ...MINI_PLANS.negocio_month, title: 'WebListo · Negocio por 1 mes' },
  pro_month: { ...MINI_PLANS.pro_month, title: 'WebListo · Tienda por 1 mes' },
  crm: { ...MINI_PLANS.crm, title: 'WebListo · lista de clientes por 1 mes' }
};

/**
 * "mini_<agency uuid>_<product>": the only link between an order and a page. Orders allow
 * at most 64 characters of letters, digits, "-" and "_" (51 at most here). Pure.
 */
export function makeReference(agencyId, product) { return `mini_${agencyId}_${product}`; }
export function parseReference(ref) {
  const m = /^mini_([0-9a-f-]{36})_(starter|page_year|page_month|page|negocio_month|negocio|pro_month|crm)$/i.exec(String(ref || ''));
  return m && UUID.test(m[1]) ? { agencyId: m[1].toLowerCase(), product: m[2].toLowerCase() } : null;
}

export function siteUrl(req) {
  const env = (process.env.MINI_SITE_URL || '').replace(/\/$/, '');
  if (env) return env;
  const host = req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host);
  return host ? `https://${host}` : 'https://weblisto.app';
}

const money = (n) => Number(n).toFixed(2);

/** The Checkout Pro order for one product (Orders API body). Pure, for tests. */
export function buildOrder({ agency, product, email, site }) {
  const p = PRODUCTS[product];
  return {
    type: 'online',
    processing_mode: 'manual',
    total_amount: money(p.amount),
    external_reference: makeReference(agency.id, product),
    description: p.title,
    payer: { email },
    items: [{ title: p.title, quantity: 1, unit_price: money(p.amount), external_code: `mini-${product.replace('_', '-')}` }],
    config: {
      online: {
        success_url: `${site}/panel?mp=ok`,
        pending_url: `${site}/panel?mp=pending`,
        failure_url: `${site}/panel?mp=fail`,
        auto_return: 'approved'
      }
    }
  };
}

/** Create the order and return the URL the customer goes to. Orders require the payer's email. */
export async function createCheckout({ agency, product, email, site, token, fetchImpl = fetch }) {
  if (!email) throw new Error('mercadopago_payer_email_missing');
  const r = await fetchImpl(`${API}/v1/orders`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
    body: JSON.stringify(buildOrder({ agency, product, email, site }))
  });
  const data = await r.json().catch(() => ({}));
  const url = data.checkout_url || (data.config && data.config.online && data.config.online.checkout_url);
  if (!r.ok || !url) throw new Error(`mercadopago_order_${r.status}`);
  return { url, orderId: data.id };
}

/**
 * Mercado Pago's webhook signature: x-signature "ts=<ts>,v1=<hex>" is the HMAC-SHA256 of
 * "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" with the webhook secret. An
 * alphanumeric data.id (order ids are, e.g. ORD01...) is signed in lower case. Pure.
 */
/**
 * Which signed manifest matches x-signature, or null. Mercado Pago documents
 * "id:<data.id, lower case if alphanumeric>;request-id:<x-request-id>;ts:<ts>;", but its panel's
 * order simulator failed that form in production (2026-12-20), so the other forms it could use are
 * tried too: the id as sent, the id from the body, and no request-id. Every form still needs the
 * webhook secret, so accepting one of them lets nobody else in. The name of the form that matched is
 * logged by pay.js, so the list can be cut down to the one Mercado Pago really uses.
 */
export function signatureMatch({ signature, requestId, dataId, bodyId, secret }) {
  if (!signature || !secret || !dataId) return null;
  const parts = Object.fromEntries(String(signature).split(',').map((kv) => kv.split('=').map((x) => x.trim())));
  if (!parts.ts || !parts.v1) return null;
  const got = Buffer.from(String(parts.v1));
  const lower = (x) => (/^[a-z0-9]+$/i.test(String(x)) ? String(x).toLowerCase() : String(x));
  const ids = [['lower', lower(dataId)], ['as_sent', String(dataId)]];
  if (bodyId && String(bodyId) !== String(dataId)) ids.push(['body_lower', lower(bodyId)], ['body_as_sent', String(bodyId)]);
  for (const [name, id] of ids) {
    const forms = requestId
      ? [[name, `id:${id};request-id:${requestId};ts:${parts.ts};`], [`${name}_no_request_id`, `id:${id};ts:${parts.ts};`]]
      : [[name, `id:${id};ts:${parts.ts};`]];
    for (const [form, manifest] of forms) {
      const want = Buffer.from(createHmac('sha256', secret).update(manifest).digest('hex'));
      if (want.length === got.length && timingSafeEqual(want, got)) return form;
    }
  }
  return null;
}

export function verifySignature(args) {
  return signatureMatch(args) !== null;
}

export async function fetchOrder(id, token, fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/v1/orders/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`mercadopago_order_read_${r.status}`);
  return r.json();
}

/** The order's accredited payments (transactions.payments with status "processed"). Pure. */
export function paidPayments(order) {
  const list = (order && order.transactions && Array.isArray(order.transactions.payments)) ? order.transactions.payments : [];
  return list.filter((x) => x && x.status === 'processed');
}

/** What the order actually collected: total_paid_amount, or the sum of its processed payments. Pure. */
export function paidAmount(order) {
  if (order && order.total_paid_amount != null && order.total_paid_amount !== '') return Number(order.total_paid_amount);
  return paidPayments(order).reduce((s, x) => s + Number(x.paid_amount != null ? x.paid_amount : x.amount || 0), 0);
}

/**
 * Is this a paid order we know how to apply? → { ok, agencyId, product, amount } or { ok:false, reason }.
 * Paid = order status "processed" (Mercado Pago: "pago aprobado y acreditado") and the money
 * collected equals the price in plans.js. Pure.
 */
export function checkOrder(order) {
  if (!order || order.id == null) return { ok: false, reason: 'no_order' };
  if (order.status !== 'processed') return { ok: false, reason: 'status_' + (order.status || 'unknown') };
  const ref = parseReference(order.external_reference);
  if (!ref) return { ok: false, reason: 'foreign_reference' };
  if (order.currency && order.currency !== 'MXN') return { ok: false, reason: 'wrong_currency' };
  const want = PRODUCTS[ref.product].amount;
  if (!(Math.abs(Number(order.total_amount) - want) < 0.01)) return { ok: false, reason: 'wrong_amount' };
  if (!(Math.abs(paidAmount(order) - want) < 0.01)) return { ok: false, reason: 'not_fully_paid' };
  return { ok: true, agencyId: ref.agencyId, product: ref.product, amount: want };
}

/**
 * Record a paid order once and extend the period. Returns
 * { applied: true, until } · { duplicate: true } · { applied: false, reason } (kept for the operator).
 */
export async function applyOrder(svc, order, checked, now = Date.now()) {
  const id = String(order.id);
  const pay = paidPayments(order)[0];
  const { error: insErr } = await svc.from('mini_payments').insert({
    mp_order_id: id, mp_payment_id: pay && pay.id != null ? String(pay.id) : null,
    agency_id: checked.agencyId, product: checked.product,
    amount: checked.amount, currency: 'MXN', status: order.status, live_mode: order.live_mode !== false
  });
  if (insErr) {
    if (insErr.code === '23505') return { duplicate: true };
    throw insErr;
  }
  try {
    const { data: agency, error } = await svc.from('agencies')
      .select('id, name, slug, plan, plan_expires_at, crm_until, pro_until').eq('id', checked.agencyId).maybeSingle();
    if (error) throw error;
    // Money arrived for something that is no longer a WebListo page: keep the row, the operator sorts it out.
    if (!agency || String(agency.plan || '').toLowerCase() !== 'mini') return { applied: false, reason: 'not_a_mini_page', agency };

    let until;
    const p = PRODUCTS[checked.product];
    if (checked.product !== 'crm') {
      until = extendUntil(agency.plan_expires_at, 1, now, p.days);
      // One update for both dates: a retry after a failure can't leave the page extended without its CRM.
      const patch = { plan_expires_at: until };
      if (p.crm) patch.crm_until = extendCrm(agency.crm_until, p.days, now);
      if (p.pro) patch.pro_until = extendCrm(agency.pro_until, p.days, now);
      const { error: e1 } = await svc.from('agencies').update(patch).eq('id', agency.id);
      if (e1) throw e1;
      const { error: e2 } = await svc.from('listings').update({ status: 'published' }).eq('agency_id', agency.id).eq('status', 'draft');
      if (e2) throw e2;
    } else {
      until = extendCrm(agency.crm_until, p.days, now);
      const { error: e1 } = await svc.from('agencies').update({ crm_until: until }).eq('id', agency.id);
      if (e1) throw e1;
    }
    await svc.from('mini_payments').update({ applied_at: new Date(now).toISOString() }).eq('mp_order_id', id);
    // For the funnel (scripts/funnel.mjs), the same event names the operator script writes.
    await svc.from('events').insert({
      name: checked.product === 'crm' ? 'mini_crm_activated' : 'mini_activated', page: 'mercadopago', session: agency.id,
      props: { slug: agency.slug, until, mp_order_id: id, product: checked.product }
    });
    return { applied: true, until, agency };
  } catch (err) {
    // Let Mercado Pago's retry try again from a clean slate.
    await svc.from('mini_payments').delete().eq('mp_order_id', id);
    throw err;
  }
}
