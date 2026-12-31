/**
 * WebListo Pro · draws /pedido (the buyer) and /entrega (the courier)
 * -----------------------------------------------------------------------------
 * WHY ONE FILE
 * Both show the same order to someone without an account, with the same pieces.
 * The server already sends each one only what they may see (api/_orders.js).
 *
 * WHY IT ASKS AGAIN EVERY 20 SECONDS
 * A buyer leaves this open while waiting. It stops when the tab is hidden and when
 * the order is over.
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var COURIER = document.body.getAttribute('data-view') === 'entrega', root = document.getElementById('od');
  var token = '', order = null, state = 'loading', busy = false, error = '', sure = false, timer = null;
  function en() { return document.documentElement.lang === 'en'; }
  function t(es, e) { return en() ? e : es; }
  function h(s) { return escapeHtml(s); }
  function price(n) { return 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function wa(phone, text) { return 'https://wa.me/' + String(phone).replace(/\D/g, '') + (text ? '?text=' + encodeURIComponent(text) : ''); }
  function link(href, label, cls) { return '<a class="od-btn ' + (cls || '') + '" href="' + h(href) + '"' + (/^https/.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '') + '>' + h(label) + '</a>'; }

  token = decodeURIComponent(location.hash.slice(1));
  // Mercado Pago comes back without the "#": the order just made from this browser.
  if (!token && !COURIER) try { token = (JSON.parse(localStorage.getItem('wl_order') || '{}')).token || ''; if (token) history.replaceState(null, '', '/pedido#' + token); } catch (e) {}

  function call(body, done) {
    fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: COURIER ? 'courier' : 'track', token: token }, body)) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { done(r.status, d); }); }).catch(function () { done(0, {}); });
  }
  function load() {
    clearTimeout(timer);
    if (!token) { state = 'missing'; draw(); return; }
    call({}, function (s, d) {
      if (busy) return;
      if (s === 200) { order = d.order; state = 'ok'; } else if (s === 404) state = 'missing'; else if (state === 'loading') state = 'offline';
      draw(); next();
    });
  }
  function next() {
    clearTimeout(timer);
    if (state === 'missing' || (order && ['delivered', 'cancelled'].indexOf(order.status) !== -1) || document.hidden) return;
    timer = setTimeout(load, 20000);
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) clearTimeout(timer); else if (state !== 'missing' && !busy) load(); });

  function act(body) {
    if (busy) return;
    busy = true; error = ''; draw();
    call(body, function (s, d) {
      busy = false; sure = false;
      if (s === 200) order = d.order;
      else error = s === 409 ? t('El pedido ya cambió. Aquí está como quedó.', 'The order already changed. This is how it is now.') : t('No se pudo guardar. Revisa tu conexión e intenta de nuevo.', 'Could not save. Check your connection and try again.');
      draw(); if (s === 409) load(); else next();
    });
  }

  var PAY = { cash: ['Efectivo', 'Cash'], transfer: ['Transferencia', 'Bank transfer'], online: ['Mercado Pago', 'Mercado Pago'] };
  function shell(shop, body) {
    var logo = shop && cssUrl(shop.logo), name = shop ? shop.name : 'WebListo';
    root.innerHTML = '<header class="od-bar"><div class="od-wrap">' + (shop && shop.slug ? '<a class="od-shop" href="/' + encodeURIComponent(shop.slug) + '">' : '<div class="od-shop">') + '<i' + (logo ? ' style="background-image:url(\'' + logo + '\')">' : '>' + h(name.charAt(0).toUpperCase())) + '</i><span>' + h(name) + '</span>' + (shop && shop.slug ? '</a>' : '</div>') +
      '<div class="od-lang"><button type="button" data-lang="es" class="' + (en() ? '' : 'on') + '" aria-label="Español">ES</button><button type="button" data-lang="en" class="' + (en() ? 'on' : '') + '" aria-label="English">EN</button></div></div></header>' +
      '<main class="od-wrap" aria-live="polite">' + body + '</main>';
  }
  function items(o) { return o.items.map(function (x) { return '<div class="od-line"><span>' + x.qty + ' × ' + h(x.name + (x.variant ? ' · ' + x.variant : '')) + '</span>' + (COURIER ? '' : '<span>' + h(price(Math.round(x.price * 100) * x.qty / 100)) + '</span>') + '</div>'; }).join(''); }
  function card(title, inner) { return '<section class="od-card"><h2>' + h(title) + '</h2>' + inner + '</section>'; }

  var HEAD = {
    pending_payment: ['Falta tu pago', 'Your payment is pending', 'Apartamos tus productos 30 minutos mientras pagas.', 'We hold your products for 30 minutes while you pay.'],
    'new': ['Pedido recibido', 'Order received', 'El negocio lo revisa y lo acepta. Esta página se actualiza sola.', 'The shop reviews and accepts it. This page updates by itself.'],
    accepted: ['En preparación', 'Being prepared', 'El negocio aceptó tu pedido.', 'The shop accepted your order.'],
    ready: ['Listo para recoger', 'Ready for pickup', 'Ya puedes pasar por él.', 'You can pick it up now.'],
    on_way: ['En camino', 'On its way', 'Ya salió a tu domicilio.', 'It is heading to you.'],
    delivered: ['Entregado', 'Delivered', 'Gracias por tu compra.', 'Thank you for your purchase.'],
    cancelled: ['Pedido cancelado', 'Order cancelled', 'Este pedido ya no está activo.', 'This order is no longer active.'],
    expired: ['Se venció el tiempo de pago', 'The payment time ran out', 'No se cobró nada y los productos se liberaron. Si acabas de pagar, espera un momento: lo revisamos con Mercado Pago.', 'Nothing was charged and the products were released. If you just paid, wait a moment: we check with Mercado Pago.']
  };
  function buyer(o) {
    var s = HEAD[o.status], w = o.method === 'pickup', live = ['cancelled', 'expired'].indexOf(o.status) === -1, shop = o.shop;
    var steps = [].concat(o.payment === 'online' ? [['pending_payment', t('Pago', 'Payment')]] : [], [['new', t('Recibido', 'Received')], ['accepted', t('En preparación', 'Being prepared')], w ? ['ready', t('Listo para recoger', 'Ready for pickup')] : ['on_way', t('En camino', 'On its way')], ['delivered', w ? t('Entregado', 'Picked up') : t('Entregado', 'Delivered')]]);
    var at = steps.map(function (x) { return x[0]; }).indexOf(o.status);
    var ask = t('Hola, te escribo por mi pedido ' + o.number + '.', 'Hi, I am writing about my order ' + o.number + '.');
    return '<p class="od-k">' + h(t('Pedido ', 'Order ') + o.number) + '</p><h1>' + h(t(s[0], s[1])) + '</h1><p class="od-lead">' + h(t(s[2], s[3])) + '</p><p class="od-msg" role="alert">' + h(error) + '</p>' +
      (o.pay_url && safeUrl(o.pay_url) ? '<div class="od-btns"><a class="od-btn main" href="' + safeUrl(o.pay_url) + '">' + h(t('Pagar ', 'Pay ') + price(o.total)) + '</a></div>' : '') +
      (o.transfer_info ? card(t('Datos para tu transferencia', 'Bank transfer details'), '<p class="od-pre">' + h(o.transfer_info) + '</p><p><b>' + h(price(o.total)) + '</b> · ' + h(t('Concepto: Pedido ', 'Reference: Order ') + o.number) + '</p><p class="od-k" style="margin-top:8px">' + h(t('El negocio confirma tu pago cuando lo ve en su cuenta.', 'The shop confirms your payment once it reaches their account.')) + '</p><div class="od-btns" style="margin:14px 0 0"><button class="od-btn" type="button" data-copy>' + h(t('Copiar datos', 'Copy details')) + '</button></div>') : '') +
      (live ? '<section class="od-card"><ol class="od-steps">' + steps.map(function (x, i) { return '<li class="' + (i <= at ? 'on' : '') + (i === at ? ' now' : '') + '"' + (i === at ? ' aria-current="step"' : '') + '>' + h(x[1]) + '</li>'; }).join('') + '</ol></section>' : '') +
      card(t('Lo que pediste', 'What you ordered'), items(o) + '<div class="od-sum"><span>' + h(t('Productos', 'Products')) + '</span><span>' + h(price(o.subtotal)) + '</span></div>' + (w ? '' : '<div class="od-sum"><span>' + h(t('Envío', 'Delivery')) + '</span><span>' + h(o.fee ? price(o.fee) : t('Gratis', 'Free')) + '</span></div>') +
        '<div class="od-sum all"><span>Total</span><span>' + h(price(o.total)) + '</span></div><p class="od-k" style="margin-top:6px">' + h(t(PAY[o.payment][0], PAY[o.payment][1]) + ' · ' + (o.paid ? t('Pagado', 'Paid') : t('Por pagar', 'Not paid yet'))) + '</p>') +
      card(w ? t('Dónde recogerlo', 'Where to pick it up') : t('Dónde lo entregamos', 'Where we deliver'), '<p>' + h(w ? o.pickup_address || shop.name : [o.address, o.zone].filter(Boolean).join(', ')) + '</p>' + (!w && o.eta && live && o.status !== 'delivered' ? '<p class="od-k">' + h(t('Tiempo aproximado: ', 'Estimated time: ') + o.eta) + '</p>' : '') + (o.notes ? '<p class="od-k">' + h(t('Tu nota: ', 'Your note: ') + o.notes) + '</p>' : '')) +
      '<div class="od-btns">' + (shop.whatsapp ? link(wa(shop.whatsapp, ask), t('Escribir al negocio', 'Message the shop')) : '') + link('/' + encodeURIComponent(shop.slug), t('Volver a la tienda', 'Back to the shop')) +
        (o.can_cancel ? '<button class="od-btn quiet" type="button" data-cancel' + (busy ? ' disabled' : '') + '>' + h(sure ? t('Toca otra vez para cancelar', 'Tap again to cancel') : t('Cancelar pedido', 'Cancel order')) + '</button>' : '') + '</div>' +
      '<p class="od-foot">' + h(t('Guarda esta liga para volver a tu pedido.', 'Keep this link to come back to your order.')) + '<br><a href="/privacidad#clientes">' + h(t('Aviso de privacidad', 'Privacy notice')) + '</a></p>';
  }
  function courier(o) {
    var over = o.status === 'delivered' || o.status === 'cancelled', where = [o.address, o.zone].filter(Boolean).join(', ');
    var s = { accepted: ['Por entregar', 'To deliver'], 'new': ['Por entregar', 'To deliver'], on_way: ['En camino', 'On the way'], delivered: ['Entregado', 'Delivered'], cancelled: ['Pedido cancelado: no lo entregues', 'Cancelled: do not deliver'] }[o.status] || ['Por entregar', 'To deliver'];
    var top = '<p class="od-k">' + h(t('Pedido ', 'Order ') + o.number) + '</p><h1>' + h(t(s[0], s[1])) + '</h1><p class="od-msg" role="alert">' + h(error) + '</p>';
    if (o.closed) return top + '<p class="od-lead">' + h(t('Esta entrega ya terminó.', 'This delivery is finished.')) + '</p>';
    var hi = t('Hola ' + o.name + ', soy quien lleva tu pedido de ' + o.shop.name + '.', 'Hi ' + o.name + ', I am bringing your order from ' + o.shop.name + '.');
    return top +
      card(o.name, '<p>' + h(where) + '</p>' + (o.notes ? '<p><b>' + h(t('Nota: ', 'Note: ')) + '</b>' + h(o.notes) + '</p>' : '')) +
      '<div class="od-btns">' + link('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(where), t('Abrir en el mapa', 'Open in maps')) + '</div><div class="od-btns od-two">' + link('tel:+' + String(o.phone).replace(/\D/g, ''), t('Llamar', 'Call')) + link(wa(o.phone, hi), 'WhatsApp') + '</div>' +
      card(t('Cobro', 'Payment'), o.collect ? '<p class="od-collect">' + h(t('Cobra ', 'Collect ') + price(o.collect)) + '</p><p class="od-k">' + h(t('En efectivo, al entregar.', 'In cash, on delivery.')) + '</p>'
        : '<p>' + h(o.paid ? t('Ya está pagado. No cobres nada.', 'Already paid. Collect nothing.') : t('Paga por transferencia. Confirma con el negocio antes de entregar.', 'Paying by transfer. Check with the shop before handing it over.')) + '</p>') +
      card(t('Lo que llevas', 'What you carry'), items(o)) +
      (over ? '' : '<div class="od-btns"><button class="od-btn main" type="button" data-go="' + (o.status === 'on_way' ? 'delivered' : 'on_way') + '"' + (busy || o.status === 'new' ? ' disabled' : '') + '>' + h(o.status === 'on_way' ? t('Marcar como entregado', 'Mark as delivered') : t('Voy en camino', 'I am on my way')) + '</button></div>') +
      (o.status === 'new' ? '<p class="od-k">' + h(t('El negocio todavía no acepta este pedido.', 'The shop has not accepted this order yet.')) + '</p>' : '') +
      (o.shop.whatsapp ? '<div class="od-btns">' + link(wa(o.shop.whatsapp, t('Sobre el pedido ' + o.number + ': ', 'About order ' + o.number + ': ')), t('Escribir al negocio', 'Message the shop'), '') + '</div>' : '');
  }
  function draw() {
    if (state === 'ok') { shell(order.shop, COURIER ? courier(order) : buyer(order)); return; }
    var m = { loading: ['Cargando…', 'Loading…', '', ''], offline: ['No pudimos abrir el pedido', 'We could not open the order', 'Revisa tu conexión. Lo intentamos otra vez en unos segundos.', 'Check your connection. We will try again in a few seconds.'],
      missing: ['Esta liga no abre ningún pedido', 'This link opens no order', COURIER ? 'Pide al negocio que te la mande otra vez.' : 'Ábrela completa, tal como te la mandaron.', COURIER ? 'Ask the shop to send it again.' : 'Open it complete, exactly as you received it.'] }[state];
    shell(null, '<h1>' + h(t(m[0], m[1])) + '</h1><p class="od-lead">' + h(t(m[2], m[3])) + '</p>');
  }
  root.addEventListener('click', function (e) {
    var l = e.target.closest('[data-lang]'); if (l) { setLang(l.getAttribute('data-lang')); return; }
    var g = e.target.closest('[data-go]'); if (g) { act({ status: g.getAttribute('data-go') }); return; }
    if (e.target.closest('[data-cancel]')) { if (!sure) { sure = true; draw(); return; } act({ action: 'cancel' }); return; }
    var c = e.target.closest('[data-copy]');
    if (c && navigator.clipboard) navigator.clipboard.writeText(order.transfer_info).then(function () { c.textContent = t('Copiado', 'Copied'); });
  });
  document.addEventListener('langchange', draw);
  window.addEventListener('hashchange', function () { token = decodeURIComponent(location.hash.slice(1)); state = 'loading'; order = null; load(); });
  draw(); load();
})();
