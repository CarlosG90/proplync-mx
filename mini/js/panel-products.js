/**
 * WebListo Pro · the products in the panel's "Tienda" tab (orders: js/panel-orders.js)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Where a shop keeps what it sells: price, photo, how many are left, and whether
 * it shows. A list pasted from WhatsApp becomes products after the owner reviews
 * them. API: /api/panel?resource=products (api/_products.js).
 *
 * WHY A SEPARATE FILE
 * panel.html is already very large. It gets the panel's own helpers through init().
 *
 * The tab stays hidden unless the page has had Pro (GET answers offered: false).
 * -----------------------------------------------------------------------------
 */
window.PanelProducts = (function () {
  'use strict';
  var H = null;            // the panel's helpers
  var P = { offered: false, active: false, until: null, products: [], limit: 300, editing: null, image: null, found: [] };
  var API = '/api/panel?resource=products';

  function $(id) { return document.getElementById(id); }
  function t(es, en) { return H.t(es, en); }
  function h(s) { return escapeHtml(s); }
  function money(n) { return 'MXN $' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function plain(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function label(p) { return p.name + (p.variant ? ' · ' + p.variant : ''); }

  function set(data) {
    P.offered = !!(data && data.offered);
    P.active = !!(data && data.active);
    P.until = (data && data.pro_until) || null;
    P.products = (data && data.products) || [];
    P.limit = (data && data.limit) || 300;
    var tab = $('pn-tab-products');
    tab.hidden = !P.offered;
  }
  async function refresh() {
    var r = await H.api(API);
    if (r.ok) { set(r.data); render(); }
  }

  function stockPill(p) {
    if (!p.available) return '<span class="pn-pill">' + h(t('Oculto', 'Hidden')) + '</span>';
    if (p.stock === null) return '<span class="pn-pill">' + h(t('Disponible', 'Available')) + '</span>';
    if (p.stock <= 0) return '<span class="pn-pill pn-pill-bad">' + h(t('Agotado', 'Sold out')) + '</span>';
    return '<span class="pn-pill' + (p.stock <= 5 ? ' pn-pill-warn' : '') + '">' + h(p.stock === 1 ? t('Queda 1', '1 left') : t('Quedan ' + p.stock, p.stock + ' left')) + '</span>';
  }

  function renderList() {
    var q = plain($('pn-prod-q').value.trim());
    var list = P.products.filter(function (p) { return !q || plain(label(p)).indexOf(q) !== -1; });
    if (!P.products.length) {
      $('pn-prods').innerHTML = '<li class="pn-sub" style="padding:8px 2px">' + h(t('Todavía no tienes productos. Agrega uno o pega tu lista de precios.', 'No products yet. Add one or paste your price list.')) + '</li>';
      return;
    }
    // Once some products have a photo, the others keep an empty frame so the names stay aligned.
    var anyPhoto = P.products.some(function (p) { return !!cssUrl(p.image); });
    $('pn-prods').innerHTML = list.length ? list.map(function (p) {
      var cover = cssUrl(p.image);
      return '<li class="pn-item">' +
        (cover ? '<div class="pn-thumb" style="background-image:url(\'' + cover + '\')"></div>' : anyPhoto ? '<div class="pn-thumb"></div>' : '') +
        '<div class="pn-item-main"><div class="pn-item-title">' + h(p.name) + '</div>' + (p.variant ? '<div class="pn-prod-var">' + h(p.variant) + '</div>' : '') +
        '<div class="pn-item-meta"><span>' + h(money(p.price)) + '</span>' + stockPill(p) + '</div></div>' +
        '<button class="pn-btn pn-line pn-edit" type="button" data-prod="' + h(p.id) + '"' + (locked() ? ' disabled' : '') + '>' + h(t('Editar', 'Edit')) + '</button></li>';
    }).join('') : '<li class="pn-sub" style="padding:8px 2px">' + h(t('Nada con ese nombre.', 'Nothing by that name.')) + '</li>';
  }

  /* Only a shop that was paid and ended is read-only; one never paid can be filled before buying. */
  function locked() { return !P.active && !!P.until; }

  function render() {
    if (!H) return;
    var n = P.products.length;
    $('pn-prod-used').textContent = n + ' / ' + P.limit;
    $('pn-prod-q').hidden = n < 8;
    $('pn-prod-q').placeholder = t('Buscar producto', 'Search products');
    $('pn-prod-off').hidden = !locked();
    $('pn-prod-off').textContent = t('Tu tienda venció: tus productos están guardados, pero no se ven en tu página. Renueva para editarlos.',
      'Your shop ended: your products are saved but not shown on your page. Renew to edit them.');
    $('pn-prod-new').disabled = locked() || n >= P.limit;
    $('pn-prod-paste').disabled = locked() || n >= P.limit;
    renderList();
    if (H.changed) H.changed();
  }

  /* ---------- editor ---------- */
  function renderPhoto() {
    var u = P.image && safeUrl(P.image);
    $('pr-photo').innerHTML = u
      ? '<div class="pn-ph"><img src="' + u + '" alt=""><button type="button" id="pr-photo-rm" aria-label="' + h(t('Quitar foto', 'Remove photo')) + '">×</button></div>'
      : '<label class="pn-add"><svg><use href="#i-cam"/></svg><span>' + h(t('Agregar', 'Add')) + '</span><input type="file" accept="image/*" id="pr-file"></label>';
    if ($('pr-photo-rm')) $('pr-photo-rm').onclick = function () { P.image = null; renderPhoto(); };
    if ($('pr-file')) $('pr-file').onchange = async function () {
      var f = this.files && this.files[0];
      if (!f) return;
      $('pr-save').disabled = true;
      H.msg($('pr-msg'), t('Subiendo foto…', 'Uploading photo…'));
      var url = await H.upload(f, 'product');
      $('pr-save').disabled = false;
      H.msg($('pr-msg'), url ? '' : t('No se pudo subir la foto.', 'The photo could not be uploaded.'), url ? '' : 'err');
      if (url) { P.image = url; renderPhoto(); }
    };
  }
  function syncStock() { $('pr-stock-wrap').hidden = !$('pr-counted').checked; }
  function open(id) {
    var p = id ? P.products.filter(function (x) { return x.id === id; })[0] : null;
    P.editing = p ? p.id : null;
    P.stock = p ? p.stock : null;
    P.image = p ? p.image : null;
    $('pr-title').textContent = p ? t('Editar producto', 'Edit product') : t('Nuevo producto', 'New product');
    $('pr-name').value = p ? p.name : '';
    $('pr-variant').value = p ? p.variant || '' : '';
    $('pr-desc').value = p ? p.description || '' : '';
    $('pr-price').value = p ? p.price : '';
    $('pr-counted').checked = !!(p && p.stock !== null);
    $('pr-stock').value = p && p.stock !== null ? p.stock : '';
    $('pr-visible').checked = !p || p.available;
    $('pr-del').hidden = !p;
    $('pr-del').dataset.confirm = ''; $('pr-del').textContent = t('Eliminar producto', 'Delete product');
    renderPhoto(); syncStock(); H.msg($('pr-msg'), '');
    H.sheet('pr');
  }
  async function save() {
    var name = $('pr-name').value.trim(), price = $('pr-price').value.trim(), counted = $('pr-counted').checked, stock = $('pr-stock').value.trim();
    if (!name) { H.msg($('pr-msg'), H.errText('missing_name_product'), 'err'); return; }
    if (price === '') { H.msg($('pr-msg'), H.errText('invalid_price'), 'err'); return; }
    if (counted && stock === '') { H.msg($('pr-msg'), H.errText('invalid_stock'), 'err'); return; }
    var body = {
      name: name, variant: $('pr-variant').value.trim() || null, description: $('pr-desc').value.trim() || null,
      price: Number(price), stock: counted ? Number(stock) : null, image: P.image || null, available: $('pr-visible').checked
    };
    // An order may have taken pieces while this was open: the count is sent only if the owner changed it.
    if (P.editing && body.stock === P.stock) delete body.stock;
    $('pr-save').disabled = true;
    var r = P.editing ? await H.api(API + '&id=' + encodeURIComponent(P.editing), H.jsonOpts('PUT', body)) : await H.api(API, H.jsonOpts('POST', body));
    $('pr-save').disabled = false;
    if (!r.ok) { H.msg($('pr-msg'), H.errText(r.data.error), 'err'); return; }
    H.close('pr');
    await refresh();
    H.msg($('pn-prod-msg'), t('Guardado.', 'Saved.'), 'ok');
  }
  async function remove() {
    var b = $('pr-del');
    if (!P.editing) return;
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = t('Toca otra vez para eliminar', 'Tap again to delete'); return; }
    var r = await H.api(API + '&id=' + encodeURIComponent(P.editing), { method: 'DELETE' });
    if (!r.ok) { H.msg($('pr-msg'), H.errText(r.data.error), 'err'); return; }
    H.close('pr');
    await refresh();
    H.msg($('pn-prod-msg'), t('Producto eliminado.', 'Product deleted.'), 'ok');
  }

  /* ---------- paste a price list: read, review, add ---------- */
  function openPaste() {
    $('pp-text').value = ''; $('pp-list').innerHTML = ''; $('pp-add').hidden = true; $('pp-read').hidden = false;
    P.found = []; H.msg($('pp-msg'), '');
    H.sheet('pp');
  }
  async function read() {
    var b = $('pp-read');
    b.disabled = true; H.msg($('pp-msg'), t('Leyendo…', 'Reading…'));
    var r = await H.api(API, H.jsonOpts('POST', { paste: $('pp-text').value }));
    b.disabled = false;
    if (!r.ok) { H.msg($('pp-msg'), H.errText(r.data.error), 'err'); return; }
    P.found = r.data.products || [];
    H.msg($('pp-msg'), t('Revisa y quita lo que no quieras agregar.', 'Review and untick what you don\'t want.'));
    $('pp-list').innerHTML = P.found.map(function (x, i) {
      return '<li class="pn-item"><label class="pn-check" style="flex:1"><input type="checkbox" data-pp="' + i + '" checked>' +
        '<span><b>' + h(label(x)) + '</b><br>' + h(money(x.price) + (x.stock !== null ? ' · ' + x.stock + ' ' + t('en existencia', 'in stock') : '')) + '</span></label></li>';
    }).join('');
    $('pp-add').hidden = false; b.hidden = true;
  }
  async function addFound() {
    var items = Array.from(document.querySelectorAll('[data-pp]')).filter(function (c) { return c.checked; }).map(function (c) { return P.found[+c.getAttribute('data-pp')]; });
    if (!items.length) { H.close('pp'); return; }
    var b = $('pp-add');
    b.disabled = true; H.msg($('pp-msg'), t('Agregando…', 'Adding…'));
    var r = await H.api(API, H.jsonOpts('POST', { items: items }));
    b.disabled = false;
    if (!r.ok) { H.msg($('pp-msg'), H.errText(r.data.error), 'err'); return; }
    H.close('pp');
    await refresh();
    var added = (r.data.products || []).length, skipped = r.data.skipped || 0;
    H.msg($('pn-prod-msg'), t('Agregamos ' + added + ' producto(s).', 'Added ' + added + ' product(s).') +
      (skipped ? ' ' + t(skipped + ' ya estaban.', skipped + ' were already there.') : ''), 'ok');
  }

  function init(helpers) {
    H = helpers;
    $('pn-prod-new').onclick = function () { open(null); };
    $('pn-prod-paste').onclick = openPaste;
    $('pn-prod-q').oninput = renderList;
    $('pn-prods').addEventListener('click', function (e) { var b = e.target.closest('[data-prod]'); if (b) open(b.getAttribute('data-prod')); });
    $('pr-counted').onchange = syncStock;
    $('pr-save').onclick = save;
    $('pr-del').onclick = remove;
    $('pp-read').onclick = read;
    $('pp-add').onclick = addFound;
  }

  return { init: init, set: set, render: render, refresh: refresh, offered: function () { return P.offered; },
    state: function () { return { offered: P.offered, active: P.active, until: P.until, count: P.products.length }; } };
})();
