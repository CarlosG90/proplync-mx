/**
 * WebListo Pro · the products on a customer's page (p.html)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * What the shop sells, with price and whether there is any left, and a search
 * box once the list is long. A shop that takes orders gets "Agregar" and the cart
 * (js/cart.js); in the others "Pedir" writes the owner about that product.
 *
 * WHY A SEPARATE FILE
 * p.html is already large, and pages without a store never download this.
 *
 * WHY SEARCH HIDES CARDS INSTEAD OF REDRAWING
 * Redrawing would drop the keyboard on a phone at every letter.
 * -----------------------------------------------------------------------------
 */
window.MiniStore = (function () {
  'use strict';
  var query = '';
  var SEARCH_FROM = 8;

  function plain(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function price(n) { return 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function full(p) { return p.name + (p.variant ? ' · ' + p.variant : ''); }

  /* Same pieces as the service cards (.mp-title, .mp-price, .mp-interest, .mp-fit), so a page that sells both
     reads as one design. Photos are shown whole, never cropped, like everywhere else on the page. */
  var BOX = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/></svg>';
  var ui = null, items = [];

  function leftText(p) { return p.left === 1 ? ui.t('Queda 1', 'Only 1 left') : ui.t('Quedan ' + p.left, 'Only ' + p.left + ' left'); }
  /** The order button, or "sold out". cls: the card's pill or the detail sheet's wide button. */
  function action(p, cls) {
    var t = ui.t, ask = t('Hola, quiero pedir: ', 'Hi, I would like to order: ') + full(p) + ' (' + price(p.price) + ')';
    if (p.out) return '<span class="mp-prod-out">' + escapeHtml(t('Agotado', 'Sold out')) + '</span>';
    if (ui.cart) return ui.cart.control(p, cls);
    var wa = ui.wa(ask);
    return wa ? '<a class="' + cls + '" href="' + wa + '" target="_blank" rel="noopener">' + ui.icon('i-wa') + escapeHtml(t('Pedir', 'Order')) + '</a>'
      : ui.chat(cls, ui.icon('i-chat') + escapeHtml(t('Pedir', 'Order')), ask);
  }

  function card(p, withPhotos) {
    var h = escapeHtml, img = safeUrl(p.image);
    return '<article class="mp-prod' + (p.out ? ' is-out' : '') + '" data-q="' + h(plain(full(p) + ' ' + (p.description || ''))) + '">' +
      '<button class="mp-prod-open" type="button" data-prod-open="' + h(p.id) + '" aria-label="' + h(ui.t('Ver detalles: ', 'View details: ') + full(p)) + '">' +
        (img ? ui.fit(p.image, 'mp-prod-img', full(p), true) : withPhotos ? '<div class="mp-prod-img is-empty">' + BOX + '</div>' : '') +
        '<div class="mp-prod-body"><h3 class="mp-title">' + h(p.name) + '</h3>' +
        (p.variant ? '<div class="mp-prod-var">' + h(p.variant) + '</div>' : '') +
        (p.description ? '<p>' + h(p.description) + '</p>' : '') + '</div></button>' +
      '<div class="mp-prod-foot"><div class="mp-price">' + h(price(p.price)) + '</div>' +
      (p.left ? '<div class="mp-prod-left">' + h(leftText(p)) + '</div>' : '') +
      action(p, 'mp-interest') + '</div></article>';
  }

  /** A product inside the chat (js/page-chat.js): photo, price and the same button. */
  function mini(p) {
    if (!ui) return '';
    var h = escapeHtml, img = cssUrl(p.image);
    return '<div class="mp-mini">' + (img ? '<button type="button" class="mp-mini-ph" data-mini-open="' + h(p.id) + '" style="background-image:url(\'' + img + '\')" aria-label="' + h(ui.t('Ver detalles: ', 'View details: ') + full(p)) + '"></button>' : '') +
      '<div class="mp-mini-t"><b>' + h(p.name) + '</b>' + (p.variant ? '<small>' + h(p.variant) + '</small>' : '') + '<span>' + h(price(p.price)) + (p.left ? ' · ' + h(leftText(p)) : '') + '</span></div>' +
      '<div class="mp-mini-a">' + action(p, 'mp-interest') + '</div></div>';
  }
  document.addEventListener('click', function (e) { var b = e.target.closest('[data-mini-open]'); if (b) open(b.getAttribute('data-mini-open')); });

  /** helpers: the page's own { t, wa, chat, icon, fit, business, show, cart }. cart is js/cart.js or null. */
  function html(store, helpers) {
    ui = helpers;
    items = (store && store.products) || [];
    if (!items.length) return '';
    var t = ui.t, h = escapeHtml;
    // A shop with no photos yet gets compact cards, not a wall of empty frames.
    var withPhotos = items.some(function (p) { return !!safeUrl(p.image); });
    return '<section class="mp-store" id="productos" aria-labelledby="mp-store-h"><div class="mp-wrap">' +
      '<div class="mp-list-head"><div class="mp-kicker">' + h(items.length + ' ' + (items.length === 1 ? t('producto', 'product') : t('productos', 'products'))) + '</div>' +
      '<h2 id="mp-store-h">' + h(ui.business ? t('Nuestros', 'Our') : t('Mis', 'My')) + ' <em>' + h(t('productos', 'products')) + '</em></h2></div>' +
      (ui.cart && ui.cart.lastOrder() ? '<a class="mc-last" href="/pedido#' + h(ui.cart.lastOrder()) + '">' + h(t('Ver mi último pedido', 'View my last order')) + ' →</a>' : '') +
      (items.length >= SEARCH_FROM ? '<input class="mp-store-q" type="search" autocomplete="off" value="' + h(query) + '" placeholder="' + h(t('¿Qué buscas?', 'What are you looking for?')) + '" aria-label="' + h(t('Buscar producto', 'Search products')) + '">' : '') +
      '<div class="mp-prods">' + items.map(function (p) { return card(p, withPhotos); }).join('') + '</div>' +
      '<p class="mp-store-none" hidden>' + h(t('No encontramos eso. Pregúntanos, quizá lo tenemos.', 'We could not find that. Ask us, we may have it.')) + '</p>' +
      '</div></section>';
  }

  /** One product in the page's own detail sheet: whole photo, full description, order. */
  function open(id) {
    var p = items.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    var t = ui.t, h = escapeHtml, facts = [[t('Precio', 'Price'), price(p.price)]];
    if (p.variant) facts.push([t('Presentación', 'Option'), p.variant]);
    facts.push([t('Existencia', 'Stock'), p.out ? t('Agotado', 'Sold out') : p.left ? leftText(p) : t('Disponible', 'Available')]);
    ui.show('<div class="mp-sheet-scroll" style="position:relative">' +
        '<button class="mp-close" type="button" id="mp-close" aria-label="' + h(t('Cerrar', 'Close')) + '">×</button>' +
        (safeUrl(p.image) ? '<div class="mp-gallery-wrap"><div class="mp-gallery sq">' + ui.fit(p.image, 'mp-slide', full(p), false) + '</div></div>' : '<div style="height:56px"></div>') +
        '<div class="mp-sheet-body"><div class="mp-loc">' + h(t('Producto', 'Product')) + '</div>' +
        '<h2 class="mp-title" id="mp-sheet-title" style="font-size:1.45rem">' + h(p.name) + '</h2>' +
        '<div class="mp-facts">' + facts.map(function (f) { return '<div class="mp-fact"><span>' + h(f[0]) + '</span><b>' + h(f[1]) + '</b></div>'; }).join('') + '</div>' +
        (p.description ? '<h3>' + h(t('Descripción', 'Description')) + '</h3><p class="mp-desc">' + h(p.description) + '</p>' : '') +
        '</div></div><div class="mp-sheet-bar">' + action(p, 'mp-btn mp-btn-main') + '</div>');
  }

  function filter(root) {
    var cards = root.querySelectorAll('.mp-prod'), shown = 0, q = plain(query.trim());
    for (var i = 0; i < cards.length; i++) {
      var ok = !q || cards[i].getAttribute('data-q').indexOf(q) !== -1;
      cards[i].hidden = !ok;
      if (ok) shown++;
    }
    var none = root.querySelector('.mp-store-none');
    if (none) none.hidden = shown > 0;
  }

  /** After each draw of the page: wire the search box and keep what was typed. */
  function watch(root) {
    var box = root.querySelector('.mp-store-q');
    if (!box) return;
    box.addEventListener('input', function () { query = box.value; filter(root); });
    filter(root);
  }

  var st = document.createElement('style');
  st.textContent = [
    '.mp-store{padding:36px 0 40px;scroll-margin-top:56px}.is-preview .mp-store{scroll-margin-top:118px}',
    '.mp-store + .mp-svcs{padding:0 0 40px}',
    '.mp-store-q{width:100%;box-sizing:border-box;min-height:48px;margin:0 0 16px;padding:10px 18px;border:1px solid var(--line);border-radius:999px;background:var(--white);color:var(--ink);font:16px var(--body)}',
    '.mp-store-q:focus-visible{outline:2px solid var(--mp-accent);outline-offset:1px}',
    '@media (min-width:700px){.mp-store-q{max-width:380px}}',
    '.mp-prods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
    '@media (min-width:700px){.mp-prods{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}}',
    '@media (min-width:1040px){.mp-prods{grid-template-columns:repeat(4,minmax(0,1fr))}}',
    '.mp-prod{display:flex;flex-direction:column;background:var(--white);border:1px solid var(--line);border-radius:16px;overflow:hidden;box-shadow:var(--shadow-sm)}',
    '.mp-prod[hidden]{display:none}',
    '.mp-prod-open{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;justify-content:flex-start;width:100%;flex:1}',
    '.mp-prod-open:focus-visible{outline:2px solid var(--mp-accent);outline-offset:-2px;border-radius:16px}',
    '.mp-prod-img{aspect-ratio:1/1;flex:none}',
    '.mp-prod-img.is-empty{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--sand),var(--sand-2));color:var(--on-sand-light)}',
    '.mp-prod-img.is-empty svg{width:38px;height:38px;opacity:.5}',
    '.mp-prod.is-out .mp-prod-img{filter:grayscale(1);opacity:.55}',
    '.mp-prod-body{padding:12px 14px 0}',
    '.mp-prod .mp-title{margin:0;font-size:1.05rem;overflow-wrap:anywhere}',
    '.mp-prod-var{font-size:.82rem;color:var(--on-sand);margin-top:3px}',
    '.mp-prod-body p{margin:6px 0 0;font-size:.82rem;line-height:1.45;color:var(--on-sand);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.mp-prod-foot{padding:10px 14px 14px}',
    '.mp-prod-left{font-size:.78rem;font-weight:600;color:#8a5a00;margin-top:3px}',
    '.mp-prod-foot .mp-interest,.mp-prod-foot .mp-prod-out{width:100%;box-sizing:border-box;margin-top:10px;min-height:44px;justify-content:center}',
    '.mp-prod-out{display:flex;flex:1;align-items:center;justify-content:center;min-height:50px;border-radius:999px;border:1px solid var(--line);background:var(--sand);color:var(--on-sand);font:600 .8rem var(--body)}',
    '.mp-mini{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 11px;align-items:center;padding:10px;background:#fff;color:#14202f;border-radius:14px;width:min(300px,100%);box-sizing:border-box}',
    '.mp-mini-ph{width:60px;height:60px;border:0;padding:0;border-radius:10px;background:#f2eee6 center/contain no-repeat;cursor:pointer}.mp-mini-t{grid-column:2;min-width:0;line-height:1.3}.mp-mini-t:first-child{grid-column:1/3}.mp-mini-t b,.mp-mini-t small{display:block;overflow-wrap:anywhere}.mp-mini-t b{font-size:15px}.mp-mini-t small{font-size:13px;color:#4d596b}.mp-mini-t span{font-size:14px;font-weight:700}',
    '.mp-mini-a{grid-column:1/3;display:flex}.mp-mini-a>*,.mp-mini-a .mp-interest{flex:1;justify-content:center;min-height:44px;box-sizing:border-box}',
    '.mp-store-none{color:var(--on-sand);text-align:center;margin:18px 0}'
  ].join('');
  document.head.appendChild(st);

  return { html: html, watch: watch, open: open, mini: mini };
})();
