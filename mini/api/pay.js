/**
 * WebListo · Mercado Pago webhook (Orders API notifications)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * When a customer pays on Mercado Pago's checkout (mini/api/panel.js ?action=checkout),
 * Mercado Pago posts "order <id> changed" here (event "Order (Mercado Pago)"). We check it and switch the page (and the
 * client list, if the plan has it) on for the days in plans.js, with no operator in the loop. The manual "Ya pagué"
 * notice stays for anyone who paid another way.
 *
 *   POST { type: "order", action: "order.processed", data: { id: "ORD..." } }   (type / data.id also read
 *   from the query string). "orders_v2" is accepted too: one Mercado Pago page names the topic that way.
 *
 * ORDER
 *   1. signature (x-signature, HMAC with MERCADOPAGO_WEBHOOK_SECRET): anything unsigned → 401.
 *   2. read the order back from Mercado Pago with our token: never the body.
 *   3. checkOrder: processed, MXN, fully paid at the price in plans.js, our own reference.
 *   4. applyOrder: once per order id (unique index), then tell the operator.
 * Answers 200 to anything we deliberately skip (other topics, unpaid orders), so Mercado
 * Pago stops retrying; 500 only when something failed and a retry could fix it.
 * -----------------------------------------------------------------------------
 */

import { getServiceClient } from './_proplync/_lib/supabase.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { notifyOperator } from './_proplync/_lib/notify.js';
import { shopPaid } from './_orders.js';
import { PRODUCTS, signatureMatch, fetchOrder, checkOrder, applyOrder } from './_mercadopago.js';

const ORDER_TOPICS = new Set(['order', 'orders_v2']);

// One line per notification, so the Vercel log shows what Mercado Pago sent and what we answered
// without a screenshot of their panel. Only the topic, the order id, the status and a reason:
// no headers, no signature, no payer data.
function trace(type, dataId, status, reason) {
  console.log(`[mp-webhook] type=${String(type || '-').slice(0, 20)} id=${String(dataId || '-').slice(0, 40)} -> ${status} ${reason}`);
}

export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-mp-hook', limit: 600, windowSec: 3600 })) return;

  const env = deps.env || process.env;
  const token = env.MERCADOPAGO_ACCESS_TOKEN, secret = env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!token || !secret) { logDegraded('mini:mp-webhook', new Error('mercadopago_not_configured')); res.status(503).json({ error: 'payments_not_configured' }); return; }

  const q = req.query || {}, body = req.body && typeof req.body === 'object' ? req.body : {};
  const type = q.type || q.topic || body.type;
  const dataId = q['data.id'] || (body.data && body.data.id) || q.id;
  if (!ORDER_TOPICS.has(String(type || '')) || !dataId) { trace(type, dataId, 200, 'not_an_order'); res.status(200).json({ ignored: 'not_an_order' }); return; }

  const bodyId = body.data && body.data.id;
  const form = signatureMatch({ signature: req.headers['x-signature'], requestId: req.headers['x-request-id'], dataId, bodyId, secret });
  if (!form) {
    // Logged as degraded: if Mercado Pago's own notifications fail here, paid pages never activate.
    // The shape of the request (never its values) says which part could differ from what we sign.
    const shape = `query_id=${q['data.id'] ? 'yes' : 'no'} body_id=${bodyId ? (String(bodyId) === String(dataId) ? 'same' : 'different') : 'no'} request_id=${req.headers['x-request-id'] ? 'yes' : 'no'}`;
    trace(type, dataId, 401, req.headers['x-signature'] ? `signature_mismatch ${shape}` : 'signature_missing');
    logDegraded('mini:mp-webhook', new Error('bad_signature'));
    res.status(401).json({ error: 'bad_signature' });
    return;
  }

  console.log(`[mp-webhook] signature ok (${form})`);
  try {
    // An order of one of our shops (WebListo Pro) lives in the shop's own account: found by the id we stored, read with its credential.
    const shop = await (deps.shopPaid || shopPaid)((deps.getServiceClient || getServiceClient)(), dataId);
    if (shop.found) {
      if (shop.result === 'wrong_amount' || shop.result === 'foreign_reference' || shop.result === 'not_connected') logDegraded('mini:mp-webhook', new Error('shop_order_' + shop.result));
      trace(type, dataId, 200, 'shop_' + shop.result);
      res.status(200).json({ ok: true, shop: shop.result });
      return;
    }
    let order;
    try {
      order = await (deps.fetchOrder || fetchOrder)(dataId, token);
    } catch (err) {
      // An order Mercado Pago does not know (their panel's "Simular notificación" sends a made-up id,
      // which their API answers with 400 for a malformed id or 404 for an unknown one)
      // is acknowledged: answering 500 would make them retry it for days. Any other read error is
      // still a 500 so a real notification is retried.
      if (/_(400|404)$/.test(String(err && err.message))) { trace(type, dataId, 200, 'order_not_found'); res.status(200).json({ ignored: 'order_not_found' }); return; }
      throw err;
    }
    const checked = checkOrder(order);
    if (!checked.ok) {
      // A real but unusable paid order (wrong amount, someone else's reference) needs a person.
      if (order && order.status === 'processed') {
        await (deps.notifyOperator || notifyOperator)({ subject: 'WebListo: pago de Mercado Pago sin aplicar',
          text: `Orden ${order.id} pagada pero no aplicada (${checked.reason}).\nReferencia: ${order.external_reference || '-'}\nMonto: ${order.total_paid_amount || order.total_amount} ${order.currency || ''}` });
      }
      trace(type, dataId, 200, checked.reason);
      res.status(200).json({ ignored: checked.reason });
      return;
    }
    const svc = (deps.getServiceClient || getServiceClient)();
    const out = await applyOrder(svc, order, checked);
    if (out.duplicate) { trace(type, dataId, 200, 'duplicate'); res.status(200).json({ ok: true, duplicate: true }); return; }
    const a = out.agency || {};
    await (deps.notifyOperator || notifyOperator)({
      subject: out.applied ? `WebListo: pago recibido (${a.name || a.slug || checked.agencyId})` : 'WebListo: pago de Mercado Pago sin aplicar',
      text: out.applied
        ? `${a.name} pagó MXN ${checked.amount} por Mercado Pago (orden ${order.id}).\nCompró: ${PRODUCTS[checked.product].title}. ${checked.product === 'crm' ? 'Lista de clientes activa' : 'Página activa'} hasta ${out.until.slice(0, 10)}. No hace falta hacer nada.`
        : `Orden ${order.id} (MXN ${checked.amount}) para ${checked.agencyId}: ${out.reason}. Revísalo a mano.`
    });
    trace(type, dataId, 200, out.applied ? 'applied' : `not_applied_${out.reason}`);
    res.status(200).json({ ok: true, applied: !!out.applied });
  } catch (err) {
    trace(type, dataId, 500, 'error');
    logDegraded('mini:mp-webhook', err);
    res.status(500).json({ error: 'payment_webhook_failed', detail: safeDetail(err) });
  }
}
