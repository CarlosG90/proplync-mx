/* WebListo · WhatsApp number with a country picker
   ─────────────────────────────────────────────────────────────────
   WHY THIS EXISTS
   Owners type their number the way they share it ("238 222 4306"). Saved like that, wa.me reads the
   first digits as a country code ("238" is Cape Verde) and every "Escríbeme" button opens a stranger's
   chat or nothing. The picker puts the country code in front (México by default), so the owner only
   types the local number, and what is saved is always "+<code> <number>".

   WHY A CLASSIC SCRIPT
   The pages have no build step; index.html and panel.html load it with a plain <script> tag.

   USE
     var wa = WL_PHONE.mount(document.getElementById('mn-wa'));  // adds the picker before the input
     wa.set('+52 998 123 4567');   // fills both from a saved value
     wa.value();                   // '+52 9981234567', or '' when empty
     wa.valid();                   // true when empty or plausible (7–15 digits in all)
*/
(function () {
  'use strict';

  // Most likely owners first; the rest by name. Dial codes from the ITU list.
  var COUNTRIES = [
    ['MX', '52', 'México'], ['US', '1', 'Estados Unidos / Canadá'], ['ES', '34', 'España'],
    ['CO', '57', 'Colombia'], ['AR', '54', 'Argentina'], ['CL', '56', 'Chile'], ['PE', '51', 'Perú'],
    ['GT', '502', 'Guatemala'], ['SV', '503', 'El Salvador'], ['HN', '504', 'Honduras'], ['NI', '505', 'Nicaragua'],
    ['CR', '506', 'Costa Rica'], ['PA', '507', 'Panamá'], ['CU', '53', 'Cuba'], ['DO', '1', 'República Dominicana'],
    ['VE', '58', 'Venezuela'], ['EC', '593', 'Ecuador'], ['BO', '591', 'Bolivia'], ['PY', '595', 'Paraguay'],
    ['UY', '598', 'Uruguay'], ['BR', '55', 'Brasil'], ['IE', '353', 'Irlanda'], ['GB', '44', 'Reino Unido'],
    ['FR', '33', 'Francia'], ['DE', '49', 'Alemania'], ['IT', '39', 'Italia'], ['PT', '351', 'Portugal']
  ];

  function digits(s) { return String(s || '').replace(/[^0-9]/g, ''); }
  function flag(iso) { return iso.replace(/./g, function (c) { return String.fromCodePoint(127397 + c.charCodeAt(0)); }); }

  /** The dial code at the start of a full number, longest first ("353" before "35"). */
  function matchDial(d) {
    var best = '';
    COUNTRIES.forEach(function (c) { if (d.indexOf(c[1]) === 0 && c[1].length > best.length) best = c[1]; });
    return best;
  }

  /** "+<code> <national digits>" from a dial code and whatever the owner typed. Pure. */
  function normalize(dial, raw) {
    var text = String(raw || '').trim();
    var d = digits(text);
    if (!d) return '';
    // Typed with its own country code ("+52 …" or "0052 …"): trust it.
    if (text.charAt(0) === '+' || /^00/.test(text)) {
      if (/^00/.test(d)) d = d.slice(2);
      var own = matchDial(d);
      return own ? '+' + own + ' ' + d.slice(own.length) : '+' + d;
    }
    if (dial === '52') {
      if (d.length === 13 && d.indexOf('521') === 0) d = d.slice(3);            // old mobile prefix 52 1 …
      else if (d.length === 12 && d.indexOf('52') === 0) d = d.slice(2);        // 52 typed without the +
      else if (d.length === 13 && /^(044|045)/.test(d)) d = d.slice(3);         // old 044/045 dialing
      return '+52 ' + d;
    }
    // Code typed without the +, followed by a full national number.
    if (d.indexOf(dial) === 0 && d.length - dial.length >= 8) d = d.slice(dial.length);
    else d = d.replace(/^0+/, '');   // national trunk 0 (Ireland 087…, UK 07…)
    return '+' + dial + ' ' + d;
  }

  function mount(input) {
    if (!input || input.dataset.wlPhone) return null;
    input.dataset.wlPhone = '1';
    var wrap = document.createElement('div');
    wrap.className = 'wl-tel';
    var sel = document.createElement('select');
    sel.className = input.className + ' wl-tel-cc';
    sel.setAttribute('aria-label', 'País / Country');
    COUNTRIES.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c[0]; o.textContent = flag(c[0]) + ' +' + c[1];
      o.title = c[2];
      sel.appendChild(o);
    });
    sel.value = 'MX';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(sel); wrap.appendChild(input);
    input.setAttribute('inputmode', 'tel');
    input.setAttribute('placeholder', '998 123 4567');
    input.setAttribute('maxlength', '25');

    if (!document.getElementById('wl-tel-css')) {
      var st = document.createElement('style');
      st.id = 'wl-tel-css';
      st.textContent = '.wl-tel{display:flex;gap:8px;width:100%}.wl-tel .wl-tel-cc{flex:none;width:auto;min-width:0;max-width:112px;padding-right:6px}.wl-tel input{flex:1;min-width:0}';
      document.head.appendChild(st);
    }

    function dial() { for (var i = 0; i < COUNTRIES.length; i++) if (COUNTRIES[i][0] === sel.value) return COUNTRIES[i][1]; return '52'; }

    return {
      select: sel,
      value: function () { return normalize(dial(), input.value); },
      valid: function () { var n = digits(this.value()); return !n || (n.length >= 7 && n.length <= 15); },
      set: function (stored) {
        var text = String(stored || '').trim();
        var d = digits(text);
        if (!d) { input.value = ''; return; }
        if (text.charAt(0) !== '+') {
          // Saved before the picker, without a code: treat it as Mexican.
          sel.value = 'MX';
          input.value = d.length === 12 && d.indexOf('52') === 0 ? d.slice(2) : d;
          return;
        }
        var code = matchDial(d);
        var hit = COUNTRIES.filter(function (c) { return c[1] === code; })[0];
        sel.value = hit ? hit[0] : 'MX';
        input.value = code ? d.slice(code.length) : d;
      }
    };
  }

  window.WL_PHONE = { mount: mount, normalize: normalize, matchDial: matchDial, countries: COUNTRIES };
})();
