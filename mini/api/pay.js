/**
 * PropLync Mini · Mercado Pago webhook (payment notifications)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * When a customer pays on Mercado Pago's checkout (mini/api/panel.js ?action=checkout),
 * Mercado Pago posts "payment <id> changed" here. We check it and switch the page (90 days)
 * or the client list (30 days) on, with no operator in the loop. The manual "Ya pagué"
 * notice stays for anyone who paid another way.
 *
 *   POST ?type=payment&data.id=<id>   (also accepted in the JSON body: { type, data: { id } })
 *
 * ORDER
 *   1. signature (x-signature, HMAC with MERCADOPAGO_WEBHOOK_SECRET): anything unsigned → 401.
 *   2. read the payment back from Mercado Pago with our token: never the body.
 *   3. checkPayment: approved, MXN, the price in plans.js, our own reference.
 *   4. applyPayment: once per payment id (unique index), then tell the operator.
 * Answers 200 to anything we deliberately skip (other topics, pending payments), so Mercado
 * Pago stops retrying; 500 only when something failed and a retry could fix it.
 * -----------------------------------------------------------------------------
 */

import { getServiceClient } from './_proplync/_lib/supabase.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { notifyOperator } from './_proplync/_lib/notify.js';
import { verifySignature, fetchPayment, checkPayment, applyPayment } from './_mercadopago.js';

export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-mp-hook', limit: 600, windowSec: 3600 })) return;

  const env = deps.env || process.env;
  const token = env.MERCADOPAGO_ACCESS_TOKEN, secret = env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!token || !secret) { logDegraded('mini:mp-webhook', new Error('mercadopago_not_configured')); res.status(503).json({ error: 'payments_not_configured' }); return; }

  const q = req.query || {}, body = req.body && typeof req.body === 'object' ? req.body : {};
  const type = q.type || q.topic || body.type;
  const dataId = q['data.id'] || (body.data && body.data.id) || q.id;
  if (type !== 'payment' || !dataId) { res.status(200).json({ ignored: 'not_a_payment' }); return; }

  const ok = verifySignature({ signature: req.headers['x-signature'], requestId: req.headers['x-request-id'], dataId, secret });
  if (!ok) { res.status(401).json({ error: 'bad_signature' }); return; }

  try {
    const pay = await (deps.fetchPayment || fetchPayment)(dataId, token);
    const checked = checkPayment(pay);
    if (!checked.ok) {
      // A real but unusable approved payment (wrong amount, someone else's reference) needs a person.
      if (pay && pay.status === 'approved') {
        await (deps.notifyOperator || notifyOperator)({ subject: 'Mini: pago de Mercado Pago sin aplicar',
          text: `Pago ${pay.id} aprobado pero no aplicado (${checked.reason}).\nReferencia: ${pay.external_reference || '-'}\nMonto: ${pay.transaction_amount} ${pay.currency_id}` });
      }
      res.status(200).json({ ignored: checked.reason });
      return;
    }
    const svc = (deps.getServiceClient || getServiceClient)();
    const out = await applyPayment(svc, pay, checked);
    if (out.duplicate) { res.status(200).json({ ok: true, duplicate: true }); return; }
    const a = out.agency || {};
    await (deps.notifyOperator || notifyOperator)({
      subject: out.applied ? `Mini: pago recibido (${a.name || a.slug || checked.agencyId})` : 'Mini: pago de Mercado Pago sin aplicar',
      text: out.applied
        ? `${a.name} pagó MXN ${checked.amount} por Mercado Pago (pago ${pay.id}).\n${checked.product === 'page' ? 'Página activa' : 'Lista de clientes activa'} hasta ${out.until.slice(0, 10)}. No hace falta hacer nada.`
        : `Pago ${pay.id} (MXN ${checked.amount}) para ${checked.agencyId}: ${out.reason}. Revísalo a mano.`
    });
    res.status(200).json({ ok: true, applied: !!out.applied });
  } catch (err) {
    logDegraded('mini:mp-webhook', err);
    res.status(500).json({ error: 'payment_webhook_failed', detail: safeDetail(err) });
  }
}
