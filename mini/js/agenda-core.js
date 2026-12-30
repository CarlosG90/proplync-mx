/* WebListo · the owner's agenda, shared by the panel and the calendar page
   ─────────────────────────────────────────────────────────────────
   WHY THIS EXISTS
   The panel's Agenda tab and /agenda show the same appointments with the same
   actions and the same WhatsApp messages. One copy keeps them saying the same
   thing. The date and layout functions are pure so tests can import them.

   TIME ZONES
   A day is 'YYYY-MM-DD' in the owner's zone (agencies.agenda.tz), never the
   phone's: an owner travelling must still see Tuesday's appointments on Tuesday.
   Date arithmetic is done on those strings at noon UTC, so no offset or clock
   change can move a day.

   USE
     var a = WL_AGENDA.ui({ tz: fn, services: fn, business: fn, t: fn(es, en), isEn: fn });
     a.item(row, title) → <li> with its actions (buttons carry data-ag / data-st)
*/
(function (root) {
  'use strict';
  var DAY = 86400000;

  /* ---------- days ---------- */
  function noon(date) { return Date.parse(date + 'T12:00:00Z'); }
  function addDays(date, n) { return new Date(noon(date) + n * DAY).toISOString().slice(0, 10); }
  function weekday(date) { return new Date(noon(date)).getUTCDay(); }
  function monday(date) { return addDays(date, -((weekday(date) + 6) % 7)); }
  function addMonths(date, n) {
    return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1 + n, 1, 12)).toISOString().slice(0, 10);
  }
  /** The days a view shows: month = whole weeks covering the month, week = Monday to Sunday, day = one. */
  function viewDays(view, date) {
    if (view === 'day') return [date];
    var first = view === 'week' ? monday(date) : monday(date.slice(0, 8) + '01');
    var last = view === 'week' ? addDays(first, 6) : addDays(monday(addDays(addMonths(date, 1), -1)), 6);
    var out = [];
    for (var d = first; d <= last; d = addDays(d, 1)) out.push(d);
    return out;
  }
  function step(view, date, n) { return view === 'month' ? addMonths(date, n) : addDays(date, n * (view === 'week' ? 7 : 1)); }

  /* ---------- instants in the owner's zone ---------- */
  function dateOf(at, tz) { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at)); }
  function timeOf(at, tz) { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)); }
  function minutesOf(hhmm) { var p = String(hhmm).split(':'); return p[0] * 60 + Number(p[1]); }
  function clock(min) { return (min < 600 ? '0' : '') + Math.floor(min / 60) + ':' + (min % 60 < 10 ? '0' : '') + (min % 60); }

  /* ---------- the hour grid ---------- */
  function wholeDay(x) { return x.minutes >= 1440; }
  /** Appointments of one day → [{ row, from, to, col, cols }] in minutes. Overlapping ones share the width. */
  function layout(rows, tz) {
    var items = rows.map(function (row) {
      var from = minutesOf(timeOf(row.starts_at, tz));
      return { row: row, from: from, to: Math.min(1440, from + row.minutes) };
    }).sort(function (a, b) { return a.from - b.from || b.to - a.to; });
    var group = [], ends = [], groupEnd = -1;
    function close() { group.forEach(function (i) { i.cols = ends.length; }); group = []; ends = []; }
    items.forEach(function (i) {
      if (i.from >= groupEnd) close();
      var col = 0;
      while (ends[col] !== undefined && ends[col] > i.from) col++;
      ends[col] = i.to; i.col = col; group.push(i);
      groupEnd = Math.max(groupEnd, i.to);
    });
    close();
    return items;
  }
  /** The working shifts of a date, in minutes; [] on a day off. */
  function shifts(config, date) {
    var c = config || {}, d = weekday(date);
    if (!c.days || c.days.indexOf(d) === -1) return [];
    return ((c.hours && c.hours[d]) || [[c.start, c.end]]).map(function (s) { return [minutesOf(s[0]), minutesOf(s[1])]; });
  }
  /** First and last hour of the grid: the working hours, widened to fit anything outside them. */
  function hourRange(config, days, items) {
    var lo = Infinity, hi = -Infinity;
    days.forEach(function (d) { shifts(config, d).forEach(function (s) { lo = Math.min(lo, s[0]); hi = Math.max(hi, s[1]); }); });
    items.forEach(function (i) { lo = Math.min(lo, i.from); hi = Math.max(hi, i.to); });
    if (!isFinite(lo)) { lo = 540; hi = 1080; }
    return [Math.floor(lo / 60), Math.min(24, Math.ceil(hi / 60))];
  }
  function initials(name) {
    return String(name || '').trim().split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('');
  }

  /* ---------- the owner's actions ---------- */
  var ST = { requested: ['Por confirmar', 'To confirm'], confirmed: ['Confirmada', 'Confirmed'], declined: ['Rechazada', 'Declined'], cancelled: ['Cancelada', 'Cancelled'] };
  function live(x) { return x.status === 'requested' || x.status === 'confirmed'; }
  function phoneOf(x) { var p = String(x.client_phone || '').replace(/\D/g, ''); return p.length === 10 ? '52' + p : p; }

  function ui(ctx) {
    var t = ctx.t;
    function esc(s) { return root.escapeHtml(s); }
    function pair(p) { return ctx.isEn() ? p[1] : p[0]; }
    function when(iso) {
      try { return new Date(iso).toLocaleString(ctx.isEn() ? 'en-US' : 'es-MX', { timeZone: ctx.tz(), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; }
    }
    function service(id) { var v = id && ctx.services().filter(function (x) { return x.id === id; })[0]; return v ? (v.title_es || '') : ''; }
    function span(x) {
      if (wholeDay(x)) return t('Todo el día', 'All day');
      return timeOf(x.starts_at, ctx.tz()) + (x.source === 'block' ? '–' + timeOf(Date.parse(x.starts_at) + x.minutes * 60000, ctx.tz()) : '');
    }
    /* The message the owner sends: written here, sent by them. */
    function text(x, kind) {
      var date = when(x.starts_at), svc = service(x.service_id), hi = 'Hola ' + x.client_name + ', soy ' + ctx.business() + '. ';
      if (kind === 'confirmed') return hi + 'Tu cita' + (svc ? ' (' + svc + ')' : '') + ' quedó confirmada para el ' + date + '. ¡Te esperamos!';
      if (kind === 'declined') return hi + 'Ese horario (' + date + ') no me es posible. ¿Te acomoda otro día u hora?';
      if (kind === 'remind') return hi + 'Te recuerdo tu cita' + (svc ? ' (' + svc + ')' : '') + ' del ' + date + '. ¿Me confirmas que vienes?';
      if (kind === 'move') return hi + 'Necesito mover tu cita del ' + date + '. ¿Qué otro día u hora te acomoda?';
      return hi + 'Tuve que cancelar tu cita del ' + date + '. ¿Agendamos otro día?';
    }
    function waUrl(x, kind) { return 'https://wa.me/' + phoneOf(x) + '?text=' + encodeURIComponent(text(x, kind)); }
    function btn(x, st, cls, es, en) { return '<button class="pn-btn ' + cls + ' pn-edit" type="button" data-ag="' + esc(x.id) + '" data-st="' + st + '">' + esc(t(es, en)) + '</button>'; }
    function link(href, label) { return '<a class="pn-btn pn-line pn-edit" href="' + esc(href) + '"' + (href.indexOf('tel:') ? ' target="_blank" rel="noopener"' : '') + '>' + esc(label) + '</a>'; }
    function item(x, title) {
      var phone = phoneOf(x), block = x.source === 'block', upcoming = Date.parse(x.starts_at) + x.minutes * 60000 > Date.now();
      var acts = block ? (upcoming ? btn(x, 'cancelled', 'pn-line', 'Quitar bloqueo', 'Unblock') : '') :
        (x.status === 'requested' && upcoming ? btn(x, 'confirmed', 'pn-gold', 'Confirmar', 'Confirm') + btn(x, 'declined', 'pn-line', 'Rechazar', 'Decline') : '') +
        (x.status === 'confirmed' && upcoming && phone ? link(waUrl(x, 'remind'), t('Recordar', 'Remind')) + link(waUrl(x, 'move'), t('Reagendar', 'Reschedule')) : '') +
        (phone ? link('https://wa.me/' + phone, 'WhatsApp') + link('tel:+' + phone, t('Llamar', 'Call')) : '') +
        (x.status === 'confirmed' && upcoming ? btn(x, 'cancelled', 'pn-line', 'Cancelar', 'Cancel') : '');
      return '<li class="pn-item" style="align-items:flex-start"><div class="pn-item-main">' +
        '<div class="pn-item-title">' + esc(title + ' · ' + x.client_name) + '</div>' +
        '<div class="pn-item-meta">' + (block ? '' : '<span class="pn-pill' + (x.status === 'requested' ? ' warn' : '') + '">' + esc(pair(ST[x.status] || ST.requested)) + '</span>') +
          (service(x.service_id) ? '<span>' + esc(service(x.service_id)) + '</span>' : '') + (x.client_phone ? '<span>' + esc(x.client_phone) + '</span>' : '') + '</div>' +
        (x.note ? '<div class="pn-item-meta"><span>' + esc(x.note) + '</span></div>' : '') +
        (acts ? '<div class="ag-acts">' + acts + '</div>' : '') + '</div></li>';
    }
    return { when: when, span: span, service: service, waUrl: waUrl, item: item, state: function (x) { return pair(ST[x.status] || ST.requested); } };
  }

  root.WL_AGENDA = {
    addDays: addDays, weekday: weekday, monday: monday, addMonths: addMonths, viewDays: viewDays, step: step,
    dateOf: dateOf, timeOf: timeOf, minutesOf: minutesOf, clock: clock, wholeDay: wholeDay, layout: layout, shifts: shifts,
    hourRange: hourRange, initials: initials, live: live, phoneOf: phoneOf, ui: ui
  };
})(typeof window !== 'undefined' ? window : globalThis);
