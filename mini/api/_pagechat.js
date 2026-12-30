/**
 * WebListo · the chat on a customer's page: settings, leaving details, alerts
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * The page chat is its own thing, apart from WhatsApp: the owner turns it on in
 * the panel and there is nothing to connect (supabase/032). Shared by page.js
 * and the panel preview (what the page shows), chat.js (answers and details),
 * panel.js (settings, inbox) and agenda.js (the booking alert).
 *
 * WHY THE QUESTION BUTTONS NEVER CALL THE MODEL
 * They are the owner's own question and answer, shown as written: instant, free
 * and never wrong in a way the owner didn't write.
 *
 * WHY IT TOLERATES A MISSING COLUMN
 * Until 032 is applied there is no chat: the page renders as before.
 * -----------------------------------------------------------------------------
 */
import { notifyOwner } from './_proplync/_lib/notify.js';
import { logDegraded } from './_proplync/_lib/health.js';

export const CONTACT_MODES = ['whatsapp', 'both', 'chat'];
export const MAX_QUESTIONS = 10;
const FROM = 'WebListo <no-responder@weblisto.app>';
// Alerts share Resend's daily limit with the sign-in codes: a page under a flood stops emailing, never storing.
export const MAX_ALERTS_PER_DAY = 15;

/** The mini_bot row → what the page gets, or null when the owner didn't ask for a chat. Pure. */
export function pageChat(row) {
  const mode = row && CONTACT_MODES.includes(row.contact_mode) ? row.contact_mode : 'whatsapp';
  if (mode === 'whatsapp') return null;
  const questions = (Array.isArray(row.faq) ? row.faq : [])
    .filter((f) => f && typeof f.q === 'string' && f.q.trim() && typeof f.a === 'string' && f.a.trim())
    .slice(0, MAX_QUESTIONS).map((f) => ({ q: f.q, a: f.a }));
  return { mode, questions };
}

/** Never throws: a page must render even when this can't be read. */
export async function loadPageChat(svc, agencyId) {
  try {
    const { data, error } = await svc.from('mini_bot').select('contact_mode, faq').eq('agency_id', agencyId).maybeSingle();
    if (error) { if (!/contact_mode/.test(String(error.message))) logDegraded('mini:page-chat', error); return null; }
    return pageChat(data);
  } catch (err) {
    logDegraded('mini:page-chat', err);
    return null;
  }
}

const clip = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

/** The visitor's form → a clean row, or { error }. Pure. */
export function cleanInquiry(body) {
  const b = body && typeof body === 'object' ? body : {};
  const name = clip(b.name, 120), contact = clip(b.contact, 160), question = clip(b.question, 1000);
  if (!name) return { error: 'missing_name' };
  const isMail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
  const digits = contact.replace(/\D/g, '');
  if (!isMail && !(/^[+\d\s().-]+$/.test(contact) && digits.length >= 10 && digits.length <= 15)) return { error: 'invalid_contact' };
  if (!question) return { error: 'missing_question' };
  return { inquiry: { name, contact, question } };
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** An alert to the owner: title, rows of [label, value], a button to the panel. Pure. */
export function alertEmail({ subject, rows, action = null, path = '/panel', site = 'https://weblisto.app' }) {
  const link = site.replace(/\/$/, '') + path, see = path === '/agenda' ? 'Ver en tu calendario' : 'Ver en tu panel';
  const text = [subject, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...(action ? [`${action.label}: ${action.url}`] : []), `${see}: ${link}`].join('\n');
  const reply = action ? `<a href="${esc(action.url)}" style="display:inline-block;padding:12px 18px;margin:0 8px 8px 0;background:#c9a96e;color:#0a1628;border-radius:999px;text-decoration:none">${esc(action.label)}</a>` : '';
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0a1628">
<h1 style="font-size:20px;margin:0 0 16px">${esc(subject)}</h1>
${rows.map(([k, v]) => `<p style="margin:0 0 8px"><b>${esc(k)}:</b> ${esc(v)}</p>`).join('')}
<p style="margin:20px 0 0">${reply}<a href="${esc(link)}" style="display:inline-block;padding:12px 18px;background:#0a1628;color:#fff;border-radius:999px;text-decoration:none">${see}</a></p></div>`;
  return { subject, text, html };
}

/** Best effort: a failed email never loses the request, which is already saved. */
export async function alertOwner(agencyId, subject, rows, send = notifyOwner, action = null, path = '/panel') {
  try {
    return await send({ agencyId, from: FROM, ...alertEmail({ subject, rows, action, path, site: process.env.MINI_SITE_URL || undefined }) });
  } catch (err) {
    logDegraded('mini:alert', err);
    return { sent: false };
  }
}

/** How many rows this page got in the last day: the cap on alert emails. */
export async function underAlertCap(svc, table, agencyId, now = Date.now()) {
  const { count, error } = await svc.from(table).select('id', { count: 'exact', head: true })
    .eq('agency_id', agencyId).gte('created_at', new Date(now - 86400000).toISOString());
  return !!error || (count || 0) <= MAX_ALERTS_PER_DAY;
}
