/* WebListo · Meta Pixel (ads measurement), only after the visitor says yes
   ─────────────────────────────────────────────────────────────────
   WHY: to see which Instagram/Facebook ads bring sign-ups and payments, and to let Meta find similar owners.
   WHY CONSENT FIRST: privacidad.html promised no advertising or tracking cookies. Nothing from Meta is loaded
   until the visitor taps "Aceptar" in the bar below; "Rechazar" (or closing the tab) keeps the page as before.
   WHY ONLY LANDING AND PANEL: this script is not loaded on the public customer pages (/:slug, p.html). Those
   visitors are our customers' clients, not ours, and must never be tracked for WebListo's ads.
   WHAT IT SENDS: the funnel step (page view, "create my page" tap, preview, sign-up, checkout, purchase value). No email, phone, name
   or page content: it rides on the anonymous events miniTrack already records (js/track.js).
   PIXEL: dataset "WebListo" in the WebListo Meta portfolio (public id, safe in the browser).
   Load after js/track.js. */
(function () {
  'use strict';
  var PIXEL_ID = '1101898939559405';
  var KEY = 'wl_ads_consent';          // 'yes' | 'no', kept in this browser
  var PRICES = { starter: 49, page: 249, page_year: 799, negocio: 499, page_month: 99, negocio_month: 199, pro_month: 349 }; // MXN, same as js/pay-config.js and api/_lib/plans.js
  var loaded = false;

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function es() {
    var l = get('proplync_lang') || document.documentElement.lang || 'es';
    return String(l).slice(0, 2) !== 'en';
  }

  function load() {
    if (loaded) return; loaded = true;
    /* Meta's standard loader, unchanged except for formatting. */
    (function (f, b, e, v, n, t, s) {
      if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      t = b.createElement(e); t.async = true; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
    })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', PIXEL_ID);
    window.fbq('track', 'PageView');
  }

  function send(name, props) {
    if (get(KEY) !== 'yes') return;
    load();
    try { window.fbq('track', name, props || {}); } catch (e) {}
  }

  /* Our own funnel names → Meta's standard events. */
  function onEvent(name, props) {
    props = props || {};
    // mini_start ("Crear mi página") comes long before a sign-up: the earliest sign of interest Meta can learn from.
    if (name === 'mini_start') send('Lead', props.business_type && props.business_type !== 'none' ? { content_category: props.business_type } : {});
    else if (name === 'mini_preview') send('ViewContent', props.business_type ? { content_category: props.business_type } : {});
    else if (name === 'mini_signup') send('CompleteRegistration', props.business_type ? { content_category: props.business_type } : {});
    else if (name === 'mini_checkout_open') {
      try { sessionStorage.setItem('wl_product', PRICES[props.product] ? props.product : 'page'); } catch (e) {}
      send('InitiateCheckout', { value: PRICES[props.product] || PRICES.page, currency: 'MXN' });
    } else if (name === 'mini_checkout_return' && props.result === 'ok') {
      var p = 'page'; try { p = sessionStorage.getItem('wl_product') || 'page'; } catch (e) {}
      send('Purchase', { value: PRICES[p] || PRICES.page, currency: 'MXN' });
    }
  }

  var orig = window.miniTrack;
  window.miniTrack = function (name, props) {
    if (orig) orig(name, props);
    try { onEvent(name, props); } catch (e) {}
  };

  function bar() {
    var d = document.createElement('div');
    d.id = 'wl-consent';   // js/webchat.js lifts the chat above this bar
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', es() ? 'Medición de anuncios' : 'Ad measurement');
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;max-width:520px;margin:0 auto;background:#0a1628;color:#f0ede8;border:1px solid rgba(201,169,110,.45);border-radius:14px;padding:10px 12px;font:13px/1.35 "Hanken Grotesk",system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35)';
    var msg = document.createElement('div');
    msg.textContent = es()
      ? '¿Meta puede medir nuestros anuncios? Recibe tus pasos aquí, no tu nombre, correo ni teléfono.'
      : 'May Meta measure our ads? It gets your steps here, not your name, email or phone.';
    var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap';
    function btn(label, primary, val) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.style.cssText = 'cursor:pointer;border-radius:10px;padding:0 16px;min-height:44px;font:600 14px inherit;font-family:inherit;border:1px solid #c9a96e;' + (primary ? 'background:#c9a96e;color:#0a1628' : 'background:transparent;color:#f0ede8');
      b.onclick = function () { set(KEY, val); d.remove(); if (val === 'yes') { load(); } };
      return b;
    }
    var more = document.createElement('a'); more.href = '/privacidad'; more.textContent = es() ? 'Saber más' : 'Learn more';
    more.style.cssText = 'color:#c9a96e;font-size:14px;margin-left:auto;padding:12px 0;text-decoration:underline';
    row.appendChild(btn(es() ? 'Aceptar' : 'Accept', true, 'yes'));
    row.appendChild(btn(es() ? 'Rechazar' : 'Decline', false, 'no'));
    row.appendChild(more);
    d.appendChild(msg); d.appendChild(row);
    document.body.appendChild(d);
  }

  var c = get(KEY);
  if (c === 'yes') load();
  else if (c !== 'no') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar); else bar();
  }
})();
