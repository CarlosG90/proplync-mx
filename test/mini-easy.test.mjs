/* PropLync Mini · making a page easy to finish: the link (slug) rules and the "Tu página al X%" checklist. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { cleanSlug, handleSlug, RESERVED_SLUGS } = await import('../mini/api/_slug.js');
await import('../mini/js/setup-checklist.js');
const SETUP = globalThis.MINI_SETUP;

test('cleanSlug: typed text → a safe link; too short, too long and reserved names refused', () => {
  assert.equal(cleanSlug('  Estudio Valeria_2 ').slug, 'estudio-valeria-2');
  assert.equal(cleanSlug('Gestoría  Pérez!').slug, 'gestoria-perez');
  assert.equal(cleanSlug('--hola--').slug, 'hola');
  assert.equal(cleanSlug('ab').error, 'slug_too_short');
  assert.equal(cleanSlug('x'.repeat(41)).error, 'slug_too_long');
  for (const r of ['panel', 'API', 'privacidad', 'Terminos']) assert.equal(cleanSlug(r).error, 'slug_reserved', r);
  assert.equal(cleanSlug('<script>').slug, 'script');
  assert.ok(RESERVED_SLUGS.has('panel') && RESERVED_SLUGS.has('terminos'));
});

/* Fake service client: agencies by id and by slug. */
function db({ mine = { id: 'a1', slug: 'old-name' }, other = null, failUnique = false } = {}) {
  const updates = [];
  return { updates, from() {
    const st = { f: [] };
    const q = { select() { return q; }, eq(k, v) { st.f.push([k, v]); return q; }, update(v) { st.u = v; updates.push({ v, f: st.f }); return q; },
      maybeSingle: async () => ({ data: st.f.some(([k]) => k === 'slug') ? other : mine, error: null }),
      then(r) { return r({ error: failUnique ? { code: '23505' } : null }); } };
    return q;
  } };
}
const res = () => ({ statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

test('slug check: free, taken by someone else, or already mine', async () => {
  let r = res(); await handleSlug({ method: 'GET', query: { slug: 'valeria' } }, r, { auth: { agencyId: 'a1' }, svc: db() });
  assert.deepEqual(r.body, { slug: 'valeria', available: true, current: false });
  r = res(); await handleSlug({ method: 'GET', query: { slug: 'valeria' } }, r, { auth: { agencyId: 'a1' }, svc: db({ other: { id: 'zzz' } }) });
  assert.equal(r.body.available, false);
  r = res(); await handleSlug({ method: 'GET', query: { slug: 'old-name' } }, r, { auth: { agencyId: 'a1' }, svc: db({ other: { id: 'a1' } }) });
  assert.deepEqual([r.body.available, r.body.current], [true, true]);
  r = res(); await handleSlug({ method: 'GET', query: { slug: 'panel' } }, r, { auth: { agencyId: 'a1' }, svc: db() });
  assert.deepEqual(r.body, { available: false, reason: 'slug_reserved' });
});

test('slug change: only the owner\'s own row; a taken name is 409, also when two race (unique index)', async () => {
  const svc = db(); let r = res();
  await handleSlug({ method: 'POST', body: { slug: 'Valeria' } }, r, { auth: { agencyId: 'a1' }, svc });
  assert.deepEqual([r.statusCode, r.body.slug, r.body.previous], [200, 'valeria', 'old-name']);
  assert.deepEqual(svc.updates[0].v, { slug: 'valeria' });
  assert.deepEqual(svc.updates[0].f, [['id', 'a1']]);
  r = res(); await handleSlug({ method: 'POST', body: { slug: 'valeria' } }, r, { auth: { agencyId: 'a1' }, svc: db({ other: { id: 'zzz' } }) });
  assert.equal(r.statusCode, 409);
  r = res(); await handleSlug({ method: 'POST', body: { slug: 'valeria' } }, r, { auth: { agencyId: 'a1' }, svc: db({ failUnique: true }) });
  assert.equal(r.body.error, 'slug_taken');
  r = res(); await handleSlug({ method: 'POST', body: { slug: 'panel' } }, r, { auth: { agencyId: 'a1' }, svc: db() });
  assert.equal(r.body.error, 'slug_reserved');
});

test('checklist: what is missing, in order; percent; real estate asks for properties', () => {
  const empty = SETUP.items({ agency: {}, services: [], listings: [], hasListings: false });
  assert.deepEqual(empty.map((i) => i.key), ['logo', 'cover', 'bio', 'content', 'visual', 'reach']);
  assert.equal(SETUP.percent(empty), 0);
  const some = SETUP.items({ agency: { logo_url: 'x', bio: 'Somos una gestoría con años de experiencia.', public_email: 'a@b.mx' },
    services: [{ price: null }, { price: null }, { price: 500 }], listings: [], hasListings: false });
  assert.deepEqual(some.filter((i) => !i.done).map((i) => i.key), ['cover']);
  assert.equal(SETUP.percent(some), 83);
  assert.equal(SETUP.items({ agency: {}, services: [{ image: 'u' }], listings: [], hasListings: false }).find((i) => i.key === 'visual').done, true, 'a photo counts');
  const re = SETUP.items({ agency: {}, services: [], listings: [{ image: 'p' }], hasListings: true });
  assert.match(re.find((i) => i.key === 'content').es, /propiedades/);
  assert.equal(re.find((i) => i.key === 'visual').done, true, 'a property photo counts');
});
