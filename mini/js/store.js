/**
 * WebListo Pro · the products on a customer's page (p.html)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * What the shop sells, with price and whether there is any left, and a search
 * box once the list is long. "Pedir" writes the owner about that product (the
 * cart and orders come in stage 2).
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
  function price(n) { return '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }

  /** ui: the page's own helpers { t, wa, chat, icon }. */
  function card(p, ui) {
    var t = ui.t, h = escapeHtml;
    var name = p.name + (p.variant ? ' · ' + p.variant : '');
    var ask = t('Hola, quiero pedir: ', 'Hi, I would like to order: ') + name + ' (' + price(p.price) + ')';
    var wa = ui.wa(ask);
    var img = safeUrl(p.image);
    var label = ui.icon('i-wa') + h(t('Pedir', 'Order'));
    var action = p.out ? '<span class="mp-prod-out">' + h(t('Agotado', 'Sold out')) + '</span>'
      : wa ? '<a class="mp-interest" href="' + wa + '" target="_blank" rel="noopener">' + label + '</a>'
      : ui.chat('mp-interest', ui.icon('i-chat') + h(t('Pedir', 'Order')), ask);
    return '<article class="mp-prod' + (p.out ? ' is-out' : '') + '" data-q="' + h(plain(name + ' ' + (p.description || ''))) + '">' +
      (img ? '<img class="mp-prod-img" src="' + img + '" alt="' + h(name) + '" loading="lazy" decoding="async">' : '<div class="mp-prod-img is-empty" aria-hidden="true">' + h(p.name.charAt(0).toUpperCase()) + '</div>') +
      '<div class="mp-prod-body"><h3>' + h(p.name) + '</h3>' +
      (p.variant ? '<div class="mp-prod-var">' + h(p.variant) + '</div>' : '') +
      (p.description ? '<p>' + h(p.description) + '</p>' : '') +
      '<div class="mp-prod-price">' + h(price(p.price)) + '</div>' +
      (p.left ? '<div class="mp-prod-left">' + h(p.left === 1 ? t('Queda 1', 'Only 1 left') : t('Quedan ' + p.left, 'Only ' + p.left + ' left')) + '</div>' : '') +
      '</div>' + action + '</article>';
  }

  function html(store, ui) {
    var list = (store && store.products) || [];
    if (!list.length) return '';
    var t = ui.t, h = escapeHtml;
    return '<section class="mp-store" aria-labelledby="mp-store-h"><div class="mp-wrap">' +
      '<div class="mp-list-head"><h2 id="mp-store-h">' + h(t('Nuestros', 'Our')) + ' <em>' + h(t('productos', 'products')) + '</em></h2></div>' +
      (list.length >= SEARCH_FROM ? '<input class="mp-store-q" type="search" autocomplete="off" value="' + h(query) + '" placeholder="' + h(t('¿Qué buscas?', 'What are you looking for?')) + '" aria-label="' + h(t('Buscar producto', 'Search products')) + '">' : '') +
      '<div class="mp-prods">' + list.map(function (p) { return card(p, ui); }).join('') + '</div>' +
      '<p class="mp-store-none" hidden>' + h(t('No encontramos eso. Pregúntanos, quizá lo tenemos.', 'We could not find that. Ask us, we may have it.')) + '</p>' +
      '</div></section>';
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
    '.mp-store{padding:36px 0 8px}',
    '.mp-store-q{width:100%;box-sizing:border-box;min-height:48px;margin:0 0 14px;padding:10px 16px;border:1.5px solid var(--line);border-radius:999px;background:var(--white);color:var(--ink);font:16px var(--body)}',
    '.mp-prods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
    '@media (min-width:760px){.mp-prods{grid-template-columns:repeat(4,minmax(0,1fr))}}',
    '.mp-prod{display:flex;flex-direction:column;background:var(--white);border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:var(--shadow-sm)}',
    '.mp-prod[hidden]{display:none}',
    '.mp-prod-img{width:100%;aspect-ratio:1/1;object-fit:cover;display:block}',
    '.mp-prod-img.is-empty{display:flex;align-items:center;justify-content:center;background:var(--sand-2,#eee6d8);color:var(--on-sand);font:600 2rem var(--body)}',
    '.mp-prod.is-out .mp-prod-img{filter:grayscale(1);opacity:.55}',
    '.mp-prod-body{flex:1;padding:11px 12px 4px}',
    '.mp-prod h3{margin:0;font:600 .95rem/1.3 var(--body);color:var(--ink);overflow-wrap:anywhere}',
    '.mp-prod-var{font-size:.82rem;color:var(--on-sand);margin-top:2px}',
    '.mp-prod p{margin:6px 0 0;font-size:.82rem;line-height:1.4;color:var(--on-sand);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.mp-prod-price{margin-top:8px;font:700 1.08rem var(--body);color:var(--ink)}',
    '.mp-prod-left{font-size:.8rem;font-weight:600;color:#8a5a00}',
    '.mp-prod .mp-interest,.mp-prod-out{margin:8px 10px 10px;min-height:44px;display:flex;align-items:center;justify-content:center;gap:7px}',
    '.mp-prod-out{border-radius:10px;border:1px dashed var(--line);color:var(--on-sand);font-weight:600;font-size:.9rem}',
    '.mp-store-none{color:var(--on-sand);text-align:center;margin:18px 0}'
  ].join('');
  document.head.appendChild(st);

  return { html: html, watch: watch };
})();
