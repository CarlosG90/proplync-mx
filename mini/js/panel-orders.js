/**
 * WebListo Pro · the panel's orders and "Entregas y pagos" (inside the Tienda tab)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Each order is a card with one main button: the next step. Under it, the WhatsApp
 * messages already written (nothing is sent by itself: one tap opens WhatsApp) and
 * the courier. The settings say how the shop delivers and charges.
 * API: /api/panel?resource=orders | delivery | push | connect.
 *
 * WHY CANCEL AND "PAGADO" ASK TWICE OR SAY WHAT THEY DO
 * Cancelling returns the pieces to stock and can't be undone. A transfer receipt
 * can be faked, so paid is marked by hand after seeing the money in the account.
 *
 * WHY IT ASKS EVERY MINUTE WHILE OPEN
 * The phone notification may be off. It stops when the tab is hidden.
 * -----------------------------------------------------------------------------
 */
window.PanelOrders = (function () {
  'use strict';
  var H = null, O = { offered: false, active: false, orders: [], push_key: null }, D = null, sure = null, timer = null, device = false, API = '/api/panel?resource=';
  var DAYS = [[1, 'Lun', 'Mon'], [2, 'Mar', 'Tue'], [3, 'Mié', 'Wed'], [4, 'Jue', 'Thu'], [5, 'Vie', 'Fri'], [6, 'Sáb', 'Sat'], [0, 'Dom', 'Sun']];

  function $(id) { return document.getElementById(id); }
  function t(es, en) { return H.t(es, en); }
  function h(s) { return escapeHtml(s); }
  function money(n) { return 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function msg(text, kind) { H.msg($('po-msg'), text, kind); }
  function wa(phone, text) { return 'https://wa.me/' + String(phone).replace(/\D/g, '') + '?text=' + encodeURIComponent(text); }
  function when(iso) {
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return t('ahora', 'now');
    if (m < 60) return t('hace ' + m + ' min', m + ' min ago');
    if (m < 1440) return t('hace ' + Math.round(m / 60) + ' h', Math.round(m / 60) + ' h ago');
    return new Date(iso).toLocaleDateString(t('es-MX', 'en-US'), { day: 'numeric', month: 'short' });
  }

  /* ---------- orders ---------- */
  var ST = { pending_payment: ['Esperando pago', 'Awaiting payment', ''], 'new': ['Nuevo', 'New', ' pn-pill-warn'], accepted: ['En preparación', 'Preparing', ''], ready: ['Listo para recoger', 'Ready for pickup', ''], on_way: ['En camino', 'On its way', ''],
    delivered: ['Entregado', 'Delivered', ' wa'], cancelled: ['Cancelado', 'Cancelled', ''], expired: ['No se pagó', 'Not paid', ''] };
  var PAY = { cash: ['Efectivo', 'Cash'], transfer: ['Transferencia', 'Transfer'], online: ['Mercado Pago', 'Mercado Pago'] };
  var DONE = ['delivered', 'cancelled', 'expired'];
  function step(o) {
    if (o.status === 'new') return ['accepted', t('Aceptar pedido', 'Accept order')];
    if (o.status === 'accepted') return o.method === 'pickup' ? ['ready', t('Está listo para recoger', 'Ready for pickup')] : ['on_way', t('Salió a entregar', 'Out for delivery')];
    if (o.status === 'ready' || o.status === 'on_way') return ['delivered', o.payment === 'cash' && !o.paid ? t('Entregado y cobrado', 'Delivered and collected') : t('Entregado', 'Delivered')];
    return null;
  }
  function toClient(o) {
    var id = t('tu pedido ' + o.number, 'your order ' + o.number), hi = t('Hola ' + o.name + ', ', 'Hi ' + o.name + ', ');
    var s = { 'new': t('recibimos ' + id + ' (' + money(o.total) + ').', 'we received ' + id + ' (' + money(o.total) + ').'), accepted: t('ya estamos preparando ' + id + '.', 'we are preparing ' + id + '.'), ready: t(id + ' está listo para recoger.', id + ' is ready for pickup.'),
      on_way: t(id + ' va en camino.', id + ' is on its way.'), pending_payment: t(id + ' está apartado y falta tu pago.', id + ' is on hold and your payment is pending.') }[o.status] || t('te escribo por ' + id + '.', 'I am writing about ' + id + '.');
    return wa(o.phone, hi + s + ' ' + t('Aquí lo puedes seguir: ', 'Follow it here: ') + o.track_url);
  }
  function link(url, label) { return '<a class="pn-btn pn-line" href="' + h(url) + '" target="_blank" rel="noopener">' + h(label) + '</a>'; }
  function button(o, act, value, label, cls) { return '<button type="button" class="pn-btn ' + cls + '" data-po="' + h(o.id) + '" data-act="' + act + '" data-value="' + h(value) + '">' + h(label) + '</button>'; }

  function card(o) {
    var s = ST[o.status], next = step(o), over = DONE.indexOf(o.status) !== -1, couriers = (D && D.couriers) || [], carrier = couriers.filter(function (c) { return c.id === o.courier_id; })[0];
    var where = o.method === 'pickup' ? t('Pasa a recoger', 'Picks it up') : [o.zone, o.address].filter(Boolean).join(' · ');
    return '<li class="po-card' + (o.status === 'new' ? ' is-new' : '') + '"><div class="po-top"><b>' + h(t('Pedido ', 'Order ') + o.number) + '</b><span class="pn-pill' + s[2] + '">' + h(t(s[0], s[1])) + '</span><time>' + h(when(o.created_at)) + '</time></div>' +
      (o.attention ? '<p class="po-warn">' + h(o.attention === 'late_payment_no_stock' ? t('Pagó después de los 30 minutos y ya no hay existencia de algún producto. Acuerda con el cliente o devuélvele el dinero desde tu Mercado Pago.', 'Paid after the 30 minutes and some product is gone. Agree with the client or refund from your Mercado Pago.')
        : t('Pagó después de los 30 minutos. El pedido se reactivó.', 'Paid after the 30 minutes. The order is active again.')) + ' ' + button(o, 'seen', '1', t('Entendido', 'Got it'), 'pn-line') + '</p>' : '') +
      '<div class="po-who">' + h(o.name) + '</div><div class="po-items">' + o.items.map(function (x) { return '<div><span>' + x.qty + ' × ' + h(x.name + (x.variant ? ' · ' + x.variant : '')) + '</span></div>'; }).join('') + '</div>' +
      '<p class="po-where">' + h(where) + (o.notes ? '<br><i>' + h(o.notes) + '</i>' : '') + '</p>' +
      '<div class="po-pay"><strong>' + h(money(o.total)) + '</strong><span>' + h(t(PAY[o.payment][0], PAY[o.payment][1])) + '</span><span class="pn-pill' + (o.paid ? ' wa' : '') + '">' + h(o.paid ? t('Pagado', 'Paid') : t('Por cobrar', 'Not paid')) + '</span></div>' +
      (over ? '<div class="po-acts">' + link(toClient(o), 'WhatsApp') + (o.payment === 'transfer' && !o.paid && o.status === 'delivered' ? button(o, 'paid', '1', t('Ya vi el pago', 'Payment received'), 'pn-line') : '') + '</div>' :
        (next ? '<div class="po-main">' + button(o, 'status', next[0], next[1], 'pn-gold') + '</div>' : '') +
        '<div class="po-acts">' + link(toClient(o), t('Avisar al cliente', 'Message client')) + (o.payment === 'transfer' ? button(o, 'paid', o.paid ? '' : '1', o.paid ? t('Quitar «pagado»', 'Unmark paid') : t('Ya vi el pago', 'Payment received'), 'pn-line') : '') + '</div>' +
        (o.method === 'delivery' && couriers.length ? '<div class="po-courier"><label><span class="pn-vh">' + h(t('Repartidor', 'Courier')) + '</span><select class="pn-in" data-po-courier="' + h(o.id) + '"><option value="">' + h(t('Elegir repartidor', 'Choose courier')) + '</option>' +
          couriers.map(function (c) { return '<option value="' + h(c.id) + '"' + (c.id === o.courier_id ? ' selected' : '') + '>' + h(c.name) + '</option>'; }).join('') + '</select></label>' +
          (carrier && o.courier_url ? link(wa(carrier.phone, t('Entrega del pedido ' + o.number + '. Dirección, cobro y botones aquí: ', 'Delivery of order ' + o.number + '. Address, payment and buttons here: ') + o.courier_url), t('Mandarle la entrega', 'Send it')) : '') + '</div>' : '') +
        '<div class="po-cancel">' + button(o, 'status', 'cancelled', sure === o.id ? t('Toca otra vez para cancelar', 'Tap again to cancel') : t('Cancelar pedido', 'Cancel order'), 'po-quiet') + (sure === o.id && o.paid ? '<small>' + h(t('Ya está pagado: devuelve el dinero tú mismo.', 'It is paid: you must refund the money yourself.')) + '</small>' : '') + '</div>') + '</li>';
  }
  function renderOrders() {
    var box = $('pn-orders-card'), fresh = O.orders.filter(function (o) { return o.status === 'new'; }).length;
    var badge = $('pn-tab-badge'); badge.hidden = !fresh; badge.textContent = fresh;
    badge.setAttribute('aria-label', t(fresh + ' pedidos nuevos', fresh + ' new orders'));
    box.hidden = !O.offered || !(O.orders.length || (D && D.shop && D.shop.orders_on));
    if (box.hidden) return;
    var live = O.orders.filter(function (o) { return DONE.indexOf(o.status) === -1; }), over = O.orders.filter(function (o) { return DONE.indexOf(o.status) !== -1; });
    $('po-count').textContent = live.length ? live.length + ' ' + t('por atender', 'to handle') : '';
    $('po-live').innerHTML = live.map(card).join('') || '<li class="pn-sub" style="padding:8px 2px">' + h(t('No hay pedidos por atender. Los nuevos aparecen aquí y te llegan por correo.', 'No orders to handle. New ones appear here and reach you by email.')) + '</li>';
    $('po-over').hidden = !over.length;
    $('po-over-n').textContent = t('Terminados', 'Finished') + ' (' + over.length + ')';
    $('po-over-list').innerHTML = over.map(card).join('');
    renderPush();
  }
  async function refresh() {
    var r = await H.api(API + 'orders');
    // Never redraw under someone who is choosing a courier.
    if (r.ok && !(document.activeElement && document.activeElement.matches('[data-po-courier]'))) { O = r.data; renderOrders(); }
  }
  function poll() {
    clearInterval(timer);
    if (O.offered && O.active) timer = setInterval(function () { if (!document.hidden) refresh(); }, 60000);
  }
  async function change(id, body, el) {
    if (el) el.disabled = true;
    var r = await H.api(API + 'orders&id=' + encodeURIComponent(id), H.jsonOpts('PUT', body));
    if (el) el.disabled = false;
    sure = null;
    if (!r.ok) { msg(H.errText(r.data.error), 'err'); if (r.data.error === 'order_moved') refresh(); else renderOrders(); return; }
    O.orders = O.orders.map(function (o) { return o.id === id ? r.data.order : o; });
    msg(t('Pedido ' + r.data.order.number + ': guardado.', 'Order ' + r.data.order.number + ': saved.'), 'ok');
    renderOrders();
    if (body.status === 'cancelled') H.stockChanged();
  }
  function tap(e) {
    var b = e.target.closest('[data-po]'); if (!b) return;
    var id = b.getAttribute('data-po'), act = b.getAttribute('data-act'), v = b.getAttribute('data-value');
    if (v === 'cancelled' && sure !== id) { sure = id; renderOrders(); var again = document.querySelector('[data-po="' + id + '"][data-value="cancelled"]'); if (again) again.focus(); return; }
    change(id, act === 'status' ? { status: v } : act === 'paid' ? { paid: !!v } : { seen: true }, b);
  }

  /* ---------- notifications on this phone ---------- */
  function renderPush() {
    var el = $('po-push'), ios = /iP(hone|ad|od)/.test(navigator.userAgent), can = 'serviceWorker' in navigator && 'PushManager' in window;
    el.hidden = !O.push_key || (!can && !ios) || !(D && D.shop && D.shop.orders_on);
    if (el.hidden) return;
    if (!can) { el.innerHTML = '<span>' + h(t('Para que tu iPhone te avise de cada pedido: toca Compartir, «Agregar a pantalla de inicio», y abre tu panel desde ahí.', 'To get order alerts on your iPhone: tap Share, “Add to Home Screen”, and open your panel from there.')) + '</span>'; return; }
    el.innerHTML = '<span>' + h(device ? t('Este dispositivo te avisa de cada pedido.', 'This device alerts you to every order.') : t('Que este dispositivo te avise de cada pedido.', 'Have this device alert you to every order.')) + '</span>' +
      '<button type="button" class="pn-btn ' + (device ? 'pn-line' : 'pn-gold') + '" id="po-push-go">' + h(device ? t('Apagar', 'Turn off') : t('Activar avisos', 'Turn on alerts')) + '</button>';
    $('po-push-go').onclick = togglePush;
  }
  function bytes(b64) { var s = atob(b64.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, function (c) { return c.charCodeAt(0); }); }
  async function togglePush() {
    this.disabled = true;
    try {
      var reg = await navigator.serviceWorker.register('/sw.js'), sub;
      await navigator.serviceWorker.ready;
      sub = await reg.pushManager.getSubscription();
      if (device && sub) { await H.api(API + 'push', H.jsonOpts('DELETE', { endpoint: sub.endpoint })); await sub.unsubscribe(); device = false; }
      else {
        if (await Notification.requestPermission() !== 'granted') { msg(t('Tu navegador bloqueó los avisos. Actívalos en los ajustes del sitio.', 'Your browser blocked alerts. Turn them on in the site settings.'), 'err'); renderPush(); return; }
        sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(O.push_key) });
        var r = await H.api(API + 'push', H.jsonOpts('POST', { subscription: sub.toJSON() }));
        if (!r.ok) throw new Error(r.data.error);
        device = true;
      }
    } catch (e) { msg(t('No se pudieron activar los avisos en este dispositivo.', 'Alerts could not be turned on for this device.'), 'err'); }
    renderPush();
  }
  async function checkDevice() {
    try { var reg = await navigator.serviceWorker.getRegistration('/'); device = !!(reg && await reg.pushManager.getSubscription()) && Notification.permission === 'granted'; } catch (e) { device = false; }
    renderPush();
  }

  /* ---------- how the shop sells ---------- */
  function check(id, on, label) { return '<label class="pn-check"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><span>' + h(label) + '</span></label>'; }
  function input(id, label, value, attrs, hint) { return '<label id="' + id + '-w"><span>' + h(label) + '</span>' + (hint ? ' <small>' + h(hint) + '</small>' : '') + '<input class="pn-in" id="' + id + '" value="' + h(value == null ? '' : value) + '" ' + (attrs || '') + '></label>'; }
  function renderShop() {
    var box = $('pn-sell-card');
    box.hidden = !O.offered || !D || !D.shop;
    if (box.hidden) return;
    var s = D.shop;
    $('ps-state').textContent = s.orders_on ? (O.active ? t('Recibiendo pedidos', 'Taking orders') : t('Listo para activar', 'Ready to turn on')) : t('Apagado', 'Off');
    $('ps-form').innerHTML =
      '<h3 class="ag-h">' + h(t('Cómo entregas', 'How you deliver')) + '</h3>' + check('ps-delivery', s.delivery, t('Entrega a domicilio', 'Home delivery')) +
      '<div id="ps-zones-w"><div class="ps-zones">' + D.zones.map(function (z) { return '<span class="ps-zone">' + h(z.name) + ' <b>' + h(Number(z.fee) ? money(z.fee).slice(4) : t('gratis', 'free')) + '</b><button type="button" data-ps-zone="' + h(z.id) + '" aria-label="' + h(t('Quitar ', 'Remove ') + z.name) + '">×</button></span>'; }).join('') + '</div>' +
        '<label><span>' + h(t('Agrega colonias con su costo de envío', 'Add areas with their delivery fee')) + '</span> <small>' + h(t('Una por línea. Si repites una, se actualiza su costo.', 'One per line. Repeating one updates its fee.')) + '</small><textarea class="pn-in" id="ps-paste" placeholder="Centro 30&#10;Reforma 45&#10;San Lorenzo gratis"></textarea></label>' +
        '<div class="pn-row" style="margin-top:8px"><button type="button" class="pn-btn pn-line" id="ps-add-zones">' + h(t('Agregar colonias', 'Add areas')) + '</button></div></div>' +
      check('ps-pickup', s.pickup, t('El cliente pasa a recoger', 'Client picks it up')) + input('ps-paddress', t('Dirección para recoger', 'Pickup address'), s.pickup_address, 'maxlength="200"') +
      '<h3 class="ag-h">' + h(t('Cómo cobras', 'How you get paid')) + '</h3>' + check('ps-cash', s.pay_cash, t('Efectivo al entregar', 'Cash on delivery')) + check('ps-transfer', s.pay_transfer, t('Transferencia', 'Bank transfer')) +
      '<label id="ps-info-w"><span>' + h(t('Datos de tu cuenta', 'Your account details')) + '</span> <small>' + h(t('Solo los ve quien ya hizo un pedido.', 'Only people who placed an order see them.')) + '</small><textarea class="pn-in" id="ps-info" maxlength="400" placeholder="' + h(t('Banco, nombre y CLABE', 'Bank, name and CLABE')) + '">' + h(s.transfer_info || '') + '</textarea></label>' +
      (D.connected ? check('ps-online', s.pay_online, t('Tarjeta o saldo, con tu Mercado Pago', 'Card or balance, with your Mercado Pago')) + '<div class="pn-row" style="margin-top:0"><button type="button" class="pn-btn pn-line" id="ps-mp-off">' + h(t('Desconectar Mercado Pago', 'Disconnect Mercado Pago')) + '</button></div>'
        : D.online_offered ? '<div class="ps-mp"><p>' + h(t('Cobra con tarjeta: el dinero llega directo a tu cuenta de Mercado Pago. WebListo no cobra comisión; Mercado Pago aplica la suya.', 'Take cards: the money goes straight to your Mercado Pago account. WebListo charges no commission; Mercado Pago applies its own.')) + '</p><button type="button" class="pn-btn pn-ink" id="ps-mp-on">' + h(t('Conectar mi Mercado Pago', 'Connect my Mercado Pago')) + '</button></div>' : '') +
      '<h3 class="ag-h">' + h(t('Horario y reglas', 'Hours and rules')) + '</h3><div><div class="pn-crm-chips" id="ps-days" role="group" aria-label="' + h(t('Días que entregas', 'Days you deliver')) + '" style="flex-wrap:wrap;padding:0">' + DAYS.map(function (d) { return '<button type="button" data-ps-day="' + d[0] + '" aria-pressed="' + (s.days.indexOf(d[0]) !== -1) + '">' + h(t(d[1], d[2])) + '</button>'; }).join('') + '</div></div>' +
      '<div class="pn-grid2">' + input('ps-from', t('Desde', 'From'), s.from_time, 'type="time"') + input('ps-to', t('Hasta', 'Until'), s.to_time, 'type="time"') + input('ps-min', t('Pedido mínimo', 'Minimum order'), Number(s.min_order) || '', 'type="number" min="0" step="1" inputmode="decimal" placeholder="0"') + input('ps-eta', t('Tiempo de entrega', 'Delivery time'), s.eta, 'maxlength="80" placeholder="' + h(t('Ej.: 40 a 60 min', 'E.g. 40 to 60 min')) + '"') + '</div>' +
      '<label><span>' + h(t('Zona horaria', 'Time zone')) + '</span><select class="pn-in" id="ps-tz">' + (D.time_zones || [s.tz]).map(function (z) { return '<option value="' + h(z) + '"' + (z === s.tz ? ' selected' : '') + '>' + h(z.replace('America/', '').replace('_', ' ')) + '</option>'; }).join('') + '</select></label>' +
      '<h3 class="ag-h">' + h(t('Repartidores', 'Couriers')) + '</h3><p class="pn-sub" style="margin:0">' + h(t('Les mandas cada entrega por WhatsApp. No necesitan cuenta.', 'You send them each delivery on WhatsApp. They need no account.')) + '</p>' +
      '<div class="ps-zones">' + D.couriers.map(function (c) { return '<span class="ps-zone">' + h(c.name) + '<button type="button" data-ps-courier="' + h(c.id) + '" aria-label="' + h(t('Quitar ', 'Remove ') + c.name) + '">×</button></span>'; }).join('') + '</div>' +
      '<div class="pn-grid2">' + input('ps-cname', t('Nombre', 'Name'), '', 'maxlength="80"') + input('ps-cphone', 'WhatsApp', '', 'type="tel" inputmode="tel" maxlength="25" placeholder="' + h(t('10 dígitos', '10 digits')) + '"') + '</div>' +
      '<div class="pn-row" style="margin-top:0"><button type="button" class="pn-btn pn-line" id="ps-add-courier">' + h(t('Agregar repartidor', 'Add courier')) + '</button></div>';
    $('ps-save').textContent = s.orders_on ? t('Guardar cambios', 'Save changes') : t('Guardar y recibir pedidos', 'Save and take orders');
    $('ps-off').hidden = !s.orders_on;
    $('ps-off').textContent = t('Dejar de recibir pedidos', 'Stop taking orders');
    syncShop();
  }
  function syncShop() {
    $('ps-zones-w').hidden = !$('ps-delivery').checked; $('ps-paddress-w').hidden = !$('ps-pickup').checked; $('ps-info-w').hidden = !$('ps-transfer').checked;
  }
  function readShop() {
    var out = { delivery: $('ps-delivery').checked, pickup: $('ps-pickup').checked, pickup_address: $('ps-paddress').value, pay_cash: $('ps-cash').checked, pay_transfer: $('ps-transfer').checked, transfer_info: $('ps-info').value,
      days: Array.from(document.querySelectorAll('[data-ps-day][aria-pressed=true]')).map(function (b) { return +b.getAttribute('data-ps-day'); }), from_time: $('ps-from').value, to_time: $('ps-to').value, min_order: $('ps-min').value, eta: $('ps-eta').value, tz: $('ps-tz').value };
    if ($('ps-online')) out.pay_online = $('ps-online').checked;
    return out;
  }
  function shopMsg(text, kind) { H.msg($('ps-msg'), text, kind); }
  async function send(method, query, body, el, done) {
    if (el) el.disabled = true;
    var r = await H.api(API + 'delivery' + (query || ''), body ? H.jsonOpts(method, body) : { method: method });
    if (el) el.disabled = false;
    if (!r.ok) { shopMsg(H.errText(r.data.error), 'err'); return; }
    // What is typed and not saved survives adding a colonia or a courier.
    var typed = body && body.orders_on === undefined || method === 'DELETE' ? readShop() : null;
    D = r.data;
    if (typed) { var saved = D.shop; D.shop = Object.assign({}, saved, typed, { orders_on: saved.orders_on }); renderShop(); D.shop = saved; } else renderShop();
    renderOrders();
    if (H.changed) H.changed();
    shopMsg(done(r.data), 'ok');
  }
  async function connect(b) {
    b.disabled = true;
    var r = await H.api(API + 'connect', H.jsonOpts('POST', { start: true }));
    if (r.ok && /^https:\/\/auth\.mercadopago\.com\//.test(r.data.url)) { location.href = r.data.url; return; }
    b.disabled = false; shopMsg(H.errText(r.data.error), 'err');
  }
  async function disconnect(b) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = t('Toca otra vez para desconectar', 'Tap again to disconnect'); return; }
    b.disabled = true;
    var r = await H.api(API + 'connect', { method: 'DELETE' });
    if (r.ok) { var d = await H.api(API + 'delivery'); if (d.ok) D = d.data; renderShop(); shopMsg(t('Desconectado. Para quitar el permiso del todo, hazlo también en tu cuenta de Mercado Pago.', 'Disconnected. To fully remove the permission, also do it in your Mercado Pago account.'), 'ok'); } else { b.disabled = false; shopMsg(H.errText(r.data.error), 'err'); }
  }
  /** Back from Mercado Pago with ?code=&state=. */
  async function finishConnect() {
    var q = new URLSearchParams(location.search), code = q.get('code'), st = q.get('state');
    if (!code || !st) { if (q.get('error') && st) { history.replaceState(null, '', location.pathname); H.go(); shopMsg(t('No se conectó Mercado Pago.', 'Mercado Pago was not connected.'), 'err'); } return; }
    history.replaceState(null, '', location.pathname);   // the code works once: a reload must not send it again
    H.go(); shopMsg(t('Conectando tu Mercado Pago…', 'Connecting your Mercado Pago…'));
    var r = await H.api(API + 'connect', H.jsonOpts('POST', { code: code, state: st }));
    if (!r.ok) { shopMsg(H.errText(r.data.error), 'err'); return; }
    var d = await H.api(API + 'delivery'); if (d.ok) { D = d.data; renderShop(); }
    shopMsg(t('Mercado Pago conectado. Marca «Tarjeta o saldo» y guarda.', 'Mercado Pago connected. Tick “Card or balance” and save.'), 'ok');
  }

  function init(helpers) {
    H = helpers;
    $('pn-orders-card').addEventListener('click', tap);
    $('pn-orders-card').addEventListener('change', function (e) { var id = e.target.getAttribute('data-po-courier'); if (id) { var v = e.target.value; e.target.blur(); change(id, { courier_id: v || null }); } });
    $('pn-sell-card').addEventListener('change', function (e) { if (/^ps-(delivery|pickup|transfer)$/.test(e.target.id)) syncShop(); });
    $('pn-sell-card').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-ps-day')) { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); return; }
      if (b.hasAttribute('data-ps-zone')) { send('DELETE', '&zone=' + b.getAttribute('data-ps-zone'), null, b, function () { return t('Colonia quitada.', 'Area removed.'); }); return; }
      if (b.hasAttribute('data-ps-courier')) { send('DELETE', '&courier=' + b.getAttribute('data-ps-courier'), null, b, function () { return t('Repartidor quitado.', 'Courier removed.'); }); return; }
      if (b.id === 'ps-add-zones') send('POST', '', { paste: $('ps-paste').value }, b, function (d) { return t('Guardamos ' + d.saved + ' colonia(s).', 'Saved ' + d.saved + ' area(s).') + (d.bad.length ? ' ' + t('Sin costo claro: ', 'No clear fee: ') + d.bad.join(', ') : ''); });
      else if (b.id === 'ps-add-courier') send('POST', '', { courier: { name: $('ps-cname').value, phone: $('ps-cphone').value } }, b, function () { return t('Repartidor agregado.', 'Courier added.'); });
      else if (b.id === 'ps-mp-on') connect(b); else if (b.id === 'ps-mp-off') disconnect(b);
      else if (b.id === 'ps-save') send('PUT', '', Object.assign(readShop(), { orders_on: true }), b, function () { return O.active ? t('Guardado. Tu página ya recibe pedidos.', 'Saved. Your page now takes orders.') : t('Guardado. Recibirás pedidos cuando actives tu tienda.', 'Saved. You will get orders once you turn on your shop.'); });
      else if (b.id === 'ps-off') send('PUT', '', { orders_on: false }, b, function () { return t('Listo: tu página ya no recibe pedidos. Los que tienes siguen aquí.', 'Done: your page no longer takes orders. The ones you have stay here.'); });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && O.offered && O.active) refresh(); });
  }
  return {
    init: init,
    set: function (orders, delivery) { O = orders && orders.offered ? orders : { offered: false, orders: [] }; D = delivery && delivery.offered ? delivery : null; poll(); if (O.push_key) checkDevice(); },
    render: function () { if (H) { renderShop(); renderOrders(); if (H.changed) H.changed(); } },
    state: function () { return { shop: D && D.shop, zones: D ? D.zones.length : 0, push: !!O.push_key && 'serviceWorker' in navigator && 'PushManager' in window, device: device }; },
    finishConnect: finishConnect
  };
})();
