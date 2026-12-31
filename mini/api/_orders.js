/**
 * WebListo Pro · orders: placing, following, the courier's link and the owner's list
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * mini_place_order (supabase/036) decides price, stock, fee and total. This file
 * checks what the buyer typed, calls it, and shapes what each person may see:
 *   buyer    (/pedido#…)   their order, and the shop's bank details if they pay by transfer
 *   courier  (/entrega#…)  where to go and what to collect, until a day after delivery
 *   owner    (panel)       everything
 *
 * WHY THE LINKS ARE SIGNED AND SIT AFTER THE "#"
 * A buyer has no account. The link is the order's id plus a signature made with a
 * server key and a random salt of that order, so it can't be guessed or made from
 * another link. What follows "#" never reaches server logs or the Referer.
 *
 * WHY EVERY STATUS CHANGE NAMES THE STATE IT COMES FROM
 * The owner, the courier and the buyer press buttons at the same time. The update
 * only applies if the order is still where that person saw it.
 * -----------------------------------------------------------------------------
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { proActive, crmActive } from './_proplync/_lib/plans.js';
import { logDegraded } from './_proplync/_lib/health.js';
import { alertOwner, alertEmail } from './_pagechat.js';
import { sendPush, pushKey } from './_push.js';
import { sellerToken, createShopCheckout, applyShopPayment } from './_connect.js';
import { phoneDigits, notMigrated } from './_delivery.js';

const DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ORDER_FIELDS = 'id, agency_id, number, status, method, payment, paid_at, attention, customer_name, customer_phone, customer_email, zone_name, address, notes, ' +
  'subtotal, fee, total, courier_id, salt, courier_salt, mp_order_id, pay_url, expires_at, created_at, updated_at';
const ITEM_FIELDS = 'order_id, product_id, name, variant, price, qty';
export const OPEN = ['pending_payment', 'new', 'accepted', 'ready', 'on_way'];
// Order alerts have their own cap: a shop can sell more than a page gets questions.
export const MAX_ORDER_ALERTS = 30;
// Codes raised by mini_place_order. All are "what you saw changed": the page reloads the store and asks again.
const PLACE_CODES = ['orders_off', 'empty_cart', 'not_available', 'out_of_stock', 'unknown_zone', 'below_minimum', 'bad_method', 'bad_payment', 'total_changed'];
const money = (n) => 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const siteOf = (env = process.env) => (env.MINI_SITE_URL || 'https://weblisto.app').replace(/\/$/, '');

/* ── Links ─────────────────────────────────────────────────────────────────── */
const sign = (kind, id, salt) => createHmac('sha256', 'weblisto-orders:' + process.env.SUPABASE_SERVICE_ROLE_KEY).update(`${kind}:${id}:${salt}`).digest('base64url');
export const orderToken = (o) => `${o.id}.${sign('buyer', o.id, o.salt)}`;
export const courierToken = (o) => `${o.id}.${sign('courier', o.id, o.courier_salt)}`;
export const trackUrl = (o) => `${siteOf()}/pedido#${orderToken(o)}`;
export const courierUrl = (o) => `${siteOf()}/entrega#${courierToken(o)}`;

/** The order a link opens, or null. kind 'buyer' | 'courier'. */
export async function orderByToken(svc, token, kind) {
  const m = /^([0-9a-f-]{36})\.([\w-]{43})$/i.exec(String(token || ''));
  if (!m || !UUID.test(m[1])) return null;
  const { data, error } = await svc.from('mini_orders').select(ORDER_FIELDS).eq('id', m[1].toLowerCase()).maybeSingle();
  if (error) { if (notMigrated(error)) return null; throw error; }
  if (!data) return null;
  const want = Buffer.from(sign(kind, data.id, kind === 'courier' ? data.courier_salt : data.salt)), got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? data : null;
}

export async function itemsOf(svc, ids) {
  if (!ids.length) return {};
  const { data, error } = await svc.from('mini_order_items').select(ITEM_FIELDS).in('order_id', ids).order('name', { ascending: true }).limit(5000);
  if (error) throw error;
  const out = {};
  for (const x of data || []) (out[x.order_id] ||= []).push({ name: x.name, variant: x.variant || null, price: Number(x.price), qty: x.qty });
  return out;
}

/* ── The buyer's form ──────────────────────────────────────────────────────── */
/** → { items, order, expected } or { error }. Prices are ignored if sent: only ids and quantities count. Pure. */
export function cleanCheckout(body) {
  const b = body && typeof body === 'object' ? body : {};
  const t = (v, max) => { const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return s.length > max ? null : s; };
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length || items.length > 60) return { error: 'empty_cart' };
  const clean = [];
  for (const x of items) {
    const qty = x && typeof x.qty === 'number' ? x.qty : NaN;
    if (!x || !UUID.test(String(x.id)) || !Number.isInteger(qty) || qty < 1 || qty > 99) return { error: 'empty_cart' };
    clean.push({ id: String(x.id).toLowerCase(), qty });
  }
  if (!UUID.test(String(b.client_key || ''))) return { error: 'invalid_request' };
  if (b.method !== 'delivery' && b.method !== 'pickup') return { error: 'bad_method' };
  if (!['cash', 'transfer', 'online'].includes(b.payment)) return { error: 'bad_payment' };
  const name = t(b.name, 120), phone = phoneDigits(b.phone), email = t(b.email, 160), address = t(b.address, 300), notes = t(b.notes, 400);
  if (name === '') return { error: 'missing_name' };
  if ([name, email, address, notes].includes(null)) return { error: 'text_too_long' };
  if (!phone) return { error: 'invalid_phone' };
  if (email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return { error: 'invalid_email' };
  if (b.payment === 'online' && !email) return { error: 'missing_email' };
  if (b.method === 'delivery' && !UUID.test(String(b.zone_id || ''))) return { error: 'unknown_zone' };
  if (b.method === 'delivery' && address.length < 5) return { error: 'missing_address' };
  const expected = Number(b.expected);
  if (b.expected == null || !Number.isFinite(expected)) return { error: 'total_changed' };
  return { items: clean, expected: Math.round(expected * 100) / 100, order: { client_key: b.client_key, method: b.method, payment: b.payment, name, phone,
    email: email || null, zone_id: b.method === 'delivery' ? b.zone_id : null, address: b.method === 'delivery' ? address : null, notes: notes || null } };
}

/* ── What each person sees ─────────────────────────────────────────────────── */
const base = (o, items) => ({ number: o.number, status: o.status, method: o.method, payment: o.payment, paid: !!o.paid_at, items: items || [],
  subtotal: Number(o.subtotal), fee: Number(o.fee), total: Number(o.total), created_at: o.created_at, updated_at: o.updated_at });

export function buyerView(o, items, shop, agency) {
  const owes = !o.paid_at && !['cancelled', 'expired'].includes(o.status);
  return { ...base(o, items), zone: o.zone_name, address: o.address, notes: o.notes, name: o.customer_name,
    pay_url: o.status === 'pending_payment' ? o.pay_url : null, expires_at: o.status === 'pending_payment' ? o.expires_at : null,
    transfer_info: o.payment === 'transfer' && owes ? shop.transfer_info || null : null,
    pickup_address: o.method === 'pickup' ? shop.pickup_address || null : null, eta: shop.eta || null,
    can_cancel: !o.paid_at && ['pending_payment', 'new'].includes(o.status),
    shop: { name: agency.name, slug: agency.slug, logo: agency.logo_url || null, whatsapp: agency.whatsapp_number || null } };
}

export function courierView(o, items, agency, now = Date.now()) {
  const over = ['delivered', 'cancelled'].includes(o.status) && now - new Date(o.updated_at).getTime() > DAY;
  const v = { number: o.number, status: o.status, shop: { name: agency.name, logo: agency.logo_url || null, whatsapp: agency.whatsapp_number || null } };
  // A day later the link stops showing someone's address.
  if (over) return { ...v, closed: true };
  return { ...v, items, zone: o.zone_name, address: o.address, notes: o.notes, name: o.customer_name, phone: o.customer_phone,
    total: Number(o.total), payment: o.payment, paid: !!o.paid_at, collect: o.paid_at || o.payment !== 'cash' ? 0 : Number(o.total) };
}

/* ── Telling people ────────────────────────────────────────────────────────── */
const describe = (items) => items.map((x) => `${x.qty} × ${x.name}${x.variant ? ' (' + x.variant + ')' : ''}`).join(', ');
const PAY = { cash: 'Efectivo', transfer: 'Transferencia', online: 'Mercado Pago' };

/** Once per order: phone notification and email to the owner, email to the buyer, and the buyer in "Clientes". */
export async function announce(svc, order, items, agency, deps = {}) {
  const jobs = [
    (async () => {
      const { count } = await svc.from('mini_orders').select('id', { count: 'exact', head: true }).eq('agency_id', order.agency_id).gte('created_at', new Date(Date.now() - DAY).toISOString());
      if ((count || 0) > MAX_ORDER_ALERTS) return;
      await (deps.alertOwner || alertOwner)(order.agency_id, `Pedido ${order.number}: ${money(order.total)}`, [
        ['Cliente', order.customer_name], ['WhatsApp', '+' + order.customer_phone], ['Productos', describe(items)],
        ['Entrega', order.method === 'pickup' ? 'Pasa a recoger' : [order.zone_name, order.address].filter(Boolean).join(' · ')],
        ['Pago', PAY[order.payment] + (order.paid_at ? ' (pagado)' : '')], ...(order.notes ? [['Nota', order.notes]] : [])
      ], undefined, null, '/panel?tab=pedidos');
    })(),
    // No name or address on a lock screen.
    (deps.sendPush || sendPush)(svc, order.agency_id, { title: `Pedido ${order.number}: ${money(order.total)}`, body: describe(items).slice(0, 140), url: '/panel?tab=pedidos', tag: 'pedido-' + order.id }),
    (deps.mailBuyer || mailBuyer)(order, agency, 'placed'),
    clientFromOrder(svc, order, agency)
  ];
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') logDegraded('mini:order-announce', r.reason);
}

const MAIL = {
  placed: ['Recibimos tu pedido', 'Te avisamos por correo cuando avance. Puedes seguirlo aquí:'],
  on_way: ['Tu pedido va en camino', 'Puedes seguirlo aquí:'],
  ready: ['Tu pedido está listo para recoger', 'Aquí está la dirección y el detalle:'],
  cancelled: ['Tu pedido fue cancelado', 'Si tienes dudas, escríbele al negocio. Aquí está el detalle:']
};
/** Only if the buyer left an email. Never throws. */
export async function mailBuyer(order, agency, kind, fetchImpl = fetch) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !order.customer_email || !MAIL[kind]) return { sent: false };
  try {
    const subject = `${MAIL[kind][0]} · ${agency.name}`, url = trackUrl(order);
    const m = alertEmail({ subject, rows: [['Pedido', order.number], ['Total', money(order.total)], ['Siguiente', MAIL[kind][1]]], action: { label: 'Ver mi pedido', url } });
    const text = `${subject}\n\nPedido ${order.number} · Total ${money(order.total)}\n${MAIL[kind][1]}\n${url}`;
    // The alert template ends with the owner's panel button; a buyer has no panel.
    const html = m.html.replace(/<a href="[^"]*\/panel"[^>]*>[^<]*<\/a>/, '').replace('<b>Siguiente:</b> ', '');
    const r = await fetchImpl('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: 'WebListo <no-responder@weblisto.app>', to: [order.customer_email], subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 200), html, text }) });
    if (!r.ok) throw new Error('resend_' + r.status);
    return { sent: true };
  } catch (err) { logDegraded('mini:order-mail', err); return { sent: false }; }
}

/** A buyer the shop doesn't have yet becomes a client; nothing about amounts, which live in the order. */
async function clientFromOrder(svc, order, agency) {
  if (!crmActive(agency) && !proActive(agency)) return;
  const { data, error } = await svc.from('mini_cases').select('id').eq('agency_id', order.agency_id).eq('client_phone', order.customer_phone).limit(1);
  if (error) throw error;
  if (data && data.length) return;
  const { error: iErr } = await svc.from('mini_cases').insert({ agency_id: order.agency_id, source: 'order', status: 'lead', client_name: order.customer_name, client_phone: order.customer_phone, stage: null });
  if (iErr) throw iErr;
}

export async function expireOrders(svc, agencyId = null) {
  const { data, error } = await svc.rpc('mini_expire_orders', { p_agency: agencyId });
  if (error) { if (!notMigrated(error)) logDegraded('mini:orders-expire', error); return 0; }
  return data || 0;
}

/* ── Placing ───────────────────────────────────────────────────────────────── */
/** → { order, token, pay_url } or { error, detail, status }. */
export async function placeOrder(svc, agency, body, deps = {}) {
  const c = cleanCheckout(body);
  if (c.error) return { error: c.error, status: 400 };
  await expireOrders(svc, agency.id);
  const { data: order, error } = await svc.rpc('mini_place_order', { p_agency: agency.id, p_items: c.items, p_order: c.order, p_expected: c.expected });
  if (error) {
    const code = PLACE_CODES.find((x) => error.message === x);
    if (code) return { error: code, detail: error.details || null, status: 409 };
    if (notMigrated(error)) return { error: 'orders_off', status: 409 };
    throw error;
  }
  const items = (await itemsOf(svc, [order.id]))[order.id] || [];
  if (order.payment === 'online' && order.status === 'pending_payment' && !order.pay_url) {
    try {
      const token = await (deps.sellerToken || sellerToken)(svc, agency.id);
      if (!token) throw new Error('shop_not_connected');
      const { url, mpOrderId } = await (deps.createShopCheckout || createShopCheckout)({ order, items, shopName: agency.name, site: siteOf(), token });
      const { error: uErr } = await svc.from('mini_orders').update({ mp_order_id: mpOrderId, pay_url: url }).eq('id', order.id);
      if (uErr) throw uErr;
      order.pay_url = url;
    } catch (err) {
      logDegraded('mini:shop-checkout', err);
      await svc.rpc('mini_cancel_order', { p_order: order.id, p_from: ['pending_payment'] });
      return { error: 'payment_unavailable', status: 502 };
    }
  }
  // An online order is announced when it is paid; a repeated tap was announced the first time.
  if (order.status === 'new' && !order.repeated) await announce(svc, order, items, agency, deps);
  return { order, token: orderToken(order), pay_url: order.status === 'pending_payment' ? order.pay_url : null };
}

const AGENCY = 'id, name, slug, logo_url, whatsapp_number, plan, plan_expires_at, pro_until, crm_until';
export async function agencyOf(svc, column, value) {
  const { data, error } = await svc.from('agencies').select(AGENCY).eq(column, value).maybeSingle();
  if (error) { if (notMigrated(error)) return null; throw error; }
  return data;
}

/** After Mercado Pago says "paid" (webhook, or the buyer coming back): announce it once. */
export async function shopPaid(svc, mpOrderId, deps = {}) {
  let out;
  try { out = await (deps.applyShopPayment || applyShopPayment)(svc, mpOrderId, deps); } catch (err) { if (notMigrated(err)) return { found: false }; throw err; }
  if (out.found && (out.result === 'paid' || out.result === 'late')) {
    const { data: order } = await svc.from('mini_orders').select(ORDER_FIELDS).eq('id', out.order.id).maybeSingle();
    if (order) await announce(svc, order, (await itemsOf(svc, [order.id]))[order.id] || [], await agencyOf(svc, 'id', order.agency_id), deps);
  }
  return out;
}

/** Daily: give back what nobody paid, and look again at late payments whose notice never came. */
export async function settleOrders(svc, deps = {}) {
  const expired = await expireOrders(svc);
  const { data, error } = await svc.from('mini_orders').select('id, mp_order_id').in('status', ['pending_payment', 'expired', 'cancelled']).eq('payment', 'online')
    .is('paid_at', null).gte('created_at', new Date(Date.now() - 3 * DAY).toISOString()).limit(100);
  if (error) { if (notMigrated(error)) return { expired: 0, late: 0 }; throw error; }
  let late = 0;
  for (const o of data || []) {
    if (!o.mp_order_id) continue;
    try { const r = await shopPaid(svc, o.mp_order_id, deps); if (['paid', 'late'].includes(r.result)) late++; } catch (err) { logDegraded('mini:orders-settle', err); }
  }
  return { expired, late };
}

/* ── The owner's list ──────────────────────────────────────────────────────── */
// new → accepted → (ready | on_way) → delivered
const NEXT = { accepted: ['new'], ready: ['accepted'], on_way: ['accepted', 'ready'], delivered: ['accepted', 'ready', 'on_way'] };

/** One step forward, only from where it may come. → the row or null. */
export async function moveOrder(svc, order, status) {
  const from = NEXT[status];
  if (!from || (status === 'on_way' && order.method !== 'delivery') || (status === 'ready' && order.method !== 'pickup')) return null;
  const now = new Date().toISOString(), patch = { status, updated_at: now };
  // Cash changes hands at the door.
  if (status === 'delivered' && order.payment === 'cash' && !order.paid_at) patch.paid_at = now;
  const { data, error } = await svc.from('mini_orders').update(patch).eq('id', order.id).in('status', from).select(ORDER_FIELDS).maybeSingle();
  if (error) throw error;
  return data;
}

/** GET list · PUT ?id= { status } | { paid } | { courier_id } | { seen: true } */
export async function handleOrders(req, res, { auth, svc }, deps = {}) {
  const fail = (code, error) => res.status(code).json({ error });
  const agency = await agencyOf(svc, 'id', auth.agencyId);
  const view = (o, items) => ({ id: o.id, ...base(o, items), attention: o.attention, name: o.customer_name, phone: o.customer_phone, email: o.customer_email, zone: o.zone_name,
    address: o.address, notes: o.notes, courier_id: o.courier_id, expires_at: o.expires_at, track_url: trackUrl(o), courier_url: o.courier_id ? courierUrl(o) : null });

  if (req.method === 'GET') {
    if (!agency || !agency.pro_until) { res.status(200).json({ offered: false, orders: [] }); return; }
    await expireOrders(svc, agency.id);
    const pick = () => svc.from('mini_orders').select(ORDER_FIELDS).eq('agency_id', agency.id);
    // Open orders are never pushed off the list by newer finished ones.
    const [open, rest] = await Promise.all([
      pick().in('status', OPEN).order('created_at', { ascending: false }).limit(200),
      pick().in('status', ['delivered', 'cancelled', 'expired']).order('created_at', { ascending: false }).limit(60)
    ]);
    for (const r of [open, rest]) if (r.error) { if (notMigrated(r.error)) { res.status(200).json({ offered: false, orders: [] }); return; } throw r.error; }
    const rows = [...open.data, ...rest.data], items = await itemsOf(svc, rows.map((o) => o.id));
    res.status(200).json({ offered: true, active: proActive(agency), push_key: pushKey(), orders: rows.map((o) => view(o, items[o.id])) });
    return;
  }
  // No Pro check here: orders already placed must be finished even if the plan ends.
  if (req.method !== 'PUT') { fail(405, 'method_not_allowed'); return; }
  const id = req.query && req.query.id, b = req.body && typeof req.body === 'object' ? req.body : {};
  if (!UUID.test(String(id || ''))) { fail(400, 'invalid_id'); return; }
  const { data: cur, error } = await svc.from('mini_orders').select(ORDER_FIELDS).eq('id', id).eq('agency_id', auth.agencyId).maybeSingle();
  if (error) throw error;
  if (!cur) { fail(404, 'not_found'); return; }
  let next = null;
  if (b.status === 'cancelled') {
    const { data: ok, error: cErr } = await svc.rpc('mini_cancel_order', { p_order: cur.id, p_from: OPEN });
    if (cErr) throw cErr;
    if (ok) next = (await svc.from('mini_orders').select(ORDER_FIELDS).eq('id', cur.id).maybeSingle()).data;
  } else if (b.status !== undefined) {
    next = await moveOrder(svc, cur, b.status);
  } else {
    const patch = { updated_at: new Date().toISOString() };
    if (b.paid !== undefined) {
      // Mercado Pago's own payments are confirmed by Mercado Pago, never by hand.
      if (cur.payment === 'online') { fail(400, 'paid_online'); return; }
      patch.paid_at = b.paid === true ? cur.paid_at || patch.updated_at : null;
    } else if (b.courier_id !== undefined) {
      if (cur.method !== 'delivery' || !OPEN.includes(cur.status)) { fail(409, 'order_moved'); return; }
      if (b.courier_id !== null) {
        if (!UUID.test(String(b.courier_id))) { fail(400, 'invalid_id'); return; }
        const { data: c, error: kErr } = await svc.from('mini_couriers').select('id').eq('id', b.courier_id).eq('agency_id', auth.agencyId).maybeSingle();
        if (kErr) throw kErr;
        if (!c) { fail(404, 'not_found'); return; }
      }
      if (b.courier_id !== cur.courier_id) { patch.courier_id = b.courier_id; patch.courier_salt = crypto.randomUUID(); }
    } else if (b.seen === true) patch.attention = null;
    else { fail(400, 'nothing_to_update'); return; }
    const { data, error: uErr } = await svc.from('mini_orders').update(patch).eq('id', cur.id).select(ORDER_FIELDS).maybeSingle();
    if (uErr) throw uErr;
    next = data;
  }
  if (!next) { fail(409, 'order_moved'); return; }
  if (b.status && MAIL[b.status]) await (deps.mailBuyer || mailBuyer)(next, agency, b.status);
  res.status(200).json({ order: view(next, (await itemsOf(svc, [next.id]))[next.id]) });
}
