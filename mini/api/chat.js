/**
 * WebListo · the assistant as a chat on the website (public)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Visitors of weblisto.app ask the same questions as people who write on
 * WhatsApp ("¿cuánto cuesta?", "¿sirve para mi negocio?"). This answers them on
 * the page with the SAME assistant (_bot.js: same training, same rules), so the
 * owner teaches it once in the panel and both channels say the same thing.
 *
 *   POST { slug, messages: [{ role: 'user'|'bot', body }] }  → { reply, handoff, whatsapp }
 *
 * WHY ONLY LISTED PAGES (WEB_CHAT)
 * Customers turned their assistant on for WhatsApp, not for a public endpoint
 * anyone can call. Only pages listed here answer; today that is WebListo's own.
 * Opening it to customers' pages later means adding the widget to p.html and an
 * opt-in in the panel, not removing this list.
 *
 * WHY NOTHING IS STORED
 * A web visitor has no phone number, so there is no lead to create and no one
 * the owner could answer. The conversation lives in the visitor's tab
 * (sessionStorage) and is sent with each turn; the server keeps nothing. When
 * the assistant hands off, the reply points to WhatsApp, where a person can
 * answer: never "le paso tu mensaje", which would be a promise nobody keeps.
 *
 * WHY THESE LIMITS
 * Groq's free tier is shared with the WhatsApp bot. 30 turns an hour per visitor
 * is a long conversation; more is a script. A busy Groq (429) is a 503 the
 * widget shows as "try again or write on WhatsApp", never a crash.
 * -----------------------------------------------------------------------------
 */
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { pageActive } from './_proplync/_lib/plans.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { loadBotContext, botReply } from './_bot.js';

// slug → the WhatsApp number (digits, with country code) a handoff sends the visitor to.
export const WEB_CHAT = { weblisto: { whatsapp: '353851647172' } };

/**
 * The handoff message for the web: points to WhatsApp. Short on purpose: enforceRules appends it unless
 * the reply already carries 80% of its words, and the model paraphrases it ("si prefieres hablar con una
 * persona, escríbenos por WhatsApp con el botón de abajo"); a longer line was appended twice (preview
 * test, 2026-12-23). Pure, for tests.
 */
export function webHandoffText(agency = {}, bot = {}) {
  return bot.tone === 'tu'
    ? 'Escríbenos por WhatsApp con el botón de abajo y te atiende una persona.'
    : 'Escríbanos por WhatsApp con el botón de abajo y le atiende una persona.';
}

/** The visitor's turns → a clean history, or null when the last turn isn't the visitor's. Pure, for tests. */
export function cleanHistory(messages) {
  const list = Array.isArray(messages) ? messages.slice(-12) : [];
  const history = list.map((m) => ({ role: m && m.role === 'bot' ? 'bot' : 'user', body: String((m && m.body) || '').slice(0, 1000).trim() }))
    .filter((m) => m.body);
  if (!history.length || history[history.length - 1].role !== 'user') return null;
  return history;
}

export default async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-webchat', limit: 30, windowSec: 3600 })) return;
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const slug = String(b.slug || '').toLowerCase();
  const site = Object.prototype.hasOwnProperty.call(WEB_CHAT, slug) ? WEB_CHAT[slug] : null;
  if (!site) { res.status(404).json({ error: 'not_found' }); return; }
  const history = cleanHistory(b.messages);
  if (!history) { res.status(400).json({ error: 'missing_message' }); return; }
  const whatsapp = `https://wa.me/${site.whatsapp}`;
  try {
    const svc = (deps.getServiceClient || getServiceClient)();
    const { data: ag, error } = await svc.from('agencies').select('id').eq('slug', slug).maybeSingle();
    if (error) throw error;
    if (!ag) { res.status(404).json({ error: 'not_found' }); return; }
    const ctx = await (deps.loadBotContext || loadBotContext)(svc, ag.id);
    if (!ctx || !ctx.bot.enabled || !pageActive(ctx.agency)) { res.status(503).json({ error: 'chat_off', whatsapp }); return; }
    // Same training; only the handoff line changes, because on the web nobody can answer later.
    const bot = { ...ctx.bot, handoff: webHandoffText(ctx.agency, ctx.bot) };
    const out = await (deps.botReply || botReply)({ ...ctx, bot, history, channel: 'web' });
    if (out.busy) { res.status(503).json({ error: 'bot_busy', whatsapp }); return; }
    res.status(200).json({ reply: out.reply, handoff: !!out.handoff, whatsapp });
  } catch (err) {
    logDegraded('mini:webchat', err);
    res.status(500).json({ error: 'chat_failed', detail: safeDetail(err), whatsapp });
  }
}
