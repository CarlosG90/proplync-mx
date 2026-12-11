/**
 * PropLync Mini · Mercado Pago Checkout Pro: create a checkout, check a payment, activate once
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Until now a customer paid by hand and an operator ran `scripts/mini.mjs activate`.
 * With Checkout Pro the customer pays on Mercado Pago's own page (card, OXXO, SPEI,
 * Mercado Pago balance; we never see card data), Mercado Pago calls our webhook
 * (mini/api/pay.js), and the page or the client list switches on by itself.
 *
 *   createCheckout   the panel's "Pagar con Mercado Pago" (mini/api/panel.js ?action=checkout)
 *   verifySignature  the webhook's x-signature check (HMAC-SHA256 with the webhook secret)
 *   checkPayment     pure: is this payment approved, in MXN, for the right amount and a known product?
 *   applyPayment     record it once (mini_payments, supabase/028) and extend the paid period
 *
 * WHY THE WEBHOOK BODY IS NEVER TRUSTED
 * The notification only says "payment <id> changed". We read the payment back from
 * Mercado Pago's API with our own token, and the amount and product come from
 * api/_lib/plans.js, not from anything the browser sent. The signature check stops
 * strangers from making us call the API; the API read is what we believe.
 *
 * WHY A PAYMENT ACTIVATES ONCE
 * Mercado Pago retries notifications and sends several per payment. mini_payments has
 * a unique mp_payment_id: the insert is the lock. A second notification hits the unique
 * index (23505) and does nothing. If the activation fails after the insert, the row is
 * removed so Mercado Pago's next retry tries again.
 *
 * Env (Mini's Vercel project): MERCADOPAGO_ACCESS_TOKEN (production or test credentials),
 * MERCADOPAGO_WEBHOOK_SECRET (Your integrations → Webhooks), MINI_SITE_URL (public address).
 * -----------------------------------------------------------------------------
 */

import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { MINI_PRICE_MXN, CRM_PRICE_MXN, MINI_PERIOD_DAYS, CRM_PERIOD_DAYS, extendUntil, extendCrm } from './_proplync/_lib/plans.js';

const API = 'https://api.mercadopago.com';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What each product costs and buys. Prices live in plans.js; this only names them. */
export const PRODUCTS = {
  page: { amount: MINI_PRICE_MXN, days: MINI_PERIOD_DAYS, title: 'PropLync Mini · página por 3 meses' },
  crm: { amount: CRM_PRICE_MXN, days: CRM_PERIOD_DAYS, title: 'PropLync Mini · lista de clientes por 1 mes' }
};

/** "mini:<agency uuid>:<product>": the only link between a payment and a page. Pure. */
export function makeReference(agencyId, product) { return `mini:${agencyId}:${product}`; }
export function parseReference(ref) {
  const m = /^mini:([0-9a-f-]{36}):(page|crm)$/i.exec(String(ref || ''));
  return m && UUID.test(m[1]) ? { agencyId: m[1].toLowerCase(), product: m[2] } : null;
}

export function siteUrl(req) {
  const env = (process.env.MINI_SITE_URL || '').replace(/\/$/, '');
  if (env) return env;
  const host = req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host);
  return host ? `https://${host}` : 'https://proplync-mini.vercel.app';
}

/** The Checkout Pro preference for one product. Pure, for tests. */
export function buildPreference({ agency, product, email, site }) {
  const p = PRODUCTS[product];
  return {
    items: [{ id: `mini-${product}`, title: p.title, quantity: 1, unit_price: p.amount, currency_id: 'MXN' }],
    payer: email ? { email } : undefined,
    external_reference: makeReference(agency.id, product),
    back_urls: {
      success: `${site}/panel?mp=ok`,
      pending: `${site}/panel?mp=pending`,
      failure: `${site}/panel?mp=fail`
    },
    auto_return: 'approved',
    notification_url: `${site}/api/pay`,
    statement_descriptor: 'PROPLYNC',
    metadata: { slug: agency.slug, product }
  };
}

/** Create the checkout and return the URL the customer goes to. */
export async function createCheckout({ agency, product, email, site, token, fetchImpl = fetch }) {
  const r = await fetchImpl(`${API}/checkout/preferences`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
    body: JSON.stringify(buildPreference({ agency, product, email, site }))
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.init_point) throw new Error(`mercadopago_preference_${r.status}`);
  return { url: data.init_point, preferenceId: data.id };
}

/**
 * Mercado Pago's webhook signature: x-signature "ts=<ts>,v1=<hex>" is the HMAC-SHA256 of
 * "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" with the webhook secret. Pure.
 */
export function verifySignature({ signature, requestId, dataId, secret }) {
  if (!signature || !secret || !dataId) return false;
  const parts = Object.fromEntries(String(signature).split(',').map((kv) => kv.split('=').map((x) => x.trim())));
  if (!parts.ts || !parts.v1) return false;
  const id = /^[a-z0-9]+$/i.test(String(dataId)) ? String(dataId).toLowerCase() : String(dataId);
  let manifest = `id:${id};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;
  const want = createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(want), b = Buffer.from(String(parts.v1));
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function fetchPayment(id, token, fetchImpl = fetch) {
  const r = await fetchImpl(`${API}/v1/payments/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`mercadopago_payment_${r.status}`);
  return r.json();
}

/** Is this an approved payment we know how to apply? → { ok, agencyId, product, amount } or { ok:false, reason }. Pure. */
export function checkPayment(pay) {
  if (!pay || pay.id == null) return { ok: false, reason: 'no_payment' };
  if (pay.status !== 'approved') return { ok: false, reason: 'status_' + (pay.status || 'unknown') };
  const ref = parseReference(pay.external_reference);
  if (!ref) return { ok: false, reason: 'foreign_reference' };
  if (pay.currency_id !== 'MXN') return { ok: false, reason: 'wrong_currency' };
  const want = PRODUCTS[ref.product].amount;
  if (!(Math.abs(Number(pay.transaction_amount) - want) < 0.01)) return { ok: false, reason: 'wrong_amount' };
  return { ok: true, agencyId: ref.agencyId, product: ref.product, amount: want };
}

/**
 * Record an approved payment once and extend the period. Returns
 * { applied: true, until } · { duplicate: true } · { applied: false, reason } (kept for the operator).
 */
export async function applyPayment(svc, pay, checked, now = Date.now()) {
  const id = String(pay.id);
  const { error: insErr } = await svc.from('mini_payments').insert({
    mp_payment_id: id, agency_id: checked.agencyId, product: checked.product,
    amount: checked.amount, currency: 'MXN', status: pay.status, live_mode: pay.live_mode !== false
  });
  if (insErr) {
    if (insErr.code === '23505') return { duplicate: true };
    throw insErr;
  }
  try {
    const { data: agency, error } = await svc.from('agencies')
      .select('id, name, slug, plan, plan_expires_at, crm_until').eq('id', checked.agencyId).maybeSingle();
    if (error) throw error;
    // Money arrived for something that is no longer a Mini page: keep the row, the operator sorts it out.
    if (!agency || String(agency.plan || '').toLowerCase() !== 'mini') return { applied: false, reason: 'not_a_mini_page', agency };

    let until;
    if (checked.product === 'page') {
      until = extendUntil(agency.plan_expires_at, 1, now);
      const { error: e1 } = await svc.from('agencies').update({ plan_expires_at: until }).eq('id', agency.id);
      if (e1) throw e1;
      const { error: e2 } = await svc.from('listings').update({ status: 'published' }).eq('agency_id', agency.id).eq('status', 'draft');
      if (e2) throw e2;
    } else {
      until = extendCrm(agency.crm_until, CRM_PERIOD_DAYS, now);
      const { error: e1 } = await svc.from('agencies').update({ crm_until: until }).eq('id', agency.id);
      if (e1) throw e1;
    }
    await svc.from('mini_payments').update({ applied_at: new Date(now).toISOString() }).eq('mp_payment_id', id);
    // For the funnel (scripts/funnel.mjs), the same event names the operator script writes.
    await svc.from('events').insert({
      name: checked.product === 'page' ? 'mini_activated' : 'mini_crm_activated', page: 'mercadopago', session: agency.id,
      props: { slug: agency.slug, until, mp_payment_id: id }
    });
    return { applied: true, until, agency };
  } catch (err) {
    // Let Mercado Pago's retry try again from a clean slate.
    await svc.from('mini_payments').delete().eq('mp_payment_id', id);
    throw err;
  }
}
