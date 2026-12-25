/* WebListo · booking hours per day (sign-up and panel)
   ─────────────────────────────────────────────────────────────────
   WHY THIS EXISTS
   Saturday is rarely Monday, and many businesses close for lunch. "Same hours
   every day" stays the default (the page's own From/Until fields); unticked,
   each chosen day gets its hours and an optional second shift. The stored shape
   is agencies.agenda.hours = { "6": [["10:00","14:00"]] } (api/_agenda.js);
   null means "the same every day".

   USE
     var h = WL_HOURS.mount(box, { days: fn → [0..6], startEl, endEl });
     h.set(agenda.hours); h.refresh();   // refresh after the days change
     h.value();                          // null or the object to save
     h.problem(slotMinutes);             // '' or what to fix, in the page's language
*/
(function () {
  'use strict';
  var ORDER = [1, 2, 3, 4, 5, 6, 0];
  var NAMES = { es: ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
  function en() { return document.documentElement.lang === 'en'; }
  function t(es, e) { return en() ? e : es; }
  function name(d) { return NAMES[en() ? 'en' : 'es'][d]; }
  function mins(v) { var p = String(v || '').split(':'); return p.length === 2 ? p[0] * 60 + Number(p[1]) : NaN; }
  function copy(shifts) { return shifts.map(function (s) { return [s[0], s[1]]; }); }

  function css() {
    if (document.getElementById('wl-hours-css')) return;
    var st = document.createElement('style'); st.id = 'wl-hours-css';
    st.textContent = '.wlh{display:grid;gap:10px}.wlh-same{display:flex !important;align-items:center;gap:10px;min-height:44px;font-weight:600;font-size:.9rem;cursor:pointer}' +
      '.wlh-same input{width:20px;height:20px;flex:none;margin:0}.wlh-day{border:1px solid rgba(10,22,40,.14);border-radius:12px;padding:10px;display:grid;gap:8px}' +
      '.wlh-day b{font-size:.92rem}.wlh-shift{display:flex;align-items:center;gap:8px}.wlh-shift input{flex:1;min-width:0;min-height:44px;box-sizing:border-box;border:1px solid rgba(10,22,40,.2);border-radius:10px;padding:0 10px;font:400 1rem inherit;background:#fff;color:#0a1628}' +
      '.wlh button{min-height:40px;border:0;background:none;padding:0 4px;font:600 .82rem inherit;text-decoration:underline;cursor:pointer;color:inherit;text-align:left}';
    document.head.appendChild(st);
  }

  function mount(box, opts) {
    css();
    var same = true, rows = {};
    function base() { return [[opts.startEl.value || '09:00', opts.endEl.value || '18:00']]; }
    function chosen() { var days = opts.days(); return ORDER.filter(function (d) { return days.indexOf(d) !== -1; }); }
    function shifts(d) { if (!rows[d]) rows[d] = base(); return rows[d]; }
    function input(d, i, k) {
      return '<input type="time" step="900" data-h="' + d + ':' + i + ':' + k + '" value="' + shifts(d)[i][k] + '" aria-label="' +
        name(d) + ' · ' + (k ? t('hasta', 'until') : t('desde', 'from')) + (i ? ' · ' + t('segundo turno', 'second shift') : '') + '">';
    }
    function refresh() {
      [opts.startEl, opts.endEl].forEach(function (el) { el.closest('label').hidden = !same; });
      var html = '<label class="wlh-same"><input type="checkbox" data-h-same' + (same ? ' checked' : '') + '><span>' + t('Mismo horario todos los días', 'Same hours every day') + '</span></label>';
      if (!same) {
        html += chosen().map(function (d, n) {
          return '<div class="wlh-day"><b>' + name(d) + '</b>' + shifts(d).map(function (s, i) {
            return '<div class="wlh-shift">' + input(d, i, 0) + '<span aria-hidden="true">–</span>' + input(d, i, 1) + '</div>';
          }).join('') +
            '<div class="wlh-shift">' + (shifts(d).length < 2 ? '<button type="button" data-h-add="' + d + '">' + t('+ Segundo turno', '+ Second shift') + '</button>'
              : '<button type="button" data-h-del="' + d + '">' + t('Quitar segundo turno', 'Remove second shift') + '</button>') +
            (n === 0 && chosen().length > 1 ? '<button type="button" data-h-copy="' + d + '">' + t('Copiar a los demás días', 'Copy to the other days') + '</button>' : '') + '</div></div>';
        }).join('');
      }
      box.className = 'wlh'; box.innerHTML = html;
    }
    box.addEventListener('change', function (e) {
      if (e.target.hasAttribute('data-h-same')) { same = e.target.checked; refresh(); return; }
      var key = e.target.getAttribute('data-h'); if (!key) return;
      var p = key.split(':'); shifts(+p[0])[+p[1]][+p[2]] = e.target.value;
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-h-add')) {
        var s = shifts(+b.getAttribute('data-h-add'));
        // A long day is split for lunch (9–14 and 16–18); a morning gets an afternoon.
        if (mins(s[0][0]) < 14 * 60 && mins(s[0][1]) >= 17 * 60) { s.push(['16:00', s[0][1]]); s[0][1] = '14:00'; }
        else s.push([mins(s[0][1]) <= 16 * 60 ? '16:00' : s[0][1], '20:00']);
      }
      else if (b.hasAttribute('data-h-del')) shifts(+b.getAttribute('data-h-del')).splice(1);
      else if (b.hasAttribute('data-h-copy')) { var from = +b.getAttribute('data-h-copy'); chosen().forEach(function (d) { if (d !== from) rows[d] = copy(shifts(from)); }); }
      else return;
      refresh();
    });
    return {
      set: function (hours) {
        same = !hours; rows = {};
        if (hours) Object.keys(hours).forEach(function (d) { rows[d] = copy(hours[d]); });
        refresh();
      },
      refresh: refresh,
      value: function () {
        if (same) return null;
        var out = {}; chosen().forEach(function (d) { out[d] = copy(shifts(d)); });
        return out;
      },
      problem: function (slot) {
        if (same) return '';
        var bad = chosen().filter(function (d) {
          var s = shifts(d);
          return s.some(function (x) { return !(mins(x[1]) - mins(x[0]) >= slot); }) || (s[1] && !(mins(s[1][0]) >= mins(s[0][1])));
        })[0];
        return bad === undefined ? '' : t('Revisa el horario del ' + name(bad).toLowerCase() + ': cada turno debe durar al menos una cita y no encimarse.',
          'Check ' + name(bad) + ': each shift must fit one appointment and not overlap.');
      }
    };
  }
  window.WL_HOURS = { mount: mount };
})();
