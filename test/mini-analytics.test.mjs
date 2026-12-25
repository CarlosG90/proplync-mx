import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { handleAnalytics, isAllowed, compute, effectiveSince, BASELINE } = await import('../mini/api/_analytics.js');

function fakeRes() {
  return { statusCode: 200, body: null, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const env = { ANALYTICS_ADMIN_EMAILS: ' Owner@Example.com, partner@example.com ' };
const user = (email, confirmed = '2026-01-01') => ({ email, email_confirmed_at: confirmed });

test('analytics: only allowlisted, confirmed emails; empty list fails closed', () => {
  assert.ok(isAllowed(user('owner@example.com'), env));
  assert.ok(isAllowed(user('PARTNER@example.com'), env));
  assert.ok(!isAllowed(user('other@example.com'), env));
  assert.ok(!isAllowed(user('owner@example.com', null), env));
  assert.ok(!isAllowed(user('owner@example.com'), {}));
  assert.ok(!isAllowed(null, env));
});

function run(headers, u, rows = []) {
  const deps = { enforceRateLimit: async () => false, env, fetchEvents: async () => ({ rows, capped: false }),
    getServiceClient: () => ({ auth: { getUser: async (t) => (t === 'good' ? { data: { user: u }, error: null } : { data: null, error: { status: 401 } }) } }) };
  const res = fakeRes();
  return handleAnalytics({ method: 'GET', headers, query: {} }, res, deps).then(() => res);
}

test('analytics endpoint: 401 without or with a bad token, 403 for a stranger, 200 for the owner', async () => {
  assert.equal((await run({}, null)).statusCode, 401);
  assert.equal((await run({ authorization: 'Bearer bad' }, null)).statusCode, 401);
  assert.equal((await run({ authorization: 'Bearer good' }, user('other@example.com'))).statusCode, 403);
  const ok = await run({ authorization: 'Bearer good' }, user('owner@example.com'));
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.ok(Array.isArray(ok.body.funnel));
});

test('analytics endpoint: POST is refused', async () => {
  const res = fakeRes();
  await handleAnalytics({ method: 'POST', headers: {}, query: {} }, res, { enforceRateLimit: async () => false });
  assert.equal(res.statusCode, 405);
});

test('analytics compute: funnel counts a visitor once per step and hides test traffic', () => {
  const t = '2026-12-20T12:00:00Z';
  const rows = [
    { created_at: t, name: 'mini_view', session: 'aaaaaaaa', utm_source: 'facebook', utm_campaign: 'c1' },
    { created_at: t, name: 'mini_view', session: 'aaaaaaaa', utm_source: 'facebook', utm_campaign: 'c1' },
    { created_at: t, name: 'mini_checkout_open', session: 'aaaaaaaa', utm_source: 'facebook', utm_campaign: 'c1' },
    { created_at: t, name: 'mini_view', session: 'bbbbbbbb', utm_source: 'test' },
  ];
  const d = compute(rows, true);
  const f = Object.fromEntries(d.funnel.map((x) => [x.name, x.sessions]));
  assert.equal(f.mini_view, 1);
  assert.equal(f.mini_checkout_open, 1);
  assert.equal(compute(rows, false).funnel[0].sessions, 2);
  assert.equal(d.sources[0].campaign, 'c1');
});

test('analytics page: noindex, no pixel, no tracking, token sent as a header', () => {
  const html = readFileSync(new URL('../mini/analiticas.html', import.meta.url), 'utf8');
  assert.match(html, /name="robots" content="noindex,nofollow"/);
  assert.ok(!/meta-pixel|track\.js|fbq/.test(html));
  assert.match(html, /Authorization:'Bearer '/);
  const cfg = readFileSync(new URL('../mini/vercel.json', import.meta.url), 'utf8');
  assert.match(cfg, /"source": "\/analiticas"/);
});

test('analytics clean start: nothing before the baseline unless history is asked for', () => {
  const now = Date.parse(BASELINE) + 3 * 864e5;
  assert.equal(effectiveSince(30, false, now), BASELINE.replace('Z', '.000Z'));
  assert.equal(effectiveSince(1, false, now), new Date(now - 864e5).toISOString());
  assert.equal(effectiveSince(30, true, now), new Date(now - 30 * 864e5).toISOString());
});

test('analytics ads-only: keeps visitors whose first touch was a Meta source', () => {
  const t = '2026-12-24T12:00:00Z';
  const rows = [
    { created_at: t, name: 'mini_view', session: 'aaaaaaaa', utm_source: 'facebook' },
    { created_at: t, name: 'mini_type', session: 'aaaaaaaa', utm_source: 'facebook' },
    { created_at: t, name: 'mini_view', session: 'bbbbbbbb' },
    { created_at: t, name: 'mini_view', session: 'cccccccc', ref_host: 'l.instagram.com' },
  ];
  assert.equal(compute(rows, true, true).totalSessions, 2);
  assert.equal(compute(rows, true, false).totalSessions, 3);
});

test('analytics: the Facebook filter counts approved returns, anonymously', () => {
  const t = '2026-12-29T12:00:00Z';
  const rows = [
    { created_at: t, name: 'mini_view', session: 'aaaaaaaa', utm_source: 'facebook' },
    { created_at: t, name: 'mini_checkout_return', session: 'aaaaaaaa', utm_source: 'facebook', props: { result: 'ok' } },
    { created_at: t, name: 'mini_activated', session: 'agency-id-1', props: { slug: 'ana' } },
  ];
  const d = compute(rows, true, true);
  assert.equal(d.funnel.find((x) => x.name === 'mini_activated').sessions, 1);
  assert.equal(d.sources[0].pays, 1);
  assert.equal(compute(rows, true, false).funnel.find((x) => x.name === 'mini_activated').sessions, 1);
});
