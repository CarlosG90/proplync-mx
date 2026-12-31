/**
 * WebListo Pro · orders, for people without an account (public)
 * -----------------------------------------------------------------------------
 *   POST { action: 'place', slug, items: [{ id, qty }], method, zone_id, address, name, phone, email,
 *          payment, notes, expected, client_key }   → { token, number, pay_url }
 *        409 { error, detail, store } when a price, the stock or the fee changed: the page shows the new store.
 *   POST { action: 'track' | 'cancel', token }      the buyer's private link (/pedido#token)
 *   POST { action: 'courier', token, status? }      the courier's link (/entrega#token)
 *
 * WHY POST FOR READING TOO
 * The token opens someone's address. In a body it stays out of the access logs.
 *
 * Rules, links and what each person sees: _orders.js. Money and stock: supabase/036.
 * -----------------------------------------------------------------------------
 */
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { pageActive } from './_proplync/_lib/plans.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { loadStore } from './_products.js';
import { DEFAULT_SHOP } from './_delivery.js';
import { loadPageChat } from './_pagechat.js';
import { placeOrder, orderByToken, itemsOf, buyerView, courierView, agencyOf, shopPaid, expireOrders, moveOrder, mailBuyer } from './_orders.js';

const LIMITS = { place: ['mini-order-place', 12], track: ['mini-order-track', 600], cancel: ['mini-order-cancel', 20], courier: ['mini-order-courier', 600] };

export default async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const rule = Object.prototype.hasOwnProperty.call(LIMITS, b.action) ? LIMITS[b.action] : null;
  if (!rule) { res.status(400).json({ error: 'invalid_action' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: rule[0], limit: rule[1], windowSec: 3600 })) return;
  try {
    const svc = (deps.getServiceClient || getServiceClient)();
    if (b.action === 'place') {
      const slug = String(b.slug || '').toLowerCase();
      const agency = /^[a-z0-9][a-z0-9-]{0,79}$/.test(slug) ? await agencyOf(svc, 'slug', slug) : null;
      if (!agency || String(agency.plan || '').toLowerCase() !== 'mini' || !pageActive(agency)) { res.status(404).json({ error: 'not_found' }); return; }
      const out = await placeOrder(svc, agency, b, deps);
      if (out.error) {
        const fresh = out.status === 409 ? { store: await loadStore(svc, agency.id) } : {};
        res.status(out.status).json({ error: out.error, detail: out.detail || null, ...fresh });
        return;
      }
      res.status(201).json({ token: out.token, number: out.order.number, pay_url: out.pay_url });
      return;
    }

    const kind = b.action === 'courier' ? 'courier' : 'buyer';
    let order = await orderByToken(svc, b.token, kind);
    if (!order || (kind === 'courier' && !order.courier_id)) { res.status(404).json({ error: 'not_found' }); return; }
    const again = async () => { order = await orderByToken(svc, b.token, kind); };
    const agency = await agencyOf(svc, 'id', order.agency_id);

    if (kind === 'courier') {
      if (b.status !== undefined) {
        const moved = b.status === 'on_way' || (b.status === 'delivered' && order.status === 'on_way') ? await moveOrder(svc, order, b.status) : null;
        if (!moved) { res.status(409).json({ error: 'order_moved' }); return; }
        order = moved;
        if (b.status === 'on_way') await (deps.mailBuyer || mailBuyer)(order, agency, 'on_way');
      }
      res.status(200).json({ order: courierView(order, (await itemsOf(svc, [order.id]))[order.id] || [], agency) });
      return;
    }

    if (b.action === 'cancel') {
      if (order.paid_at) { res.status(409).json({ error: 'order_moved' }); return; }
      const { data: ok, error } = await svc.rpc('mini_cancel_order', { p_order: order.id, p_from: ['pending_payment', 'new'] });
      if (error) throw error;
      if (!ok) { res.status(409).json({ error: 'order_moved' }); return; }
      await again();
    } else if (order.status === 'pending_payment') {
      // Back from Mercado Pago before their notice arrived: ask them now.
      if (order.mp_order_id) { try { await shopPaid(svc, order.mp_order_id, deps); } catch (err) { logDegraded('mini:order-pay-check', err); } }
      if (new Date(order.expires_at).getTime() < Date.now()) await expireOrders(svc, order.agency_id);
      await again();
    }
    const { data: shop, error: sErr } = await svc.from('mini_shop').select('transfer_info, pickup_address, eta').eq('agency_id', order.agency_id).maybeSingle();
    if (sErr) throw sErr;
    // An owner who shows only the chat has hidden their number everywhere, here too.
    const chat = agency.whatsapp_number ? await (deps.loadPageChat || loadPageChat)(svc, order.agency_id) : null;
    if (chat && chat.mode === 'chat') agency.whatsapp_number = null;
    res.status(200).json({ order: buyerView(order, (await itemsOf(svc, [order.id]))[order.id] || [], shop || DEFAULT_SHOP, agency) });
  } catch (err) {
    logDegraded('mini:order', err);
    res.status(500).json({ error: 'order_failed', detail: safeDetail(err) });
  }
}
