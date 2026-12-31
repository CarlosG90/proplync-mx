/**
 * WebListo · the chat on a customer's page (p.html)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Visitors can ask without writing on WhatsApp. The buttons are the owner's own
 * questions and answers (instant, no model); free text goes to /api/chat; when
 * the assistant doesn't know, or the visitor wants a person, they leave their
 * details for the owner. It looks like a chat and always says it is automatic.
 *
 * WHY IT LOOKS LIKE js/webchat.js
 * Owner's choice (2026-12-25): the same pop-up as weblisto.app (bubble at the
 * bottom right, window over the page, whole screen on a phone). It never opens
 * by itself; one invitation per tab after a while.
 *
 * WHY A SEPARATE FILE
 * p.html is already large, and pages without the chat never open it.
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var cfg = null, log = [], history = [], root = null, panel = null, btn = null, tip = null, busy = false, form = false, sent = false;
  function en() { return document.documentElement.lang === 'en'; }
  function t(es, e) { return en() ? e : es; }
  function h(s) { return escapeHtml(s); }

  function css() {
    var st = document.createElement('style');
    st.textContent = [
      '.pc{--pc-off:calc(14px + var(--pc-lift,0px) + env(safe-area-inset-bottom,0px));font:16px/1.45 "Hanken Grotesk",system-ui,sans-serif;color:#14202f}',
      '.pc button,.pc a,.pc input,.pc textarea{font-family:inherit}',
      '.pc [hidden]{display:none !important}',
      '.pc-btn{position:fixed;right:16px;bottom:var(--pc-off);z-index:19;display:flex;align-items:center;justify-content:center;gap:9px;min-height:56px;border:0;border-radius:999px;padding:0 20px 0 17px;background:linear-gradient(160deg,#ecd6a4,#d3b176 45%,#b48d4f);color:#0a1628;font-weight:600;font-size:16px;line-height:1;box-shadow:0 0 0 2px rgba(255,255,255,.85),0 12px 28px rgba(10,22,40,.35);cursor:pointer}',
      '.pc-btn svg{width:23px;height:23px;flex:none}.pc :focus-visible{outline:3px solid #c9a96e;outline-offset:2px}',
      '.pc-tip{position:fixed;right:16px;bottom:calc(var(--pc-off) + 68px);z-index:19;width:min(270px,calc(100vw - 32px));background:#fff;border-radius:14px 14px 4px 14px;box-shadow:0 10px 30px rgba(10,22,40,.26);display:flex;align-items:flex-start}',
      '.pc-tip button{border:0;background:none;cursor:pointer;color:inherit}',
      '.pc-tip .go{flex:1;text-align:left;padding:13px 0 13px 15px;font-size:15px;line-height:1.35}.pc-tip .no{flex:none;width:44px;height:44px;font-size:22px;line-height:1;color:#5f6b7c}',
      '.pc-panel{position:fixed;right:16px;bottom:var(--pc-off);z-index:9001;width:384px;height:min(600px,calc(100dvh - 32px - var(--pc-lift,0px)));display:none;flex-direction:column;background:#efe9df;border-radius:18px;overflow:hidden;box-shadow:0 24px 64px -12px rgba(10,22,40,.5)}',
      '.pc-open .pc-panel{display:flex}.pc-open .pc-btn,.pc-open .pc-tip{display:none}',
      '.pc-head{display:flex;align-items:center;gap:11px;padding:12px 6px 12px 14px;background:radial-gradient(80% 160% at 100% 0,rgba(201,169,110,.34),transparent 70%),#0a1628;color:#fff}',
      '.pc-ava{width:38px;height:38px;flex:none;border-radius:50%;background:#c9a96e center/cover;color:#0a1628;display:flex;align-items:center;justify-content:center;font-weight:700}',
      '.pc-head b{display:block;font-size:16px;line-height:1.25}.pc-head small{display:block;color:#c3cad4;font-size:13.5px;line-height:1.3}',
      '.pc-x{margin-left:auto;flex:none;width:44px;height:44px;background:none;border:0;color:#fff;font-size:28px;line-height:1;cursor:pointer}',
      '.pc-log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px;display:flex;flex-direction:column;gap:8px}',
      '.pc-m{max-width:86%;padding:10px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.pc-m.user{align-self:flex-end;background:#d8f3cf;border-bottom-right-radius:4px}.pc-m.bot{align-self:flex-start;background:#fff;border-bottom-left-radius:4px}',
      '.pc-dots{display:flex;gap:5px;padding:15px 14px}.pc-dots i{width:7px;height:7px;border-radius:50%;background:#5f6b7c;animation:pc-dot 1.1s infinite}.pc-dots i:nth-child(2){animation-delay:.15s}.pc-dots i:nth-child(3){animation-delay:.3s}',
      '@keyframes pc-dot{0%,60%,100%{opacity:.3}30%{opacity:1}}',
      '.pc-qs{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}',
      '.pc-qs button{min-height:44px;padding:8px 14px;border:1px solid #c9a96e;border-radius:14px;background:#fff;color:#0a1628;font-size:15px;font-weight:500;line-height:1.25;cursor:pointer;text-align:left}',
      '.pc-ask{display:flex;gap:8px;padding:10px 12px 8px;background:#fff}',
      '.pc input,.pc textarea{width:100%;min-width:0;box-sizing:border-box;min-height:46px;border:1.5px solid #b9c3ce;border-radius:12px;padding:10px 13px;font-size:16px;background:#fff;color:#14202f}',
      '.pc-send{flex:none;width:48px;min-height:46px;border:0;border-radius:12px;background:#0a1628;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}.pc-send svg{width:21px;height:21px}',
      '.pc-acts{display:flex;gap:8px;padding:0 12px 12px;background:#fff}',
      '.pc-acts>*{flex:1;display:flex;align-items:center;justify-content:center;min-height:46px;border-radius:12px;font-size:15px;font-weight:600;line-height:1.2;text-align:center;text-decoration:none;cursor:pointer;border:1.5px solid #b9c3ce;background:#fff;color:#0a1628}',
      '.pc-acts>.pc-wa{border-color:#1f7a4d;color:#1f7a4d}',
      '.pc-acts>.pc-cart{background:#c9a96e;border-color:#c9a96e}.pc-log .mp-mini{align-self:flex-start}',
      '.pc-form{display:grid;gap:8px;padding:12px 12px calc(12px + env(safe-area-inset-bottom,0px));background:#fff;overflow-y:auto}',
      '.pc-form .pc-send{width:auto;font-weight:600;font-size:15px}.pc-back{border:0;background:none;min-height:36px;font-size:14px;text-decoration:underline;color:#4d596b;cursor:pointer}',
      '.pc-note{font-size:12.5px;color:#4d596b;margin:0}.pc-note a{color:inherit}.pc-err{font-size:14px;color:#a23a24;margin:0}',
      '.pc-err:empty{display:none}',
      '@media (max-width:560px){.pc-panel{left:0;right:0;top:var(--pc-vt,0px);bottom:auto;width:auto;height:var(--pc-vh,100dvh);border-radius:0;z-index:100001}.pc-acts{padding-bottom:calc(12px + env(safe-area-inset-bottom,0px))}.pc-btn{width:56px;padding:0}.pc-btn span{display:none}}',
      '@media (prefers-reduced-motion:reduce){.pc-dots i{animation:none;opacity:.6}}'
    ].join('');
    document.head.appendChild(st);
  }

  function say(role, body) { log.push({ role: role, body: body }); }
  function greet() {
    say('bot', t('Hola, soy el asistente automático de ' + cfg.name + '. Toca una pregunta o escribe la tuya.',
      'Hi, I am the automatic assistant of ' + cfg.name + '. Tap a question or write your own.'));
  }

  var SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

  function render() {
    var keep = {};
    ['pc-say', 'pc-name', 'pc-contact', 'pc-q'].forEach(function (id) { var el = document.getElementById(id); if (el) keep[id] = el.value; });
    var asked = log.map(function (m) { return m.body; });
    var chips = busy ? '' : cfg.questions.map(function (x, i) { return asked.indexOf(x.q) === -1 ? '<button type="button" data-pc-q="' + i + '">' + h(x.q) + '</button>' : ''; }).join('');
    var initial = h((cfg.name || '?').trim().charAt(0).toUpperCase()), logo = cssUrl(cfg.logo);
    var field = function (id, max, es, e) { return '<input id="' + id + '" maxlength="' + max + '" placeholder="' + h(t(es, e)) + '" aria-label="' + h(t(es, e)) + '">'; };
    var foot = form
      ? '<form class="pc-form" id="pc-form">' + field('pc-name', 120, 'Tu nombre', 'Your name') + field('pc-contact', 160, 'Tu celular o correo', 'Your phone or email') +
          '<textarea id="pc-q" rows="2" maxlength="1000" placeholder="' + h(t('Tu pregunta', 'Your question')) + '" aria-label="' + h(t('Tu pregunta', 'Your question')) + '"></textarea>' +
          '<p class="pc-err" id="pc-err" aria-live="polite"></p><button class="pc-send" type="submit">' + h(t('Enviar mis datos', 'Send my details')) + '</button>' +
          '<p class="pc-note">' + h(t(cfg.name + ' recibe estos datos para contestarte; WebListo los guarda por su cuenta. ', cfg.name + ' receives these details to answer you; WebListo stores them on its behalf. ')) +
          '<a href="/privacidad#clientes" target="_blank" rel="noopener">' + h(t('Aviso de privacidad', 'Privacy notice')) + '</a></p>' +
          '<button class="pc-back" type="button" data-pc-back>' + h(t('Volver al chat', 'Back to chat')) + '</button></form>'
      : '<form class="pc-ask" id="pc-ask"><input id="pc-say" maxlength="600" autocomplete="off" enterkeyhint="send" placeholder="' + h(t('Escribe tu pregunta', 'Type your question')) + '" aria-label="' + h(t('Escribe tu pregunta', 'Type your question')) + '">' +
          '<button class="pc-send" type="submit" aria-label="' + h(t('Enviar', 'Send')) + '">' + SEND + '</button></form>' +
          '<div class="pc-acts">' + (window.MiniCart && MiniCart.count() ? '<button type="button" class="pc-cart" data-cart-open>' + h(t('Ver pedido', 'View order')) + ' · ' + MiniCart.count() + '</button>' : '') + (sent ? '' : '<button type="button" data-pc-form>' + h(t('Dejar mis datos', 'Leave my details')) + '</button>') +
          (cfg.whatsapp ? '<a class="pc-wa" href="' + cfg.whatsapp + '" target="_blank" rel="noopener">WhatsApp</a>' : '') + '</div>';
    panel.setAttribute('aria-label', cfg.name);
    panel.innerHTML = '<div class="pc-head"><span class="pc-ava"' + (logo ? ' style="background-image:url(\'' + logo + '\')">' : '>' + initial) + '</span>' +
      '<div><b>' + h(cfg.name) + '</b><small>' + h(t('Asistente automático. Responde al momento', 'Automatic assistant. Answers right away')) + '</small></div>' +
      '<button class="pc-x" type="button" data-pc-close aria-label="' + h(t('Cerrar', 'Close')) + '">×</button></div>' +
      (form ? '' : '<div class="pc-log" id="pc-log" aria-live="polite">' + log.map(function (m) { return '<div class="pc-m ' + m.role + '">' + h(m.body) + '</div>' + (m.products && window.MiniStore ? m.products.map(MiniStore.mini).join('') : ''); }).join('') +
        (busy ? '<div class="pc-m bot pc-dots" role="status" aria-label="' + h(t('Escribiendo', 'Typing')) + '"><i></i><i></i><i></i></div>' : '') +
        (chips ? '<div class="pc-qs">' + chips + '</div>' : '') + '</div>') +
      foot;
    Object.keys(keep).forEach(function (id) { var el = document.getElementById(id); if (el) el.value = keep[id]; });
    var box = document.getElementById('pc-log'); if (box) box.scrollTop = box.scrollHeight;
  }

  function openForm(question) {
    form = true; render();
    var q = document.getElementById('pc-q');
    var last = history.filter(function (m) { return m.role === 'user'; }).pop();
    if (!q.value) q.value = question || (last ? last.body : '');
    document.getElementById('pc-name').focus();
  }

  function post(body) {
    return fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); });
  }

  function ask(text) {
    if (busy) return;
    say('user', text); history.push({ role: 'user', body: text });
    if (cfg.preview) { say('bot', t('En la vista previa solo contestan los botones. Publicada tu página, también responderé lo que escriban.', 'In the preview only the buttons answer. Once published I will also reply to typed questions.')); render(); return; }
    busy = true; render();
    var fail = function () {
      busy = false; history.pop();
      say('bot', t('Ahora no pude contestar. Deja tus datos y te responden.', 'I could not answer right now. Leave your details and you will get a reply.'));
      openForm(text);
    };
    // On a shop (WebListo Pro) the assistant also knows the cart and this browser's last order.
    var cart = window.MiniCart && MiniCart.lines(), order = cart && MiniCart.lastOrder();
    post({ slug: cfg.slug, messages: history.slice(-12), cart: cart || undefined, order: order || undefined }).then(function (x) {
      if (!x.ok || !x.d.reply) { fail(); return; }
      busy = false;
      say('bot', x.d.reply); history.push({ role: 'bot', body: x.d.reply });
      if (x.d.products && x.d.products.length) log[log.length - 1].products = x.d.products;
      // The page adds and says so itself: what the visitor reads is what is really in the cart.
      if (cart && x.d.add && x.d.add.length) say('bot', MiniCart.add(x.d.add).length ? t('Agregado a tu pedido. Toca «Ver pedido» para revisarlo y confirmar.', 'Added to your order. Tap “View order” to check it and confirm.') : t('Ya no hay más de ese producto.', 'There is no more of that product.'));
      if (x.d.handoff && !sent) openForm(text); else render();
    }).catch(fail);
  }

  function send() {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var inquiry = { name: v('pc-name'), contact: v('pc-contact'), question: v('pc-q') };
    var err = document.getElementById('pc-err');
    if (cfg.preview) { err.textContent = t('En la vista previa no se envía nada.', 'Nothing is sent in the preview.'); return; }
    if (!inquiry.name || !inquiry.contact || !inquiry.question) { err.textContent = t('Completa los tres campos.', 'Fill in all three fields.'); return; }
    var go = panel.querySelector('#pc-form .pc-send'); go.disabled = true; err.textContent = '';
    post({ slug: cfg.slug, inquiry: inquiry }).then(function (x) {
      if (!x.ok) {
        go.disabled = false;
        err.textContent = x.d.error === 'invalid_contact' ? t('Revisa tu celular (10 dígitos) o correo.', 'Check your phone (10 digits) or email.')
          : x.status === 429 ? t('Demasiados intentos. Espera un momento.', 'Too many attempts. Wait a moment.') : t('No se pudo enviar. Intenta de nuevo.', 'Could not send. Try again.');
        return;
      }
      sent = true; form = false;
      say('bot', t('Listo, ' + inquiry.name + '. ' + cfg.name + ' recibió tu pregunta y te contesta.', 'Done, ' + inquiry.name + '. ' + cfg.name + ' got your question and will reply.'));
      render();
      if (window.miniTrack) miniTrack('mini_chat_inquiry', { slug: cfg.slug });
    }).catch(function () { go.disabled = false; err.textContent = t('Sin conexión. Intenta de nuevo.', 'No connection. Try again.'); });
  }

  var SEEN = 'pc_seen';
  function quiet() { tip.hidden = true; try { sessionStorage.setItem(SEEN, '1'); } catch (e) {} }
  function show() {
    if (!log.length) greet();
    quiet(); root.classList.add('pc-open'); fit(); render();
    // On a phone, focusing the field would raise the keyboard over the questions.
    var el = window.matchMedia('(max-width:560px)').matches ? panel.querySelector('[data-pc-close]') : document.getElementById('pc-say');
    if (el) el.focus();
  }
  function close() { root.classList.remove('pc-open'); btn.focus(); }
  // iOS keeps the page's height when the keyboard opens: the chat follows the part still visible.
  function fit() {
    var vv = window.visualViewport; if (!vv || !root) return;
    root.style.setProperty('--pc-vh', vv.height + 'px');
    root.style.setProperty('--pc-vt', vv.offsetTop + 'px');
  }
  // Sit above the preview's "Publicar" bar.
  function lift() {
    var bar = document.querySelector('.mp-publish');
    root.style.setProperty('--pc-lift', bar ? bar.offsetHeight + 'px' : '0px');
  }

  function build() {
    css();
    root = document.createElement('div'); root.className = 'pc';
    root.innerHTML = '<div class="pc-tip" hidden><button type="button" class="go"></button><button type="button" class="no">×</button></div>' +
      '<button type="button" class="pc-btn">' + ICON + '<span></span></button><div class="pc-panel" role="dialog"></div>';
    document.body.appendChild(root);
    tip = root.querySelector('.pc-tip'); btn = root.querySelector('.pc-btn'); panel = root.querySelector('.pc-panel');
    btn.addEventListener('click', function () { window.PageChat.open(); });
    tip.querySelector('.go').addEventListener('click', function () { window.PageChat.open(); });
    tip.querySelector('.no').addEventListener('click', quiet);
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    panel.addEventListener('click', function (e) {
      if (e.target.closest('[data-pc-close]')) { close(); return; }
      var q = e.target.closest('[data-pc-q]');
      if (q) { if (busy) return; var item = cfg.questions[+q.getAttribute('data-pc-q')]; say('user', item.q); say('bot', item.a); history.push({ role: 'user', body: item.q }, { role: 'bot', body: item.a }); render(); return; }
      if (e.target.closest('[data-pc-form]')) { openForm(); return; }
      if (e.target.closest('[data-pc-back]')) { form = false; render(); }
    });
    panel.addEventListener('submit', function (e) {
      e.preventDefault();
      if (e.target.id === 'pc-form') { send(); return; }
      var input = document.getElementById('pc-say'), text = input.value.trim();
      if (!text || busy) return;
      input.value = ''; ask(text);
    });
    if (window.visualViewport) { window.visualViewport.addEventListener('resize', fit); window.visualViewport.addEventListener('scroll', fit); }
    window.addEventListener('resize', lift);
    // One invitation per tab, after the visitor has had time to read.
    setTimeout(function () {
      var seen = false; try { seen = sessionStorage.getItem(SEEN) === '1'; } catch (e) {}
      if (seen || root.classList.contains('pc-open')) return;
      tip.hidden = false;
      setTimeout(quiet, 12000);
    }, 12000);
  }

  window.PageChat = {
    /* js/cart.js: how many are in the order now, for the button in the open chat. */
    cart: function (n) {
      var b = panel && panel.querySelector('[data-cart-open]');
      if (b && n) b.textContent = t('Ver pedido', 'View order') + ' · ' + n;
      else if (root && root.classList.contains('pc-open') && !busy && !form && !!b !== n > 0) render();
    },
    /* { slug, name, logo, whatsapp (escaped wa.me link or ''), questions: [{q,a}], preview }. Safe to call on every render. */
    setup: function (c) {
      cfg = c;
      if (!root) build();
      btn.querySelector('span').textContent = t('¿Dudas?', 'Questions?');
      btn.setAttribute('aria-label', t('¿Dudas? Abrir el chat', 'Questions? Open the chat'));
      tip.querySelector('.go').textContent = t('¿Tienes una duda? Pregúntame, contesto al momento.', 'Have a question? Ask me, I answer right away.');
      tip.querySelector('.no').setAttribute('aria-label', t('Cerrar', 'Close'));
      lift();
      if (root.classList.contains('pc-open')) render();
    },
    /* question: what the visitor tapped on ("Me interesa: …"), or nothing. */
    open: function (question) {
      if (!cfg) return;
      show();
      if (question) { form = false; ask(question); }
      if (window.miniTrack) miniTrack('mini_chat_open', { slug: cfg.slug });
    }
  };
})();
