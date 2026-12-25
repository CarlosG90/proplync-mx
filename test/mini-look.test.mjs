/* WebListo · the page's look (supabase/026): a theme and which sections show. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { lookOf, cleanLook, handleLook, THEMES, SECTIONS } = await import('../mini/api/_look.js');
const { buildModel } = await import('../mini/api/page.js');
const SQL = readFileSync(new URL('../supabase/026_mini_look.sql', import.meta.url), 'utf8');
const PAGE = readFileSync(new URL('../mini/p.html', import.meta.url), 'utf8');
const FUTURE = new Date(Date.now() + 30 * 864e5).toISOString();

test('lookOf: anything stored becomes a complete, safe look (unknown theme → navy, unknown sections dropped)', () => {
  assert.deepEqual(lookOf(null), { theme: 'navy', hide: [] });
  assert.deepEqual(lookOf({ theme: 'forest', hide: ['qr', 'menu', 'hack', 'qr'] }), { theme: 'forest', hide: ['menu', 'qr'] });
  assert.deepEqual(lookOf({ theme: '<script>', hide: 'qr' }), { theme: 'navy', hide: [] });
});

test('cleanLook: only known themes and sections are accepted', () => {
  assert.deepEqual(cleanLook({ theme: 'graphite', hide: ['material'] }).look, { theme: 'graphite', hide: ['material'] });
  for (const theme of ['white', 'rose']) assert.equal(cleanLook({ theme }).look.theme, theme);
  assert.equal(cleanLook({ theme: 'neon' }).error, 'invalid_theme');
  assert.equal(cleanLook({ hide: ['footer'] }).error, 'invalid_hide');
  assert.equal(cleanLook({ hide: 'qr' }).error, 'invalid_hide');
});

test('handleLook: reads and saves only the owner\'s own row', async () => {
  const writes = [];
  const svc = { from() { const f = []; const q = { select() { return q; }, eq(k, v) { f.push([k, v]); return q; }, update(v) { writes.push({ v, f }); return q; },
    maybeSingle: async () => ({ data: { look: { theme: 'forest', hide: ['qr'] } }, error: null }), then(r) { return r({ error: null }); } }; return q; } };
  const res = () => ({ statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  let r = res(); await handleLook({ method: 'GET' }, r, { auth: { agencyId: 'a1' }, svc });
  assert.deepEqual(r.body.look, { theme: 'forest', hide: ['qr'] });
  r = res(); await handleLook({ method: 'PUT', body: { theme: 'graphite', hide: ['menu'], agency_id: 'other' } }, r, { auth: { agencyId: 'a1' }, svc });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(writes[0].v, { look: { theme: 'graphite', hide: ['menu'] } });
  assert.deepEqual(writes[0].f, [['id', 'a1']]);
  r = res(); await handleLook({ method: 'PUT', body: { theme: 'neon' } }, r, { auth: { agencyId: 'a1' }, svc });
  assert.equal(r.body.error, 'invalid_theme');
});

test('page model carries a safe look; the page defines every theme and every hideable section', () => {
  const a = { id: 'a', name: 'X', slug: 'x', plan: 'mini', plan_expires_at: FUTURE, look: { theme: 'forest', hide: ['qr', 'zzz'] } };
  assert.deepEqual(buildModel(a, []).agency.look, { theme: 'forest', hide: ['qr'] });
  assert.deepEqual(buildModel({ ...a, look: undefined }, []).agency.look, { theme: 'navy', hide: [] });
  for (const th of THEMES.filter((x) => x !== 'navy')) assert.match(PAGE, new RegExp(`:root\\[data-mpt=${th}\\]`), th);
  for (const k of SECTIONS) assert.match(PAGE, new RegExp(`hidden\\('${k}'\\)`), k);
  assert.equal((PAGE.match(/rgba\(10,22,40,/g) || []).length, 0, 'no hard-coded navy left: themes can recolour everything');
  assert.match(SQL, /add column if not exists look jsonb/);
});

test('light themes repaint the stage surfaces; a tap saves the look (no separate button)', () => {
  assert.equal((PAGE.match(/rgba\(240,237,232,/g) || []).length, 0, 'no hard-coded cream hairlines: light themes recolour them');
  for (const sel of ['.mp-hero{background:var(--mp-stage)', '.mp-sign{background:var(--mp-stage)', '.mp-foot-site{background:var(--mp-stage)']) assert.ok(PAGE.includes(sel), sel);
  const PANEL = readFileSync(new URL('../mini/panel.html', import.meta.url), 'utf8');
  assert.ok(!PANEL.includes('id="lk-save"'));
  for (const th of THEMES) assert.ok(PANEL.includes(`${th}: [`), th);
});
