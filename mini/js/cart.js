/**
 * WebListo Pro · the cart and the checkout on a shop's page (p.html, js/store.js)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * "Agregar", the running total at the bottom, and one sheet where the buyer says how
 * they receive the order, who they are and how they pay. No account.
 *
 * WHY THE TOTAL HERE IS ONLY WHAT THE BUYER SEES
 * The server works it out again from its own prices (supabase/036). It gets the
 * figure shown here as `expected`: if they differ, nothing is ordered and the page
 * shows the new price.
 *
 * WHY A SEPARATE FILE
 * Only shops that take orders download it. The cart lives in this browser, per shop.
 * -----------------------------------------------------------------------------
 */
window.MiniCart = (function () {
  'use strict';
  var ui = null, items = [], shop = null, slug = '', cart = {}, form = {}, key = null, bar = null, busy = false, open = false;
  var LAST = 30 * 86400000;

  function h(s) { return escapeHtml(s); }
  function t(es, en) { return ui.t(es, en); }
  function $(id) { return document.getElementById(id); }
  function cents(n) { return Math.round(Number(n) * 100); }
  function price(n) { return 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function item(id) { return items.filter(function (p) { return p.id === id; })[0]; }
  function max(p) { return p.out ? 0 : p.left || 99; }
  function read(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    return Array.from(b, function (x, i) { return ([4, 6, 8, 10].indexOf(i) !== -1 ? '-' : '') + (x + 256).toString(16).slice(1); }).join('');
  }

  function lines() { return items.filter(function (p) { return cart[p.id]; }).map(function (p) { return { p: p, qty: cart[p.id] }; }); }
  function count() { return lines().reduce(function (s, l) { return s + l.qty; }, 0); }
  function subtotal() { return lines().reduce(function (s, l) { return s + cents(l.p.price) * l.qty; }, 0) / 100; }
  function zone() { return shop.zones.filter(function (z) { return z.id === form.zone; })[0]; }
  function fee() { var z = form.method === 'delivery' && zone(); return z ? z.fee : 0; }
  function total() { return (cents(subtotal()) + cents(fee())) / 100; }

  /** What can no longer be bought leaves the cart. → the names, to tell the buyer. */
  function prune() {
    var gone = [];
    Object.keys(cart).forEach(function (id) {
      var p = item(id);
      if (!p || !max(p)) { if (p) gone.push(p.name); delete cart[id]; } else if (cart[id] > max(p)) { cart[id] = max(p); gone.push(p.name); }
    });
    return gone;
  }
  function setQty(id, qty) {
    var p = item(id); if (!p) return;
    qty = Math.max(0, Math.min(qty, max(p)));
    if (qty) cart[id] = qty; else delete cart[id];
    key = null;
    write('wl_cart:' + slug, cart);
    paint();
  }

  /* ---------- the button on each product ---------- */
  function inner(p, cls) {
    var n = cart[p.id] || 0;
    if (!n) return '<button type="button" class="' + cls + '" data-cart-set="1">' + PLUS + h(t('Agregar', 'Add')) + '</button>';
    var name = p.name + (p.variant ? ' ' + p.variant : '');
    return '<span class="mc-step"><button type="button" data-cart-set="' + (n - 1) + '" aria-label="' + h(t('Quitar uno: ', 'Remove one: ') + name) + '">−</button>' +
      '<b aria-live="polite">' + n + '</b><button type="button" data-cart-set="' + (n + 1) + '"' + (n >= max(p) ? ' disabled' : '') + ' aria-label="' + h(t('Agregar uno: ', 'Add one: ') + name) + '">+</button></span>';
  }
  var PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  function control(p, cls) { return '<span class="mc-ctl" data-cart-for="' + h(p.id) + '" data-cls="' + h(cls) + '">' + inner(p, cls) + '</span>'; }

  function paint() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-cart-for]'), function (el) {
      var p = item(el.getAttribute('data-cart-for')), had = el.contains(document.activeElement) && document.activeElement.textContent;
      if (!p) return;
      el.innerHTML = inner(p, el.getAttribute('data-cls'));
      // A keyboard user stays on the same button after it is redrawn.
      if (had) { var again = Array.prototype.filter.call(el.querySelectorAll('button:not([disabled])'), function (b) { return b.textContent === had; })[0] || el.querySelector('button:last-child'); if (again) again.focus(); }
    });
    var n = count();
    if (!bar) { bar = document.createElement('div'); bar.className = 'mc-bar'; document.body.appendChild(bar); }
    document.body.classList.toggle('has-cart', n > 0);
    bar.innerHTML = n ? '<button type="button" class="mp-btn mp-btn-main" data-cart-open><span>' + h(t('Ver pedido', 'View order')) + ' · ' + n + '</span><b>' + h(price(subtotal())) + '</b></button>' : '';
    var pub = document.querySelector('.mp-publish');
    bar.style.setProperty('--mc-lift', pub ? pub.offsetHeight + 'px' : '0px');
    if (open) paintSheet();
    if (window.PageChat && PageChat.cart) PageChat.cart(n);
  }

  /* ---------- checkout ---------- */
  var DAYS = [['dom', 'Sun'], ['lun', 'Mon'], ['mar', 'Tue'], ['mié', 'Wed'], ['jue', 'Thu'], ['vie', 'Fri'], ['sáb', 'Sat']];
  function isOpen() {
    try {
      var p = {}; new Intl.DateTimeFormat('en-US', { timeZone: shop.tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
      var now = p.hour + ':' + p.minute;
      return shop.days.some(function (d) { return DAYS[d][1] === p.weekday; }) && now >= shop.from && now < shop.to;
    } catch (e) { return true; }
  }
  function hours() {
    var d = shop.days.slice().sort(function (a, b) { return (a || 7) - (b || 7); }), names = d.map(function (x) { return t(DAYS[x][0], DAYS[x][1]); });
    var run = d.length > 2 && d.every(function (x, i) { return !i || (x || 7) === (d[i - 1] || 7) + 1; });
    var when = d.length === 7 ? t('todos los días', 'every day') : run ? names[0] + t(' a ', ' to ') + names[names.length - 1] : names.join(', ');
    return t('Horario de pedidos: ', 'Order hours: ') + when + ', ' + shop.from + '–' + shop.to + '.' + (isOpen() ? '' : ' ' + t('Ahora está cerrado: tu pedido queda registrado y se atiende al abrir.', 'Closed right now: your order is saved and handled when it opens.'));
  }
  var PAY = {
    cash: [['Efectivo', 'Cash'], ['Pagas al recibir.', 'Pay when you receive it.']],
    transfer: [['Transferencia', 'Bank transfer'], ['Al confirmar ves los datos de la cuenta.', 'You see the account details after confirming.']],
    online: [['Tarjeta o Mercado Pago', 'Card or Mercado Pago'], ['Pagas en Mercado Pago y vuelves aquí.', 'You pay on Mercado Pago and come back here.']]
  };
  function option(name, value, title, sub) {
    return '<label class="mc-opt"><input type="radio" name="mc-' + name + '" value="' + value + '"' + (form[name] === value ? ' checked' : '') + '><span><b>' + h(title) + '</b>' + (sub ? '<small>' + h(sub) + '</small>' : '') + '</span></label>';
  }
  function field(id, label, attrs, hint) {
    return '<label class="mc-f"><span>' + h(label) + '</span><input id="mc-' + id + '" data-mc="' + id + '" value="' + h(form[id] || '') + '" ' + attrs + '>' + (hint ? '<small id="mc-' + id + '-hint">' + h(hint) + '</small>' : '') + '</label>';
  }

  function openSheet() {
    if (!count()) return;
    var ways = [shop.delivery && 'delivery', shop.pickup && 'pickup'].filter(Boolean);
    if (ways.indexOf(form.method) === -1) form.method = ways[0];
    if (shop.pay.indexOf(form.pay) === -1) form.pay = shop.pay[0];
    if (!zone()) form.zone = '';
    var ask = t('Hola, ¿entregan en mi colonia? Es: ', 'Hi, do you deliver to my area? It is: '), wa = ui.wa(ask);
    var help = wa ? '<a href="' + wa + '" target="_blank" rel="noopener">' + h(t('Pregúntanos', 'Ask us')) + '</a>' : '<button type="button" class="mc-link" data-chat="">' + h(t('Pregúntanos', 'Ask us')) + '</button>';
    ui.show('<div class="mp-sheet-scroll mc" style="position:relative"><button class="mp-close" type="button" id="mp-close" aria-label="' + h(t('Cerrar', 'Close')) + '">×</button>' +
      '<div class="mp-sheet-body"><h2 class="mp-title" id="mp-sheet-title">' + h(t('Tu pedido', 'Your order')) + '</h2>' +
      '<p class="mc-msg" id="mc-msg" role="alert"></p><div id="mc-lines"></div>' +
      '<h3>' + h(t('¿Cómo lo recibes?', 'How do you get it?')) + '</h3>' +
      '<div class="mc-opts">' + ways.map(function (w) { return w === 'delivery' ? option('method', w, t('A domicilio', 'Delivery'), shop.eta) : option('method', w, t('Paso a recogerlo', 'I will pick it up'), shop.pickup_address); }).join('') + '</div>' +
      '<div id="mc-where"><label class="mc-f"><span>' + h(t('Colonia', 'Area')) + '</span><select id="mc-zone" data-mc="zone"><option value="">' + h(t('Elige tu colonia', 'Choose your area')) + '</option>' +
        shop.zones.map(function (z) { return '<option value="' + h(z.id) + '"' + (form.zone === z.id ? ' selected' : '') + '>' + h(z.name + ' · ' + (z.fee ? price(z.fee) : t('envío gratis', 'free delivery'))) + '</option>'; }).join('') + '</select></label>' +
        '<p class="mc-hint">' + h(t('¿No está tu colonia? ', 'Is your area missing? ')) + help + '</p>' +
        field('address', t('Calle, número y referencias', 'Street, number and directions'), 'maxlength="300" autocomplete="street-address"') + '</div>' +
      '<h3>' + h(t('Tus datos', 'Your details')) + '</h3>' +
      field('name', t('Nombre', 'Name'), 'maxlength="120" autocomplete="name"') +
      field('phone', 'WhatsApp', 'type="tel" inputmode="tel" maxlength="25" autocomplete="tel"', t('10 dígitos. Solo para tu pedido.', '10 digits, or with your country code. Only for this order.')) +
      field('email', t('Correo', 'Email'), 'type="email" inputmode="email" maxlength="160" autocomplete="email"', ' ') +
      '<h3>' + h(t('¿Cómo pagas?', 'How do you pay?')) + '</h3><div class="mc-opts">' + shop.pay.map(function (x) { return option('pay', x, t(PAY[x][0][0], PAY[x][0][1]), t(PAY[x][1][0], PAY[x][1][1])); }).join('') + '</div>' +
      '<div style="height:14px"></div>' + field('notes', t('Nota para el negocio (opcional)', 'Note for the shop (optional)'), 'maxlength="400"') +
      '<div class="mc-tot" id="mc-tot"></div><p class="mc-hint">' + h(hours()) + '</p>' +
      '<p class="mc-hint">' + h(t(ui.name + ' recibe estos datos para entregarte; WebListo los guarda por su cuenta. ', ui.name + ' receives these details to deliver your order; WebListo stores them on its behalf. ')) +
      '<a href="/privacidad#clientes" target="_blank" rel="noopener">' + h(t('Aviso de privacidad', 'Privacy notice')) + '</a></p></div></div>' +
      '<div class="mp-sheet-bar"><button type="button" class="mp-btn mp-btn-main" id="mc-go"></button></div>');
    open = true;
    paintSheet();
    if (window.miniTrack && !ui.preview) miniTrack('mini_cart_open', { slug: slug });
  }

  function paintSheet() {
    if (!$('mc-lines')) return;
    var ls = lines(), sub = subtotal(), short = shop.min && sub < shop.min, home = form.method === 'delivery';
    $('mc-lines').innerHTML = ls.map(function (l) {
      return '<div class="mc-line"><div><b>' + h(l.p.name) + '</b>' + (l.p.variant ? '<small>' + h(l.p.variant) + '</small>' : '') + '<small>' + h(price(l.p.price)) + (l.p.left && l.qty >= l.p.left ? ' · ' + h(t('no hay más', 'no more left')) : '') + '</small></div>' +
        control(l.p, 'mp-interest') + '<strong>' + h(price(cents(l.p.price) * l.qty / 100)) + '</strong></div>';
    }).join('') || '<p class="mc-hint">' + h(t('Tu pedido está vacío.', 'Your order is empty.')) + '</p>';
    $('mc-where').hidden = !home;
    $('mc-email-hint').textContent = form.pay === 'online' ? t('Mercado Pago lo pide para tu comprobante.', 'Mercado Pago needs it for your receipt.') : t('Opcional: te avisamos cuando avance.', 'Optional: we email you as it moves.');
    $('mc-tot').innerHTML = '<div><span>' + h(t('Productos', 'Products')) + '</span><span>' + h(price(sub)) + '</span></div>' +
      (home ? '<div><span>' + h(t('Envío', 'Delivery')) + '</span><span>' + h(zone() ? (fee() ? price(fee()) : t('Gratis', 'Free')) : t('Elige tu colonia', 'Choose your area')) + '</span></div>' : '') +
      '<div class="all"><span>Total</span><span>' + h(price(total())) + '</span></div>' +
      (short ? '<p>' + h(t('El pedido mínimo es de ' + price(shop.min) + '. Te faltan ' + price((cents(shop.min) - cents(sub)) / 100) + '.', 'The minimum order is ' + price(shop.min) + '. You need ' + price((cents(shop.min) - cents(sub)) / 100) + ' more.')) + '</p>' : '');
    var go = $('mc-go');
    go.disabled = busy || !ls.length || !!short;
    go.textContent = busy ? t('Enviando…', 'Sending…') : (form.pay === 'online' ? t('Ir a pagar', 'Go to payment') : t('Confirmar pedido', 'Place order')) + ' · ' + price(total());
  }

  var ERR = {
    unknown_zone: ['Elige tu colonia.', 'Choose your area.', 'zone'], missing_address: ['Escribe tu calle, número y referencias.', 'Enter your street, number and directions.', 'address'],
    missing_name: ['Escribe tu nombre.', 'Enter your name.', 'name'], invalid_phone: ['Revisa tu WhatsApp: son 10 dígitos.', 'Check your WhatsApp number.', 'phone'],
    invalid_email: ['Revisa tu correo.', 'Check your email.', 'email'], missing_email: ['Para pagar en línea hace falta tu correo.', 'Paying online needs your email.', 'email'],
    out_of_stock: ['Ya no hay suficiente de algún producto. Ajustamos tu pedido; revísalo.', 'There is not enough of a product any more. We adjusted your order; please check it.'],
    not_available: ['Un producto ya no está disponible y lo quitamos. Revisa tu pedido.', 'A product is no longer available and was removed. Please check your order.'],
    total_changed: ['Cambió un precio o el envío. Revisa el nuevo total y confirma otra vez.', 'A price or the delivery fee changed. Check the new total and confirm again.'],
    below_minimum: ['Tu pedido no llega al mínimo.', 'Your order is below the minimum.'], orders_off: ['Este negocio no está recibiendo pedidos en línea por ahora.', 'This shop is not taking online orders right now.'],
    bad_payment: ['Esa forma de pago ya no está disponible. Elige otra.', 'That payment method is no longer available. Choose another.'], bad_method: ['Esa forma de entrega ya no está disponible. Elige otra.', 'That delivery option is no longer available. Choose another.'],
    payment_unavailable: ['No pudimos abrir el pago en línea. Intenta de nuevo o elige otra forma de pago.', 'We could not open the online payment. Try again or choose another method.'],
    text_too_long: ['Un texto es demasiado largo.', 'A text is too long.'], rate_limited: ['Demasiados intentos. Espera unos minutos.', 'Too many attempts. Wait a few minutes.']
  };
  function say(code) {
    var e = ERR[code] || ['No se pudo enviar tu pedido. Intenta de nuevo; no se duplica.', 'Your order could not be sent. Try again; it will not be duplicated.'];
    var m = $('mc-msg'); if (!m) return;
    m.textContent = t(e[0], e[1]);
    var f = e[2] && $('mc-' + e[2]);
    if (f) { f.setAttribute('aria-invalid', 'true'); f.setAttribute('aria-describedby', 'mc-msg'); f.focus(); }
    m.scrollIntoView({ block: 'nearest' });
  }

  function submit() {
    if (busy) return;
    Array.prototype.forEach.call(document.querySelectorAll('.mc [aria-invalid]'), function (x) { x.removeAttribute('aria-invalid'); });
    $('mc-msg').textContent = '';
    var bad = form.method === 'delivery' && !form.zone ? 'unknown_zone' : form.method === 'delivery' && (form.address || '').trim().length < 5 ? 'missing_address' : !(form.name || '').trim() ? 'missing_name'
      : (form.phone || '').replace(/\D/g, '').length < 10 ? 'invalid_phone' : form.pay === 'online' && !(form.email || '').trim() ? 'missing_email' : null;
    if (bad) { say(bad); return; }
    if (ui.preview) { $('mc-msg').textContent = t('Esta es la vista previa: aquí no se envían pedidos.', 'This is the preview: orders are not sent here.'); $('mc-msg').scrollIntoView({ block: 'nearest' }); return; }
    write('wl_buyer', { name: form.name, phone: form.phone, email: form.email, address: form.address });
    key = key || uuid(); busy = true; paintSheet();
    fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'place', slug: slug, client_key: key, expected: total(),
      items: lines().map(function (l) { return { id: l.p.id, qty: l.qty }; }), method: form.method, zone_id: form.zone || null, address: form.address, name: form.name, phone: form.phone, email: form.email, payment: form.pay, notes: form.notes }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); })
      .then(function (r) {
        busy = false;
        if (r.ok && r.d.token) {
          cart = {}; key = null; write('wl_cart:' + slug, cart);
          write('wl_order:' + slug, { token: r.d.token, at: Date.now() }); write('wl_order', { token: r.d.token, at: Date.now() });
          if (window.miniTrack) miniTrack('mini_order', { slug: slug });
          location.href = r.d.pay_url && /^https:\/\//.test(r.d.pay_url) ? r.d.pay_url : '/pedido#' + r.d.token;
          return;
        }
        // Nothing was ordered: the next try is a new one. After a 5xx we can't know, so the same key is kept.
        if (r.status < 500 || r.d.error === 'payment_unavailable') key = null;
        if (r.d.store) { ui.update(r.d.store); if (open) openSheet(); }
        paint(); say(r.status === 429 ? 'rate_limited' : r.d.error);
      }).catch(function () { busy = false; paintSheet(); say(''); });
  }

  /** The link back to the last order made from this browser. */
  function lastOrder() { var o = read('wl_order:' + slug); return o && typeof o.token === 'string' && Date.now() - o.at < LAST ? o.token : null; }

  document.addEventListener('click', function (e) {
    if (!ui) return;
    var b = e.target.closest('[data-cart-set]');
    if (b) { var c = b.closest('[data-cart-for]'); setQty(c.getAttribute('data-cart-for'), +b.getAttribute('data-cart-set')); return; }
    if (e.target.closest('[data-cart-open]')) { openSheet(); return; }
    if (e.target.closest('#mc-go')) submit();
  });
  document.addEventListener('input', function (e) { var k = e.target.getAttribute && e.target.getAttribute('data-mc'); if (k) { form[k] = e.target.value; e.target.removeAttribute('aria-invalid'); if (k === 'zone') paintSheet(); } });
  document.addEventListener('change', function (e) { var m = /^mc-(method|pay)$/.exec(e.target.name || ''); if (m) { form[m[1]] = e.target.value; paintSheet(); } });

  var st = document.createElement('style');
  st.textContent = [
    '.mc-ctl{display:flex;flex:1;min-width:0}.mc-ctl>*{flex:1}.mc-ctl button{border:0;cursor:pointer}',
    '.mc-step{display:flex;align-items:center;justify-content:space-between;min-height:44px;border-radius:999px;background:var(--sand);color:var(--ink);box-sizing:border-box}',
    '.mc-step button{width:44px;height:44px;flex:none;border-radius:50%;background:none;color:inherit;font:600 1.25rem/1 var(--body)}.mc-step button[disabled]{opacity:.3;cursor:default}.mc-step b{font:700 .95rem var(--mono)}',
    '.mc-step button:focus-visible,.mc-link:focus-visible{outline:2px solid var(--mp-accent);outline-offset:-2px}',
    '.mp-prod-foot .mc-ctl{margin-top:10px}.mp-prod-foot .mc-ctl .mp-interest{margin-top:0}.mp-sheet-bar .mc-step{min-height:48px}',
    '.mc-bar{display:none;position:fixed;left:16px;right:16px;bottom:calc(14px + var(--mc-lift,0px) + env(safe-area-inset-bottom));z-index:15}.has-cart .mc-bar{display:flex}.has-cart .mp-float{display:none !important}',
    '.mc-bar .mp-btn{flex:1;min-height:56px;justify-content:space-between;gap:12px;font-size:1rem;white-space:nowrap;box-shadow:0 10px 30px rgba(var(--mp-ink-rgb),.35)}.mc-bar b{font:700 .95rem var(--mono)}',
    '.has-cart{padding-bottom:84px}@media (max-width:759px){.has-chat .mc-bar{right:84px}}@media (max-width:380px){.mc-bar .mp-btn{padding:0 16px;font-size:.92rem}.mc-bar b{font-size:.86rem}}',
    '@media (min-width:760px){.mc-bar{left:50%;right:auto;width:400px;transform:translateX(-50%)}}',
    '.mc .mp-sheet-body{padding-top:22px}.mc #mp-sheet-title{font-size:1.45rem;margin:0 48px 6px 0}.mc [hidden]{display:none}',
    '.mc-line{display:grid;grid-template-columns:minmax(0,1fr) 124px 92px;gap:10px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}.mc-line b{display:block;font-size:.95rem;line-height:1.3;overflow-wrap:anywhere}',
    '.mc-line small{display:block;font-size:.8rem;color:var(--on-sand)}.mc-line strong{font:700 .88rem var(--mono);text-align:right}',
    '@media (max-width:420px){.mc-line{grid-template-columns:minmax(0,1fr) 120px}.mc-line strong{grid-column:2;margin-top:-4px;text-align:center}.mc-line>div{grid-row:1/3}}',
    '.mc-opts{display:grid;gap:8px}@media (min-width:600px){.mc-opts{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}}',
    '.mc-opt{display:flex;gap:12px;align-items:flex-start;padding:13px 14px;border:1px solid var(--line);border-radius:14px;background:var(--white);cursor:pointer}.mc-opt:has(input:checked){border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}',
    '.mc-opt:has(input:focus-visible){outline:2px solid var(--mp-accent);outline-offset:2px}.mc-opt input{flex:none;width:20px;height:20px;margin:1px 0 0;accent-color:var(--ink)}.mc-opt b{display:block;font-size:.95rem;line-height:1.35}.mc-opt small{display:block;font-size:.82rem;color:var(--on-sand);margin-top:2px;overflow-wrap:anywhere}',
    '.mc-f{display:block;margin-top:12px}.mc-f span{display:block;font-weight:600;font-size:.86rem;margin-bottom:5px}.mc-f small,.mc-hint{font-size:.82rem;line-height:1.45;color:var(--on-sand);margin:6px 0 0}.mc-f small{display:block}',
    '.mc-f input,.mc-f select{width:100%;box-sizing:border-box;min-height:48px;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background-color:var(--white);color:var(--ink);font:16px var(--body)}.mc-f :is(input,select):focus-visible{outline:2px solid var(--mp-accent);outline-offset:1px}.mc-f [aria-invalid]{border-color:#a23a24}',
    '.mc-hint a,.mc-link{color:inherit;text-decoration:underline;font:inherit;background:none;border:0;padding:0;cursor:pointer}',
    '.mc-tot{margin-top:20px;padding:14px 0 4px;border-top:1px solid var(--line)}.mc-tot div{display:flex;justify-content:space-between;gap:12px;font-size:.95rem;padding:4px 0}.mc-tot .all{font-weight:700;font-size:1.15rem}.mc-tot p{margin:6px 0 0;color:#a23a24;font-size:.88rem}',
    '.mc-msg{margin:0;color:#a23a24;font-weight:600;font-size:.92rem;line-height:1.4}.mc-msg:not(:empty){margin:8px 0 6px;padding:11px 14px;border-radius:12px;background:#f8e4df}',
    '.mp-sheet-bar .mp-btn[disabled]{opacity:.45;cursor:default}',
    '.mc-last{display:inline-flex;margin-right:16px;align-items:center;min-height:44px;color:var(--mp-link);font-weight:600;font-size:.92rem}'
  ].join('');
  document.head.appendChild(st);

  return {
    /** ui: { t, wa, show, name, slug, preview, update(store) }. Safe on every render. */
    setup: function (store, helpers) {
      ui = helpers; items = store.products || []; shop = store.shop;
      if (slug !== ui.slug) {
        slug = ui.slug;
        var saved = read('wl_cart:' + slug), who = read('wl_buyer') || {};
        cart = {}; Object.keys(saved || {}).forEach(function (id) { if (Number.isInteger(saved[id]) && saved[id] > 0) cart[id] = saved[id]; });
        ['name', 'phone', 'email', 'address'].forEach(function (k) { if (typeof who[k] === 'string') form[k] = who[k]; });
      }
      prune();
    },
    control: control, paint: paint, lastOrder: lastOrder,
    closed: function () { open = false; },
    lines: function () { return lines().map(function (l) { return { id: l.p.id, qty: l.qty }; }); },
    count: count,
    /** From the assistant: adds, never more than there is. → what was really added. */
    add: function (list) {
      return (list || []).filter(function (x) { var p = item(x.id), had = cart[x.id] || 0; if (!p) return false; setQty(x.id, had + x.qty); return (cart[x.id] || 0) > had; });
    }
  };
})();
