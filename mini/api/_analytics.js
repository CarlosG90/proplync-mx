/**
 * WebListo · private analytics (GET /api/panel?action=analytics)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * The owner and a partner need to see how people move through weblisto.app (funnel, sources, ad campaigns)
 * without SQL and without being handed the service-role key. /analiticas calls this action.
 *
 * WHY IT IS SAFE TO LIVE IN A PUBLIC REPO
 *   - Who may read is decided here, on the server: the caller's Supabase session must belong to an email in the
 *     ANALYTICS_ADMIN_EMAILS env var (comma separated). Unset or empty = nobody (fails closed).
 *   - The data is the anonymous `events` table (no names, emails, phones or IPs; api/_lib/events.js).
 *   - The page is noindex and not linked; hiding it is not the protection, the check is.
 *
 * WHY NOT A NEW FUNCTION: the Vercel project has a function budget; this is one more action on api/panel.js.
 * The same maths exists in the owner's local desktop app; keep the two in step when a metric changes.
 * -----------------------------------------------------------------------------
 */

import { getServiceClient } from './_proplync/_lib/supabase.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';

/* CLEAN START: everything before this moment was internal testing (the first customers are the founders' own
   test accounts). Dashboards count from here unless ?history=1. Nothing is deleted: the old rows stay in `events`.
   Moving the start later (e.g. the day the first Meta campaign goes live) is a one-line change. */
export const BASELINE = '2026-12-27T20:30:00Z'; // 2026-12-27 14:30 in Mexico City, when the Meta campaign started
const AD_SOURCES = new Set(['facebook', 'instagram', 'fb', 'ig', 'meta', 'l.facebook.com', 'm.facebook.com', 'lm.facebook.com', 'l.instagram.com']);
const PAGE = 1000;
const MAX_ROWS = 50000;
export const FUNNEL = ['mini_view', 'mini_type', 'mini_preview', 'mini_signup', 'mini_pay_open', 'mini_checkout_open', 'mini_activated'];
const PATH_STEPS = new Set(['mini_view', 'mini_scroll', 'mini_name', 'mini_start', 'mini_type', 'mini_paste_services', 'mini_preview', 'mini_signup', 'mini_panel_view', 'mini_pay_open', 'mini_checkout_open', 'mini_activated']);
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' });

export function allowedEmails(env = process.env) {
  return new Set(String(env.ANALYTICS_ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
}

export function isAllowed(user, env = process.env) {
  const email = user && typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!email || !user.email_confirmed_at) return false;
  return allowedEmails(env).has(email);
}

export function effectiveSince(days, history = false, now = Date.now()) {
  const since = now - days * 864e5;
  return new Date(history ? since : Math.max(since, Date.parse(BASELINE))).toISOString();
}

/* Visits stay anonymous: nothing links one to a business. The server records activations under the agency's
   id with no visit source, so the Facebook/Instagram view counts sales from the anonymous "back from Mercado
   Pago, approved" event of the same tab instead. Payments approved later (OXXO, SPEI) don't show there. */
export function approvedReturns(rows) {
  const crm = new Set(rows.filter((r) => r.name === 'mini_checkout_open' && r.props && r.props.product === 'crm').map((r) => r.session));
  return rows.filter((r) => r.name === 'mini_checkout_return' && r.props && r.props.result === 'ok' && !crm.has(r.session))
    .map((r) => ({ ...r, name: 'mini_activated' }));
}

/* adsOnly keeps the visitors whose first event came from Facebook or Instagram, paid ad or not. */
export function compute(rows, hideTests = true, adsOnly = false) {
  if (hideTests) {
    const testers = new Set(rows.filter((r) => r.utm_source === 'test').map((r) => r.session));
    rows = rows.filter((r) => !testers.has(r.session));
  }
  if (adsOnly) {
    const keep = new Set(); const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.session)) continue;
      seen.add(r.session);
      if (AD_SOURCES.has(String(r.utm_source || r.ref_host || '').toLowerCase())) keep.add(r.session);
    }
    rows = rows.filter((r) => keep.has(r.session));
    rows = rows.concat(approvedReturns(rows));
  }
  const sess = new Map();
  for (const r of rows) {
    let s = sess.get(r.session);
    if (!s) { s = { names: new Set(), seq: [], first: r, lang: r.lang }; sess.set(r.session, s); }
    s.names.add(r.name); s.seq.push(r.name);
  }
  const bySess = (name) => { let n = 0; for (const s of sess.values()) if (s.names.has(name)) n++; return n; };
  const funnel = FUNNEL.map((name) => ({ name, sessions: bySess(name) }));

  const daily = {};
  for (const r of rows) {
    if (r.name !== 'mini_view' && r.name !== 'mini_signup' && r.name !== 'mini_preview') continue;
    const d = dayFmt.format(new Date(r.created_at));
    const o = (daily[d] ||= { v: new Set(), p: new Set(), s: new Set() });
    (r.name === 'mini_view' ? o.v : r.name === 'mini_preview' ? o.p : o.s).add(r.session);
  }
  const days = Object.keys(daily).sort().map((d) => ({ day: d, views: daily[d].v.size, previews: daily[d].p.size, signups: daily[d].s.size }));

  const src = {};
  for (const s of sess.values()) {
    if (!s.names.has('mini_view')) continue;
    const f = s.first;
    const key = `${f.utm_source || f.ref_host || '(directo)'}||${f.utm_campaign || ''}||${f.utm_medium || ''}`;
    const o = (src[key] ||= { source: f.utm_source || f.ref_host || '(directo)', campaign: f.utm_campaign || '', medium: f.utm_medium || '', views: 0, types: 0, previews: 0, signups: 0, pays: 0 });
    o.views++; if (s.names.has('mini_type')) o.types++; if (s.names.has('mini_preview')) o.previews++;
    if (s.names.has('mini_signup')) o.signups++; if (s.names.has('mini_pay_open') || s.names.has('mini_activated')) o.pays++;
  }
  const sources = Object.values(src).sort((a, b) => b.views - a.views).slice(0, 30);

  const types = {};
  for (const r of rows) if (r.name === 'mini_type' && r.props && r.props.business_type) { (types[r.props.business_type] ||= new Set()).add(r.session); }
  const businessTypes = Object.entries(types).map(([type, set]) => ({ type, sessions: set.size })).sort((a, b) => b.sessions - a.sessions);

  const paths = {}; const last = {};
  for (const s of sess.values()) {
    if (!s.names.has('mini_view')) continue;
    const seq = []; for (const n of s.seq) if (PATH_STEPS.has(n) && seq[seq.length - 1] !== n) seq.push(n);
    const k = seq.join('>'); paths[k] = (paths[k] || 0) + 1;
    const l = seq[seq.length - 1]; last[l] = (last[l] || 0) + 1;
  }
  const topPaths = Object.entries(paths).map(([p, n]) => ({ path: p.split('>'), sessions: n })).sort((a, b) => b.sessions - a.sessions).slice(0, 10);
  const lastStep = Object.entries(last).map(([name, sessions]) => ({ name, sessions })).sort((a, b) => b.sessions - a.sessions);

  const slugs = {};
  for (const r of rows) {
    const slug = r.props && r.props.slug;
    if (typeof slug !== 'string' || !/^mini_(page_view|interest|service_open|book_open|book_request|asset_open|services_menu)$/.test(r.name)) continue;
    const o = (slugs[slug] ||= { slug, views: new Set(), interest: 0, booking: 0 });
    if (r.name === 'mini_page_view') o.views.add(r.session);
    else if (r.name === 'mini_book_request') o.booking++; else o.interest++;
  }
  const customerPages = Object.values(slugs).map((o) => ({ slug: o.slug, visitors: o.views.size, interactions: o.interest, bookings: o.booking })).sort((a, b) => b.visitors - a.visitors).slice(0, 20);

  const langs = { es: 0, en: 0 };
  for (const s of sess.values()) if (s.names.has('mini_view')) langs[s.lang === 'en' ? 'en' : 'es']++;

  const others = {};
  for (const r of rows) if (!FUNNEL.includes(r.name)) (others[r.name] ||= new Set()).add(r.session);
  const otherEvents = Object.entries(others).map(([name, set]) => ({ name, sessions: set.size })).sort((a, b) => b.sessions - a.sessions);

  return { totalEvents: rows.length, totalSessions: sess.size, funnel, days, sources, businessTypes, topPaths, lastStep, customerPages, langs, otherEvents };
}

async function fetchEvents(svc, days, history) {
  const since = effectiveSince(days, history);
  const page = (from) => svc.from('events')
    .select('created_at,name,page,session,lang,utm_source,utm_medium,utm_campaign,ref_host,props', from === 0 ? { count: 'exact' } : undefined)
    .like('name', 'mini_%').gte('created_at', since).order('created_at', { ascending: true }).range(from, from + PAGE - 1);
  const first = await page(0);
  if (first.error) throw first.error;
  const total = first.count || (first.data || []).length;
  const rows = [...(first.data || [])];
  const capped = total > MAX_ROWS;
  const starts = [];
  for (let f = PAGE; f < Math.min(total, MAX_ROWS); f += PAGE) starts.push(f);
  const rest = await Promise.all(starts.map(page));
  for (const r of rest) { if (r.error) throw r.error; rows.push(...(r.data || [])); }
  return { rows, capped };
}

export async function handleAnalytics(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'GET') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-analytics', limit: 60, windowSec: 3600 })) return;
  const authz = String((req.headers && req.headers.authorization) || '');
  const token = authz.startsWith('Bearer ') ? authz.slice(7) : '';
  if (!token) { res.status(401).json({ error: 'unauthorized' }); return; }
  try {
    const svc = (deps.getServiceClient || getServiceClient)();
    const { data, error } = await svc.auth.getUser(token);
    if (error || !data || !data.user) { res.status(401).json({ error: 'unauthorized' }); return; }
    if (!isAllowed(data.user, deps.env || process.env)) { res.status(403).json({ error: 'forbidden' }); return; }
    const q = req.query || {};
    const days = Math.min(Math.max(parseInt(q.days || '30', 10) || 30, 1), 90);
    const { rows, capped } = await (deps.fetchEvents || fetchEvents)(svc, days, q.history === '1');
    res.status(200).json({ ...compute(rows, q.tests !== '1', q.ads === '1'), days_range: days, capped, baseline: BASELINE, history: q.history === '1', ads: q.ads === '1', generated_at: new Date().toISOString() });
  } catch (err) {
    logDegraded('mini:analytics', err);
    res.status(500).json({ error: 'analytics_failed', detail: safeDetail(err) });
  }
}
