/* WebListo · the landing's phones come alive
   ─────────────────────────────────────────────────────────────────
   WHY THIS EXISTS: a still phone does not show how the offer works; a short story does (a customer asks at
   night, the agent answers, the owner gets the booking).
   WHY NOT A VIDEO: the phones are already HTML, so this is a few KB, sharp, in both languages and editable.
   The markup is the LAST scene. Without this file, or with "reduce motion", that is what people see.
   A stage is [data-motion="ms,ms,…"]: how long each step lasts. Inside it, data-at="a" (and data-to="b")
   shows an element while a <= step < b; data-pick="a" adds .on from step a. data-steps="a,b,c" marks the
   matching .mn-book-steps item of the section. An empty data-motion only toggles .run (CSS does the moving).
   Only show what the product really does. */
(function () {
  'use strict';
  if (!window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;

  var PASSES = 2, HOLD = 3200, stages = [];
  var ICON = { pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>', play: '<path d="M8 5l11 7-11 7z"/>', again: '<path d="M12 5a7 7 0 1 1-6.6 4.700l1.900.7A5 5 0 1 0 12 7v3L7.500 6 12 2z"/>' };

  function label(s) {
    var k = s.done ? 'again' : s.paused ? 'play' : 'pause', en = document.documentElement.lang === 'en';
    s.btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[k] + '</svg>';
    s.btn.setAttribute('aria-label', { pause: en ? 'Pause animation' : 'Pausar animación', play: en ? 'Play animation' : 'Reanudar animación', again: en ? 'Replay animation' : 'Repetir animación' }[k]);
  }
  function paint(s) {
    var i = s.step;
    s.el.querySelectorAll('[data-at]').forEach(function (x) {
      x.classList.toggle('mo-off', i < +x.getAttribute('data-at') || (x.hasAttribute('data-to') && i >= +x.getAttribute('data-to')));
    });
    s.el.querySelectorAll('[data-pick]').forEach(function (x) { x.classList.toggle('on', i >= +x.getAttribute('data-pick')); });
    var now = -1;
    if (i < s.times.length) s.marks.forEach(function (from, n) { if (i >= from) now = n; });
    s.list.forEach(function (li, n) { li.classList.toggle('now', n === now); });
  }
  function stop(s) { clearTimeout(s.timer); s.timer = 0; s.el.classList.remove('run'); }
  function go(s) {
    if (s.timer || s.paused || s.done || !s.seen) return;
    s.el.classList.add('run');
    if (!s.times.length) return;
    var end = s.step >= s.times.length;
    s.timer = setTimeout(function () {
      s.timer = 0;
      if (end) s.step = 0; else s.step++;
      if (s.step >= s.times.length && ++s.pass >= PASSES) { s.done = true; label(s); }
      paint(s); go(s);
    }, end ? HOLD : s.times[s.step]);
  }
  function restart(s) {
    stop(s); s.step = 0; s.pass = 0; s.done = false; s.paused = false;
    if (!s.times.length) { s.el.classList.remove('anim'); void s.el.offsetWidth; s.el.classList.add('anim'); }
    paint(s); label(s); go(s);
  }

  var watch = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      stages.forEach(function (s) {
        if (s.watched !== e.target) return;
        s.seen = e.intersectionRatio >= .45;
        if (s.seen) go(s); else stop(s);
      });
    });
  }, { threshold: [0, .45] });

  document.querySelectorAll('[data-motion]').forEach(function (el) {
    var nums = function (a) { return (el.getAttribute(a) || '').split(',').filter(Boolean).map(Number); };
    var section = el.closest('section');
    var s = { el: el, times: nums('data-motion'), marks: nums('data-steps'), step: 0, pass: 0, timer: 0, seen: false, paused: false, done: false,
      list: section && el.hasAttribute('data-steps') ? [].slice.call(section.querySelectorAll('.mn-book-steps li')) : [],
      watched: el.querySelector('.mn-phone, .mn-ex-phone') || el, btn: document.createElement('button') };
    s.btn.type = 'button'; s.btn.className = 'mo-btn';
    s.btn.addEventListener('click', function () {
      if (s.done) { restart(s); return; }
      s.paused = !s.paused;
      if (s.paused) { clearTimeout(s.timer); s.timer = 0; s.el.classList.add('held'); } else { s.el.classList.remove('held'); go(s); }
      label(s);
    });
    el.appendChild(s.btn);
    el.classList.add('anim');
    el.addEventListener('animationend', function (e) { if (e.animationName === 'mo-scroll') { s.done = true; label(s); } });
    stages.push(s); paint(s); label(s); watch.observe(s.watched);
  });
  document.addEventListener('langchange', function () { stages.forEach(label); });

  /* For a stage whose contents were just redrawn (the hero, per business type): start its story again. */
  window.LandingMotion = { reset: function (el) { stages.forEach(function (s) { if (s.el === el) restart(s); }); } };
})();
