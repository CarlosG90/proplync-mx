// WebListo · Meta Pixel guard rails.
// WHY: the pixel measures WebListo's own ads, so it must (1) never load on customers' public pages (their
// visitors are not ours), (2) be allowed by the CSP, and (3) stay behind the consent bar the privacy text promises.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL('../mini/' + f, import.meta.url), 'utf8');

test('the pixel script is not on the public customer page', () => {
  assert.ok(!read('p.html').includes('meta-pixel'));
  assert.ok(read('index.html').includes('/js/meta-pixel.js'));
  assert.ok(read('panel.html').includes('/js/meta-pixel.js'));
});

test('the pixel loads after js/track.js (it wraps miniTrack)', () => {
  for (const f of ['index.html', 'panel.html']) {
    const h = read(f);
    assert.ok(h.indexOf('/js/track.js') < h.indexOf('/js/meta-pixel.js'), f);
  }
});

test('nothing from Meta is loaded before consent', () => {
  const js = read('js/meta-pixel.js');
  // load() is only reached through the consent check or the accept button
  assert.match(js, /function send[\s\S]*get\(KEY\) !== 'yes'\) return;[\s\S]*load\(\)/);
  assert.match(js, /if \(c === 'yes'\) load\(\)/);
});

test('the CSP lets the pixel script and beacon through, and nothing wider', () => {
  const csp = JSON.parse(read('vercel.json')).headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /script-src[^;]*https:\/\/connect\.facebook\.net/);
  assert.match(csp, /connect-src[^;]*https:\/\/www\.facebook\.com/);
});

test('the privacy text discloses the pixel in both languages', () => {
  const h = read('privacidad.html');
  assert.ok(h.includes('píxel de Meta'));
  assert.ok(h.includes('Meta pixel'));
  assert.ok(!h.includes('No usamos cookies de publicidad'));
});

test('tapping "Crear mi página" reaches Meta as Lead, only after consent', () => {
  const run = (consent) => {
    const calls = [];
    const window = { fbq: (...a) => calls.push(a) };
    const el = () => ({ style: {}, setAttribute() {}, appendChild() {} });
    const document = { readyState: 'loading', addEventListener() {}, createElement: el, getElementsByTagName: () => [] };
    const localStorage = { getItem: (k) => (k === 'wl_ads_consent' ? consent : null), setItem() {} };
    new Function('window', 'document', 'localStorage', read('js/meta-pixel.js'))(window, document, localStorage);
    window.miniTrack('mini_start', { business_type: 'belleza' });
    return calls.filter((c) => c[1] === 'Lead');
  };
  assert.deepEqual(run('yes'), [['track', 'Lead', { content_category: 'belleza' }]]);
  assert.deepEqual(run(null), []);
  assert.deepEqual(run('no'), []);
});
