/**
 * WebListo · the chat on a customer's page (p.html)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Visitors can ask without writing on WhatsApp. The buttons are the owner's own
 * questions and answers (instant, no model); free text goes to /api/chat; when
 * the assistant doesn't know, or the visitor wants a person, they leave their
 * details for the owner. It looks like a chat and always says it is automatic.
 *
 * WHY A SEPARATE FILE
 * p.html is already large, and pages without the chat never open it.
 * -----------------------------------------------------------------------------
 */
(function () {
  'use strict';
  var cfg = null, log = [], history = [], dlg = null, busy = false, form = false, sent = false;
  function en() { return document.documentElement.lang === 'en'; }
  function t(es, e) { return en() ? e : es; }
  function h(s) { return escapeHtml(s); }

  function css() {
    var s = document.createElement('style');
    s.textContent = '.pc{border:0;padding:0;margin:auto 0 0;width:100%;max-width:100%;height:86vh;max-height:86vh;border-radius:22px 22px 0 0;background:var(--paper);color:var(--ink);overflow:hidden}' +
      '.pc::backdrop{background:rgba(10,22,40,.6)}@media (min-width:760px){.pc{margin:auto;max-width:460px;height:640px;border-radius:22px}}' +
      '.pc-in{display:flex;flex-direction:column;height:100%}.pc-head{display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--ink);color:var(--on-ink);padding:14px 16px}' +
      '.pc-head b{display:block;font-family:var(--display);font-weight:400;font-size:1.1rem}.pc-head small{font-size:.76rem;opacity:.8}' +
      '.pc-x{width:44px;height:44px;border:0;border-radius:50%;background:rgba(240,237,232,.1);color:inherit;font-size:1.3rem;cursor:pointer;flex:none}' +
      '.pc-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px}' +
      '.pc-b{max-width:85%;padding:10px 13px;border-radius:14px;font-size:.92rem;line-height:1.45;white-space:pre-line;overflow-wrap:anywhere}' +
      '.pc-b.bot{align-self:flex-start;background:var(--white);border:1px solid var(--line);border-bottom-left-radius:4px}.pc-b.user{align-self:flex-end;background:var(--ink);color:var(--on-ink);border-bottom-right-radius:4px}' +
      '.pc-chips{display:flex;gap:8px;overflow-x:auto;padding:0 14px 8px;flex:none}.pc-chips button{flex:none;min-height:40px;padding:0 14px;border-radius:999px;border:1px solid var(--line);background:var(--white);color:var(--ink);font:600 .8rem var(--body);cursor:pointer}' +
      '.pc-foot{border-top:1px solid var(--line);background:var(--white);padding:10px 14px calc(10px + env(safe-area-inset-bottom))}' +
      '.pc-row{display:flex;gap:8px}.pc input,.pc textarea{width:100%;box-sizing:border-box;font:400 1rem var(--body);padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:var(--white);color:var(--ink)}' +
      '.pc-send{flex:none;min-height:46px;padding:0 18px;border:0;border-radius:999px;background:var(--mp-accent);color:var(--mp-accent-ink);font:600 .86rem var(--body);cursor:pointer}' +
      '.pc-link{border:0;background:none;padding:8px 0 0;font:600 .8rem var(--body);color:var(--on-sand);text-decoration:underline;cursor:pointer}' +
      '.pc-form{display:grid;gap:8px}.pc-note{font-size:.72rem;color:var(--on-sand-light);margin:0}.pc-note a{color:inherit}.pc-err{font-size:.84rem;color:#a23a24;margin:0}';
    document.head.appendChild(s);
  }

  function say(role, body) { log.push({ role: role, body: body }); }
  function greet() {
    say('bot', t('Hola, soy el asistente automático de ' + cfg.name + '. Toca una pregunta o escribe la tuya.',
      'Hi, I am the automatic assistant of ' + cfg.name + '. Tap a question or write your own.'));
  }

  function render() {
    var keep = {};
    ['pc-say', 'pc-name', 'pc-contact', 'pc-q'].forEach(function (id) { var el = document.getElementById(id); if (el) keep[id] = el.value; });
    var chips = cfg.questions.map(function (x, i) { return '<button type="button" data-pc-q="' + i + '">' + h(x.q) + '</button>'; }).join('');
    var foot = form
      ? '<form class="pc-form" id="pc-form"><input id="pc-name" maxlength="120" autocomplete="name" placeholder="' + h(t('Tu nombre', 'Your name')) + '" aria-label="' + h(t('Tu nombre', 'Your name')) + '">' +
          '<input id="pc-contact" maxlength="160" placeholder="' + h(t('Tu celular o correo', 'Your phone or email')) + '" aria-label="' + h(t('Tu celular o correo', 'Your phone or email')) + '">' +
          '<textarea id="pc-q" rows="2" maxlength="1000" placeholder="' + h(t('Tu pregunta', 'Your question')) + '" aria-label="' + h(t('Tu pregunta', 'Your question')) + '"></textarea>' +
          '<p class="pc-err" id="pc-err" aria-live="polite"></p><button class="pc-send" type="submit">' + h(t('Enviar mis datos', 'Send my details')) + '</button>' +
          '<p class="pc-note">' + h(t(cfg.name + ' recibe estos datos para contestarte; WebListo los guarda por su cuenta. ', cfg.name + ' receives these details to answer you; WebListo stores them on its behalf. ')) +
          '<a href="/privacidad#clientes" target="_blank" rel="noopener">' + h(t('Aviso de privacidad', 'Privacy notice')) + '</a></p>' +
          '<button class="pc-link" type="button" data-pc-back>' + h(t('Volver al chat', 'Back to chat')) + '</button></form>'
      : '<form class="pc-row" id="pc-ask"><input id="pc-say" maxlength="600" autocomplete="off" placeholder="' + h(t('Escribe tu pregunta', 'Write your question')) + '" aria-label="' + h(t('Escribe tu pregunta', 'Write your question')) + '">' +
          '<button class="pc-send" type="submit">' + h(t('Enviar', 'Send')) + '</button></form>' +
          (sent ? '' : '<button class="pc-link" type="button" data-pc-form>' + h(t('Dejar mis datos para que me contesten', 'Leave my details to get an answer')) + '</button>');
    dlg.innerHTML = '<div class="pc-in"><div class="pc-head"><div><b id="pc-title">' + h(cfg.name) + '</b><small>' + h(t('Asistente automático', 'Automatic assistant')) + '</small></div>' +
      '<button class="pc-x" type="button" data-pc-close aria-label="' + h(t('Cerrar', 'Close')) + '">×</button></div>' +
      '<div class="pc-log" id="pc-log" aria-live="polite">' + log.map(function (m) { return '<div class="pc-b ' + m.role + '">' + h(m.body) + '</div>'; }).join('') +
      (busy ? '<div class="pc-b bot">' + h(t('Escribiendo…', 'Typing…')) + '</div>' : '') + '</div>' +
      (chips && !form ? '<div class="pc-chips">' + chips + '</div>' : '') +
      '<div class="pc-foot">' + foot + '</div></div>';
    Object.keys(keep).forEach(function (id) { var el = document.getElementById(id); if (el) el.value = keep[id]; });
    var box = document.getElementById('pc-log'); box.scrollTop = box.scrollHeight;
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
    post({ slug: cfg.slug, messages: history.slice(-12) }).then(function (x) {
      if (!x.ok || !x.d.reply) { fail(); return; }
      busy = false;
      say('bot', x.d.reply); history.push({ role: 'bot', body: x.d.reply });
      if (x.d.handoff && !sent) openForm(text); else render();
    }).catch(fail);
  }

  function send() {
    var v = function (id) { return document.getElementById(id).value.trim(); };
    var inquiry = { name: v('pc-name'), contact: v('pc-contact'), question: v('pc-q') };
    var err = document.getElementById('pc-err');
    if (cfg.preview) { err.textContent = t('En la vista previa no se envía nada.', 'Nothing is sent in the preview.'); return; }
    if (!inquiry.name || !inquiry.contact || !inquiry.question) { err.textContent = t('Completa los tres campos.', 'Fill in all three fields.'); return; }
    var btn = dlg.querySelector('#pc-form .pc-send'); btn.disabled = true; err.textContent = '';
    post({ slug: cfg.slug, inquiry: inquiry }).then(function (x) {
      if (!x.ok) {
        btn.disabled = false;
        err.textContent = x.d.error === 'invalid_contact' ? t('Revisa tu celular (10 dígitos) o correo.', 'Check your phone (10 digits) or email.')
          : x.status === 429 ? t('Demasiados intentos. Espera un momento.', 'Too many attempts. Wait a moment.') : t('No se pudo enviar. Intenta de nuevo.', 'Could not send. Try again.');
        return;
      }
      sent = true; form = false;
      say('bot', t('Listo, ' + inquiry.name + '. ' + cfg.name + ' recibió tu pregunta y te contesta.', 'Done, ' + inquiry.name + '. ' + cfg.name + ' got your question and will reply.'));
      render();
      if (window.miniTrack) miniTrack('mini_chat_inquiry', { slug: cfg.slug });
    }).catch(function () { btn.disabled = false; err.textContent = t('Sin conexión. Intenta de nuevo.', 'No connection. Try again.'); });
  }

  function build() {
    css();
    dlg = document.createElement('dialog');
    dlg.className = 'pc'; dlg.setAttribute('aria-labelledby', 'pc-title');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', function (e) {
      if (e.target === dlg || e.target.closest('[data-pc-close]')) { dlg.close(); return; }
      var q = e.target.closest('[data-pc-q]');
      if (q) { var item = cfg.questions[+q.getAttribute('data-pc-q')]; say('user', item.q); say('bot', item.a); history.push({ role: 'user', body: item.q }, { role: 'bot', body: item.a }); render(); return; }
      if (e.target.closest('[data-pc-form]')) { openForm(); return; }
      if (e.target.closest('[data-pc-back]')) { form = false; render(); }
    });
    dlg.addEventListener('submit', function (e) {
      e.preventDefault();
      if (e.target.id === 'pc-form') { send(); return; }
      var input = document.getElementById('pc-say'), text = input.value.trim();
      if (!text) return;
      input.value = ''; ask(text);
    });
  }

  window.PageChat = {
    /* { slug, name, questions: [{q,a}], preview } */
    setup: function (c) { cfg = c; },
    /* question: what the visitor tapped on ("Me interesa este servicio: …"), or nothing. */
    open: function (question) {
      if (!cfg) return;
      if (!dlg) { build(); greet(); }
      if (!dlg.open) dlg.showModal();
      render();
      if (question) ask(question);
      if (window.miniTrack) miniTrack('mini_chat_open', { slug: cfg.slug });
    }
  };
})();
