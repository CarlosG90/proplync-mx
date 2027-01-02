/* WebListo · chat with the assistant on the landing
   -----------------------------------------------------------------------------
   WHY THIS EXISTS
   Visitors ask before they sign up. This is the same assistant that answers on
   WhatsApp (api/chat.js → api/_bot.js), in a bubble on the page. The
   conversation lives only in this tab (sessionStorage 'wl_chat'); the server
   stores nothing. A person on WhatsApp is always one tap away, under the chat.

   WHY IT NO LONGER OPENS BY ITSELF (2026-12-24)
   Open, it covered the headline on a phone and the example page on a laptop,
   which are what a first visit is for. A small card next to the button invites
   once per tab instead, after the visitor has had time to read.

   WHY THE COMMON QUESTIONS ARE ANSWERED HERE
   Price, payment and "does it work for me" are what people ask first. Those
   answers are written below (QUICK), so they are instant and never depend on
   Groq's free limits. Anything typed goes to the assistant. Keep QUICK true:
   the price and terms are the ones in index.html (#precios).

   WHY TEXT NODES ONLY
   Replies are model output: untrusted. Every message is set with textContent,
   and the only link is the WhatsApp URL the server sends, checked to be wa.me.
   ----------------------------------------------------------------------------- */
(function () {
  var SLUG = 'weblisto';
  var KEY = 'wl_chat';
  var CLOSED = 'wl_chat_closed';
  var MAX = 12;
  function isEs() { try { return (localStorage.getItem('proplync_lang') || 'es') !== 'en'; } catch (e) { return true; } }
  function t(es, en) { return isEs() ? es : en; }
  function load() { try { var v = JSON.parse(sessionStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function save(list) { try { sessionStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) {} }
  function track(name) { if (window.miniTrack) window.miniTrack(name); }

  // Prices and the promotion's last day: api/_lib/plans.js (test/mini-plans.test.mjs keeps them equal).
  var PROMO = Date.now() < Date.parse('2027-02-08T06:00:00Z');
  var QUICK = [
    { q: ['¿Cuánto cuesta?', 'How much is it?'],
      a: [(PROMO ? 'Tu primer mes cuesta $49 pesos, con página, citas, empleado de IA y lista de clientes, si tu negocio es nuevo en WebListo (hasta el 7 de febrero). Después eliges: ' : 'Hay dos planes: ') +
            'Página, $99 pesos al mes, $249 por 3 meses o $799 por un año; o Negocio, con tu lista de clientes, $199 al mes o $499 por 3 meses. Si vendes productos, Tienda cuesta $349 al mes. No hay cargos automáticos y ves tu página terminada antes de pagar.',
          (PROMO ? 'Your first month is MXN 49, with page, bookings, AI employee and client list, if your business is new to WebListo (until 7 February). Then you choose: ' : 'There are two plans: ') +
            'Página, MXN 99 a month, MXN 249 for 3 months or MXN 799 for a year; or Negocio, with your client list, MXN 199 a month or MXN 499 for 3 months. If you sell products, Shop is MXN 349 a month. No automatic charges, and you see your finished page before you pay.'] },
    { q: ['¿Sirve para mi negocio?', 'Does it work for my business?'],
      a: ['Sirve si ofreces servicios, productos o propiedades y tus clientes te escriben por WhatsApp. Si vendes productos, con el plan Tienda tus clientes arman su pedido y eligen envío o recoger. ¿A qué te dedicas?',
          'It works if you offer services, products or properties and your clients message you on WhatsApp. If you sell products, with the Shop plan clients build their order and choose delivery or pickup. What do you do?'] },
    { q: ['¿Mis clientes pueden agendar?', 'Can my clients book?'],
      a: ['Sí, está incluido. Tu página muestra un calendario con tus días y horarios libres. Cada solicitud llega a tu panel y tú la confirmas.',
          'Yes, it is included. Your page shows a calendar with your free days and times. Each request arrives in your panel and you confirm it.'] },
    { q: ['¿Cómo pago?', 'How do I pay?'],
      a: ['Al final, cuando ya viste tu página. Con Mercado Pago: tarjeta, OXXO, SPEI o saldo. Se publica sola en cuanto se aprueba el pago. No cobramos comisión por tus citas ni por tus ventas.',
          'At the end, once you have seen your page. With Mercado Pago: card, OXXO, SPEI or balance. It goes live by itself once the payment is approved. We charge no fee on your bookings or sales.'] }
  ];

  var css = [
    '.wlc{--wlc-off:calc(16px + var(--wlc-lift,0px) + env(safe-area-inset-bottom,0px));font:16px/1.45 "Hanken Grotesk",system-ui,sans-serif;color:#14202f}',
    '.wlc button,.wlc a,.wlc input{font-family:inherit}',
    '.wlc-btn{position:fixed;right:16px;bottom:var(--wlc-off);z-index:9000;display:flex;align-items:center;justify-content:center;gap:9px;min-height:56px;border:0;border-radius:999px;padding:0 20px 0 17px;background:linear-gradient(160deg,#ecd6a4,#d3b176 45%,#b48d4f);color:#0a1628;font-weight:600;font-size:16px;line-height:1;box-shadow:0 0 0 2px rgba(255,255,255,.85),0 12px 28px rgba(10,22,40,.35);cursor:pointer}',
    '.wlc-btn svg{width:23px;height:23px;flex:none}',
    '.wlc-btn:hover{filter:brightness(1.05)}',
    '.wlc :focus-visible{outline:3px solid #c9a96e;outline-offset:2px}',
    // the invitation: one line, one way to dismiss it
    '.wlc-tip{position:fixed;right:16px;bottom:calc(var(--wlc-off) + 68px);z-index:9000;width:min(270px,calc(100vw - 32px));background:#fff;border-radius:14px 14px 4px 14px;box-shadow:0 10px 30px rgba(10,22,40,.26);display:flex;align-items:flex-start}',
    '.wlc-tip[hidden]{display:none}',
    '.wlc-tip button{border:0;background:none;cursor:pointer;color:inherit}',
    '.wlc-tip .go{flex:1;text-align:left;padding:13px 0 13px 15px;font-size:15px;line-height:1.35}',
    '.wlc-tip .no{flex:none;width:44px;height:44px;font-size:22px;line-height:1;color:#5f6b7c}',
    '.wlc-panel{position:fixed;right:16px;bottom:var(--wlc-off);z-index:9001;width:384px;height:min(600px,calc(100dvh - 32px - var(--wlc-lift,0px)));display:none;flex-direction:column;background:#efe9df;border-radius:18px;overflow:hidden;box-shadow:0 24px 64px -12px rgba(10,22,40,.5)}',
    '.wlc-open .wlc-panel{display:flex}.wlc-open .wlc-btn,.wlc-open .wlc-tip{display:none}',
    '.wlc-head{display:flex;align-items:center;gap:11px;padding:12px 6px 12px 14px;background:radial-gradient(80% 160% at 100% 0,rgba(201,169,110,.34),transparent 70%),#0a1628;color:#fff}',
    '.wlc-head img{width:38px;height:38px;flex:none}',
    '.wlc-head b{display:block;font-size:16px;line-height:1.25}.wlc-head small{display:block;color:#c3cad4;font-size:13.5px;line-height:1.3}',
    '.wlc-x{margin-left:auto;flex:none;width:44px;height:44px;background:none;border:0;color:#fff;font-size:28px;line-height:1;cursor:pointer}',
    '.wlc-log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px;display:flex;flex-direction:column;gap:8px}',
    '.wlc-m{max-width:86%;padding:10px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.wlc-u{align-self:flex-end;background:#d8f3cf;border-bottom-right-radius:4px}',
    '.wlc-b{align-self:flex-start;background:#fff;border-bottom-left-radius:4px}',
    '.wlc-note{align-self:center;color:#4d596b;font-size:14.5px;text-align:center;max-width:92%}',
    '.wlc-dots{display:flex;gap:5px;padding:15px 14px}',
    '.wlc-dots i{width:7px;height:7px;border-radius:50%;background:#5f6b7c;animation:wlc-dot 1.1s infinite}.wlc-dots i:nth-child(2){animation-delay:.15s}.wlc-dots i:nth-child(3){animation-delay:.3s}',
    '@keyframes wlc-dot{0%,60%,100%{opacity:.3}30%{opacity:1}}',
    '.wlc-qs{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}',
    '.wlc-qs button{min-height:44px;padding:8px 14px;border:1px solid #c9a96e;border-radius:14px;background:#fff;color:#0a1628;font-size:15px;font-weight:500;line-height:1.25;cursor:pointer;text-align:left}',
    '.wlc-qs button:hover{background:#0a1628;color:#fff}',
    '.wlc-form{display:flex;gap:8px;padding:10px 12px 8px;background:#fff}',
    '.wlc-in{flex:1;min-width:0;min-height:46px;border:1.5px solid #b9c3ce;border-radius:12px;padding:0 13px;font-size:16px;background:#fff;color:#14202f}',
    '.wlc-send{flex:none;width:48px;min-height:46px;border:0;border-radius:12px;background:#0a1628;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}',
    '.wlc-send svg{width:21px;height:21px}',
    '.wlc-send:disabled{opacity:.45;cursor:default}',
    // always there: start the page, or talk to a person
    '.wlc-acts{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:0 12px 12px;background:#fff}',
    '.wlc-acts>*{display:flex;align-items:center;justify-content:center;gap:7px;min-height:46px;border-radius:12px;font-size:15px;font-weight:600;line-height:1.2;text-align:center;text-decoration:none;cursor:pointer}',
    '.wlc-make{border:0;background:linear-gradient(160deg,#ecd6a4,#d3b176 45%,#b48d4f);color:#0a1628}.wlc-make:hover{filter:brightness(1.05)}',
    '.wlc-wa{border:1.5px solid #1f7a4d;color:#1f7a4d;background:#fff}.wlc-wa:hover{background:#e9f5ee}',
    '.wlc-wa svg{width:19px;height:19px;flex:none}',
    '.wlc-wa.hot{background:#1f7a4d;color:#fff}',
    '@media (max-width:899px){.mn-bar-on .wlc-btn{bottom:calc(8px + env(safe-area-inset-bottom,0px));right:14px;min-height:54px;width:54px;padding:0}.mn-bar-on .wlc-btn span{display:none}.mn-bar-on .wlc-tip{bottom:calc(84px + env(safe-area-inset-bottom,0px))}}',
    // while they fill the form the button shrinks out of the way of the fields
    '@media (max-width:899px){.mn-building .wlc-btn{width:54px;padding:0}.mn-building .wlc-btn span,.mn-building .wlc-tip{display:none}}',
    // phones: the whole screen, sized to what the keyboard leaves (--wlc-vh / --wlc-vt follow visualViewport)
    '@media (max-width:560px){.wlc-panel{left:0;right:0;top:var(--wlc-vt,0px);bottom:auto;width:auto;height:var(--wlc-vh,100dvh);border-radius:0;z-index:100001}.wlc-acts{padding-bottom:calc(12px + env(safe-area-inset-bottom,0px))}.wlc-open.wlc-kb .wlc-acts{display:none}.wlc-open.wlc-kb .wlc-form{padding-bottom:10px}}',
    // on a phone the button would sit on the form's own button while the ad-measurement question is up
    '@media (max-width:560px){.wlc-ask .wlc-btn{display:none}.wlc-btn{width:56px;padding:0}.wlc-btn span{display:none}}',
    '@media (prefers-reduced-motion:reduce){.wlc-dots i{animation:none;opacity:.6}}'
  ].join('');

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  var WA = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-wa"/></svg>';
  var root, log, input, send, label, title, sub, tip, tipText, tipNo, make, wa, waText, x, btn, panel;
  var waUrl = 'https://wa.me/353851647172';
  var busy = false;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function scroll() { log.scrollTop = log.scrollHeight; }
  function bubble(role, body) { log.appendChild(el('div', 'wlc-m ' + (role === 'bot' ? 'wlc-b' : 'wlc-u'), body)); scroll(); }
  function note(text) { log.appendChild(el('div', 'wlc-note', text)); scroll(); }
  function toPerson() { wa.classList.add('hot'); }   // the assistant hands over: the WhatsApp button stands out

  function texts() {
    label.textContent = t('¿Dudas?', 'Questions?');
    btn.setAttribute('aria-label', t('¿Dudas? Abrir el chat', 'Questions? Open the chat'));
    title.textContent = t('Asistente de WebListo', 'WebListo assistant');
    sub.textContent = t('Automático. Responde al momento', 'Automatic. Answers right away');
    input.placeholder = t('Escribe tu pregunta', 'Type your question');
    input.setAttribute('aria-label', input.placeholder);
    send.setAttribute('aria-label', t('Enviar', 'Send'));
    x.setAttribute('aria-label', t('Cerrar', 'Close'));
    tipNo.setAttribute('aria-label', t('Cerrar', 'Close'));
    tipText.textContent = t('¿Dudas sobre el precio o si sirve para tu negocio? Pregúntame.', 'Questions about the price or whether it fits your business? Ask me.');
    make.textContent = t('Crear mi página', 'Create my page');
    waText.textContent = t('Hablar con alguien', 'Talk to a person');
    panel.setAttribute('aria-label', title.textContent);
  }

  function greeting() {
    return t('Hola, soy el asistente automático de WebListo. ¿A qué te dedicas? Te digo cómo quedaría tu página, o resuelvo tus dudas.',
      'Hi, I am WebListo’s automatic assistant. What do you do? I can tell you how your page would look, or answer your questions.');
  }

  /* The questions not asked yet, under the last message. */
  function quick() {
    var old = log.querySelector('.wlc-qs'); if (old) old.remove();
    var asked = load().map(function (m) { return m.body; });
    var left = QUICK.filter(function (k) { return asked.indexOf(k.q[0]) === -1 && asked.indexOf(k.q[1]) === -1; });
    if (!left.length) return;
    var box = el('div', 'wlc-qs');
    left.forEach(function (k) {
      var b = el('button', '', t(k.q[0], k.q[1])); b.type = 'button';
      b.addEventListener('click', function () {
        if (busy) return;
        var list = load(), q = t(k.q[0], k.q[1]), a = t(k.a[0], k.a[1]);
        if (!list.length) list.push({ role: 'bot', body: greeting() });
        list.push({ role: 'user', body: q }, { role: 'bot', body: a });
        save(list);
        box.remove(); bubble('user', q); bubble('bot', a); quick();
      });
      box.appendChild(b);
    });
    log.appendChild(box); scroll();
  }

  function render() {
    log.textContent = '';
    var list = load();
    if (!list.length) bubble('bot', greeting());
    list.forEach(function (m) { bubble(m.role, m.body); });
    quick();
  }

  function dropLastUser() { var l = load(); if (l.length && l[l.length - 1].role === 'user') { l.pop(); save(l); } }

  function ask(text) {
    if (busy) return;
    var list = load();
    // The greeting on screen goes into the history, so the assistant knows it already introduced itself.
    if (!list.length) list.push({ role: 'bot', body: greeting() });
    list.push({ role: 'user', body: text });
    save(list);
    var qs = log.querySelector('.wlc-qs'); if (qs) qs.remove();
    bubble('user', text);
    busy = true; send.disabled = true;
    var wait = el('div', 'wlc-m wlc-b wlc-dots');
    wait.setAttribute('role', 'status'); wait.setAttribute('aria-label', t('Escribiendo', 'Typing'));
    for (var i = 0; i < 3; i++) wait.appendChild(el('i'));
    log.appendChild(wait); scroll();
    fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: SLUG, messages: load() })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function (res) {
        wait.remove();
        var j = res.j || {};
        if (typeof j.whatsapp === 'string' && /^https:\/\/wa\.me\/\d{8,15}$/.test(j.whatsapp)) { waUrl = j.whatsapp; wa.href = waUrl; }
        if (res.ok && typeof j.reply === 'string') {
          var l = load(); l.push({ role: 'bot', body: j.reply }); save(l);
          bubble('bot', j.reply);
          if (j.handoff) toPerson();
          return;
        }
        // The visitor's question stays in the log but leaves the history, so a retry doesn't send it twice.
        dropLastUser();
        if (res.status === 429) note(t('Muchas preguntas seguidas. Toca «Hablar con alguien» y te atiende una persona.', 'Many questions in a row. Tap “Talk to a person” and someone will help you.'));
        else note(t('El asistente está ocupado. Intenta en un minuto o toca «Hablar con alguien».', 'The assistant is busy. Try again in a minute or tap “Talk to a person”.'));
        toPerson();
      })
      .catch(function () {
        wait.remove(); dropLastUser();
        note(t('Sin conexión. Revisa tu internet e intenta de nuevo.', 'No connection. Check your internet and try again.'));
      })
      .then(function () { busy = false; send.disabled = false; input.focus(); });
  }

  function init() {
    var style = el('style'); style.textContent = css; document.head.appendChild(style);
    root = el('div', 'wlc');
    btn = el('button', 'wlc-btn'); btn.type = 'button';
    btn.innerHTML = ICON; label = el('span'); btn.appendChild(label);
    tip = el('div', 'wlc-tip'); tip.hidden = true;
    tipText = el('button', 'go'); tipText.type = 'button';
    tipNo = el('button', 'no', '×'); tipNo.type = 'button';
    tip.appendChild(tipText); tip.appendChild(tipNo);
    panel = el('div', 'wlc-panel'); panel.setAttribute('role', 'dialog');
    var head = el('div', 'wlc-head'), who = el('div'), mark = el('img');
    mark.src = '/favicon.svg'; mark.alt = ''; mark.width = 38; mark.height = 38;
    title = el('b'); sub = el('small'); who.appendChild(title); who.appendChild(sub);
    x = el('button', 'wlc-x', '×'); x.type = 'button';
    head.appendChild(mark); head.appendChild(who); head.appendChild(x);
    log = el('div', 'wlc-log'); log.setAttribute('aria-live', 'polite');
    var form = el('form', 'wlc-form');
    input = el('input', 'wlc-in'); input.type = 'text'; input.maxLength = 1000; input.autocomplete = 'off'; input.enterKeyHint = 'send';
    send = el('button', 'wlc-send'); send.type = 'submit'; send.innerHTML = SEND;
    form.appendChild(input); form.appendChild(send);
    var acts = el('div', 'wlc-acts');
    make = el('button', 'wlc-make'); make.type = 'button';
    wa = el('a', 'wlc-wa'); wa.href = waUrl; wa.target = '_blank'; wa.rel = 'noopener';
    wa.innerHTML = WA; waText = el('span'); wa.appendChild(waText);
    acts.appendChild(make); acts.appendChild(wa);
    [head, log, form, acts].forEach(function (n) { panel.appendChild(n); });
    [tip, btn, panel].forEach(function (n) { root.appendChild(n); });
    document.body.appendChild(root);
    texts(); render();

    var small = window.matchMedia('(max-width:560px)');
    function open() {
      tip.hidden = true; root.classList.add('wlc-open'); fit(); scroll();
      // On a phone focusing would raise the keyboard over the suggested questions.
      if (small.matches) x.focus(); else input.focus();
      track('mini_chat_open');
    }
    function quiet() { tip.hidden = true; try { sessionStorage.setItem(CLOSED, '1'); } catch (e) {} }   // no second invitation in this tab
    function close() { root.classList.remove('wlc-open'); quiet(); btn.focus(); }
    btn.addEventListener('click', open);
    tipText.addEventListener('click', open);
    tipNo.addEventListener('click', quiet);
    x.addEventListener('click', close);
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    make.addEventListener('click', function () { close(); if (window.WL_START) window.WL_START(); });
    wa.addEventListener('click', function () { track('mini_chat_whatsapp'); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v || busy) return;
      input.value = '';
      ask(v.slice(0, 1000));
    });

    // The keyboard: iOS keeps the page's height and slides it, so the chat follows the part still visible.
    function fit() {
      var vv = window.visualViewport; if (!vv) return;
      root.style.setProperty('--wlc-vh', vv.height + 'px');
      root.style.setProperty('--wlc-vt', vv.offsetTop + 'px');
      root.classList.toggle('wlc-kb', window.innerHeight - vv.height > 140 || vv.height < 420);
      if (root.classList.contains('wlc-open')) scroll();
    }
    if (window.visualViewport) { window.visualViewport.addEventListener('resize', fit); window.visualViewport.addEventListener('scroll', fit); }

    // The ad-measurement bar (js/meta-pixel.js, id wl-consent) sits at the bottom of the screen: keep the chat above it.
    function lift() {
      var bar = document.getElementById('wl-consent');
      root.classList.toggle('wlc-ask', !!bar);
      root.style.setProperty('--wlc-lift', bar ? (bar.offsetHeight + 12) + 'px' : '0px');
    }
    lift();
    new MutationObserver(lift).observe(document.body, { childList: true });
    window.addEventListener('resize', lift);

    // One invitation: after 12 s, never over the ad-measurement question, an open form or a chat already used.
    function invite() {
      var closed = false; try { closed = sessionStorage.getItem(CLOSED) === '1'; } catch (e) {}
      if (closed || load().length || root.classList.contains('wlc-open') || document.documentElement.classList.contains('mn-building')) return;
      // On a phone it would also cover the form's button at the top: wait until they have scrolled past it (.mn-bar-on).
      var onForm = small.matches && !document.documentElement.classList.contains('mn-bar-on');
      if (onForm || document.getElementById('wl-consent')) { setTimeout(invite, 4000); return; }
      tip.hidden = false;
      setTimeout(quiet, 12000);
    }
    setTimeout(invite, 12000);
    document.addEventListener('langchange', function () { texts(); setTimeout(lift, 0); if (!load().length) render(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
