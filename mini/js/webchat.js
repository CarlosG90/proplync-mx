/* WebListo · chat with the assistant on the landing
   -----------------------------------------------------------------------------
   WHY THIS EXISTS
   Visitors ask before they sign up. This is the same assistant that answers on
   WhatsApp (api/chat.js → api/_bot.js), in a bubble on the page. The
   conversation lives only in this tab (sessionStorage 'wl_chat'); the server
   stores nothing. A handoff, a busy assistant or an error always shows the
   WhatsApp button, so a visitor is never left without a way to reach a person.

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

  var css = [
    '.wlc-btn{position:fixed;right:16px;bottom:calc(16px + var(--wlc-lift,0px));z-index:9000;display:flex;align-items:center;gap:8px;border:0;border-radius:999px;padding:12px 16px;background:linear-gradient(135deg,#dcc28e,#b48d4f);color:#0a1628;font:600 15px/1 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(10,22,40,.3);cursor:pointer}',
    '.wlc-btn svg{width:20px;height:20px;flex:none}',
    '.wlc-btn span{text-align:left;line-height:1.25}',
    '.wlc-btn{max-width:min(300px,calc(100vw - 32px));border-radius:22px}',
    '.wlc-panel{position:fixed;right:16px;bottom:calc(16px + var(--wlc-lift,0px));z-index:9001;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100dvh - 32px - var(--wlc-lift,0px)));display:none;flex-direction:column;background:#f8f5f0;border:1px solid rgba(201,169,110,.45);border-radius:18px;overflow:hidden;box-shadow:0 24px 64px -16px rgba(10,22,40,.45);font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;color:#1a2438}',
    '.wlc-open .wlc-panel{display:flex}.wlc-open .wlc-btn{display:none}',
    '@media (max-width:480px){.wlc-panel{right:12px;left:12px;bottom:calc(12px + var(--wlc-lift,0px));width:auto;height:calc(100dvh - 24px - var(--wlc-lift,0px))}',
    // Opened by itself, it is a card at the bottom that leaves the headline visible; full height once the visitor engages.
    '.wlc-auto .wlc-panel{height:min(62dvh,calc(100dvh - 24px - var(--wlc-lift,0px)))}}',
    '.wlc-head{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#0a1628;color:#f0ede8}',
    '.wlc-head b{display:block;font-size:15px}.wlc-head small{color:#8d95a3;font-size:12px}',
    '.wlc-x{margin-left:auto;background:none;border:0;color:#f0ede8;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px}',
    '.wlc-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px}',
    '.wlc-m{max-width:85%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}',
    '.wlc-u{align-self:flex-end;background:#0a1628;color:#f0ede8;border-bottom-right-radius:4px}',
    '.wlc-b{align-self:flex-start;background:#fff;border:1px solid rgba(26,36,56,.08);border-bottom-left-radius:4px}',
    '.wlc-note{align-self:center;color:#5c6577;font-size:13px;text-align:center}',
    '.wlc-wa{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;padding:9px 14px;border-radius:999px;background:#25d366;color:#fff;font-weight:600;text-decoration:none}',
    '.wlc-form{display:flex;gap:8px;padding:10px;border-top:1px solid rgba(26,36,56,.08);background:#fff}',
    '.wlc-in{flex:1;min-width:0;border:1px solid #d8cfc1;border-radius:12px;padding:10px 12px;font:16px system-ui,-apple-system,Segoe UI,sans-serif;background:#fff;color:#1a2438}',
    '.wlc-send{border:0;border-radius:12px;padding:0 14px;background:#0a1628;color:#f0ede8;font-weight:600;cursor:pointer}',
    '.wlc-send:disabled{opacity:.5}'
  ].join('');

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var root, log, input, send, label, title, sub, waUrl = 'https://wa.me/353851647172';
  var busy = false;

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function scroll() { log.scrollTop = log.scrollHeight; }
  function bubble(role, body) { log.appendChild(el('div', 'wlc-m ' + (role === 'bot' ? 'wlc-b' : 'wlc-u'), body)); scroll(); }
  function waButton() {
    var a = el('a', 'wlc-wa', t('Escribir por WhatsApp', 'Write on WhatsApp'));
    a.href = waUrl; a.target = '_blank'; a.rel = 'noopener';
    a.addEventListener('click', function () { if (window.miniTrack) window.miniTrack('mini_chat_whatsapp'); });
    log.appendChild(a); scroll();
  }
  function note(text) { log.appendChild(el('div', 'wlc-note', text)); scroll(); }

  function texts() {
    label.textContent = t('Cuéntanos qué tipo de página te gustaría construir o pregúntanos tus dudas',
      'Tell us what kind of page you would like to build, or ask us your questions');
    title.textContent = t('Asistente de WebListo', 'WebListo assistant');
    sub.textContent = t('Pide hablar con una persona por WhatsApp si quieres', 'Ask to talk to a person on WhatsApp if you like');
    input.placeholder = t('Escribe tu pregunta…', 'Type your question…');
    send.textContent = t('Enviar', 'Send');
  }

  function greeting() {
    return t('Hola, soy el asistente automático de WebListo. Cuéntame qué tipo de página te gustaría construir, o pregúntame lo que quieras: precio, cómo funciona o qué incluye.',
      'Hi, I am WebListo’s automatic assistant. Tell me what kind of page you would like to build, or ask me anything: price, how it works or what it includes.');
  }

  function render() {
    log.textContent = '';
    var list = load();
    if (!list.length) bubble('bot', greeting());
    list.forEach(function (m) { bubble(m.role, m.body); });
  }

  function ask(text) {
    if (busy) return;
    var list = load();
    // The greeting on screen goes into the history, so the assistant knows it already introduced itself.
    if (!list.length) list.push({ role: 'bot', body: greeting() });
    list.push({ role: 'user', body: text });
    save(list);
    bubble('user', text);
    busy = true; send.disabled = true;
    var wait = el('div', 'wlc-note', t('Escribiendo…', 'Typing…'));
    log.appendChild(wait); scroll();
    fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: SLUG, messages: load() })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function (res) {
        wait.remove();
        var j = res.j || {};
        if (typeof j.whatsapp === 'string' && /^https:\/\/wa\.me\/\d{8,15}$/.test(j.whatsapp)) waUrl = j.whatsapp;
        if (res.ok && typeof j.reply === 'string') {
          var l = load(); l.push({ role: 'bot', body: j.reply }); save(l);
          bubble('bot', j.reply);
          if (j.handoff) waButton();
          return;
        }
        // The visitor's question stays in the log but leaves the history, so a retry doesn't send it twice.
        var l2 = load(); if (l2.length && l2[l2.length - 1].role === 'user') { l2.pop(); save(l2); }
        if (res.status === 429) note(t('Muchas preguntas seguidas. Escríbenos por WhatsApp y te atiende una persona.', 'Many questions in a row. Write to us on WhatsApp and a person will help you.'));
        else note(t('El asistente no está disponible ahora. Escríbenos por WhatsApp.', 'The assistant is not available right now. Write to us on WhatsApp.'));
        waButton();
      })
      .catch(function () {
        wait.remove();
        var l3 = load(); if (l3.length && l3[l3.length - 1].role === 'user') { l3.pop(); save(l3); }
        note(t('Sin conexión. Intenta de nuevo o escríbenos por WhatsApp.', 'No connection. Try again or write to us on WhatsApp.'));
        waButton();
      })
      .then(function () { busy = false; send.disabled = false; input.focus(); });
  }

  function init() {
    var style = el('style'); style.textContent = css; document.head.appendChild(style);
    root = el('div', 'wlc');
    var btn = el('button', 'wlc-btn'); btn.type = 'button';
    btn.innerHTML = ICON; label = el('span'); btn.appendChild(label);
    var panel = el('div', 'wlc-panel'); panel.setAttribute('role', 'dialog');
    var head = el('div', 'wlc-head'); var who = el('div');
    title = el('b'); sub = el('small'); who.appendChild(title); who.appendChild(sub);
    var x = el('button', 'wlc-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Cerrar');
    head.appendChild(who); head.appendChild(x);
    log = el('div', 'wlc-log'); log.setAttribute('aria-live', 'polite');
    var form = el('form', 'wlc-form');
    input = el('input', 'wlc-in'); input.type = 'text'; input.maxLength = 1000; input.autocomplete = 'off';
    send = el('button', 'wlc-send'); send.type = 'submit';
    form.appendChild(input); form.appendChild(send);
    panel.appendChild(head); panel.appendChild(log); panel.appendChild(form);
    root.appendChild(btn); root.appendChild(panel);
    document.body.appendChild(root);
    texts(); render();
    panel.setAttribute('aria-label', title.textContent);

    function engage() { root.classList.remove('wlc-auto'); }
    btn.addEventListener('click', function () {
      engage(); root.classList.add('wlc-open'); scroll(); input.focus();
      if (window.miniTrack) window.miniTrack('mini_chat_open');
    });
    x.addEventListener('click', function () {
      root.classList.remove('wlc-open', 'wlc-auto');
      try { sessionStorage.setItem(CLOSED, '1'); } catch (e) {}   // closed by the visitor: stays closed in this tab
    });
    input.addEventListener('focus', engage);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value.trim();
      if (!v) return;
      input.value = '';
      engage();
      ask(v.slice(0, 1000));
    });
    // The ad-measurement bar (js/meta-pixel.js, id wl-consent) sits at the bottom of the screen: keep the chat above it
    // while it is there, so the input is never hidden behind it.
    function lift() {
      var bar = document.getElementById('wl-consent');
      root.style.setProperty('--wlc-lift', bar ? (bar.offsetHeight + 12) + 'px' : '0px');
    }
    lift();
    new MutationObserver(lift).observe(document.body, { childList: true });
    window.addEventListener('resize', lift);
    document.addEventListener('langchange', function () { setTimeout(lift, 0); });
    // Opens by itself so the visitor notices it at once: after a beat, once per tab session, and never
    // grabbing the keyboard (input is not focused) or reopening after the visitor closed it.
    var closed = false; try { closed = sessionStorage.getItem(CLOSED) === '1'; } catch (e) {}
    if (!closed) setTimeout(function () {
      if (root.classList.contains('wlc-open')) return;
      root.classList.add('wlc-open', 'wlc-auto'); scroll();
    }, 1200);
    document.addEventListener('langchange', function () { texts(); if (!load().length) render(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
