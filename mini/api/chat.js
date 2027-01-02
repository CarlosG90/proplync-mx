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
 *        On a WebListo Pro shop also { cart: [{ id, qty }], order: token } in, and { products, add } out (_seller.js).
 *
 *   POST { slug, inquiry: { name, contact, question } }  → { ok }   (customers' pages)
 *
 * WHY ONLY LISTED PAGES (WEB_CHAT) OR OPTED-IN ONES
 * WebListo's own page is listed here and hands off to WhatsApp. A customer's
 * page answers only when the owner chose the chat in the panel (contact_mode,
 * supabase/032) and the page is paid: _pagechat.js. There the handoff asks for
 * the visitor's details, which are stored for the owner and emailed.
 *
 * WHY NOTHING IS STORED
 * The conversation is never stored. A web visitor has no phone number, so there is no lead to create and no one
 * the owner could answer. The conversation lives in the visitor's tab
 * (sessionStorage) and is sent with each turn; the server keeps nothing. When
 * the assistant hands off, the reply points to WhatsApp, where a person can
 * answer: never "le paso tu mensaje", which would be a promise nobody keeps.
 *
 * WHY THESE LIMITS
 * Groq's free tier is shared with the WhatsApp bot. 30 turns an hour per visitor
 * is a long conversation; more is a script. A busy Groq (429) is a 503 the
 * widget shows as "try again or write on WhatsApp", never a crash.
 * A customer's page also has a monthly cap (MINI_CHAT_CAP): past it the widget asks for the visitor's details
 * and the owner is told once. If the counter is unreachable the chat answers (fails open, like the rate limit).
 * -----------------------------------------------------------------------------
 */
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { pageActive, MINI_CHAT_CAP } from './_proplync/_lib/plans.js';
import { redisIncr } from './_proplync/_lib/redis.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { loadBotContext, botReply, pageHandoffText } from './_bot.js';
import { loadStore } from './_products.js';
import { sellerReply } from './_seller.js';
import { orderByToken } from './_orders.js';
import { pageChat, loadPageChat, cleanInquiry, alertOwner, underAlertCap } from './_pagechat.js';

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

/** This month's AI replies for one page, counting this one; null (never over) when Redis can't say. */
const countReply = (agencyId, now = new Date()) => redisIncr(`chatcap:${agencyId}:${now.toISOString().slice(0, 7)}`, 40 * 86400);

export default async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-webchat', limit: 30, windowSec: 3600 })) return;
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const slug = String(b.slug || '').toLowerCase();
  const site = Object.prototype.hasOwnProperty.call(WEB_CHAT, slug) ? WEB_CHAT[slug] : null;
  if (!site && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(slug)) { res.status(404).json({ error: 'not_found' }); return; }
  // WebListo's own chat falls back to its WhatsApp; a customer's page never gets a number from here.
  const extra = site ? { whatsapp: `https://wa.me/${site.whatsapp}` } : {};
  const isInquiry = !site && b.inquiry !== undefined;
  const history = isInquiry ? null : cleanHistory(b.messages);
  if (!isInquiry && !history) { res.status(400).json({ error: 'missing_message' }); return; }
  try {
    const svc = (deps.getServiceClient || getServiceClient)();
    const { data: ag, error } = await svc.from('agencies').select('id, name, plan, plan_expires_at').eq('slug', slug).maybeSingle();
    if (error) throw error;
    if (!ag) { res.status(404).json({ error: 'not_found' }); return; }
    if (!site) {
      const on = String(ag.plan || '').toLowerCase() === 'mini' && pageActive(ag) && await (deps.loadPageChat || loadPageChat)(svc, ag.id);
      if (!on) { res.status(404).json({ error: 'not_found' }); return; }
    }
    if (isInquiry) {
      if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-inquiry', limit: 5, windowSec: 3600 })) return;
      const { inquiry, error: bad } = cleanInquiry(b.inquiry);
      if (bad) { res.status(400).json({ error: bad }); return; }
      const { error: iErr } = await svc.from('mini_inquiries').insert({ agency_id: ag.id, ...inquiry });
      if (iErr) throw iErr;
      if (await underAlertCap(svc, 'mini_inquiries', ag.id)) {
        await (deps.alertOwner || alertOwner)(ag.id, `${inquiry.name} te dejó una pregunta en tu página`,
          [['Nombre', inquiry.name], ['Contacto', inquiry.contact], ['Pregunta', inquiry.question]]);
      }
      res.status(201).json({ ok: true });
      return;
    }
    const ctx = await (deps.loadBotContext || loadBotContext)(svc, ag.id);
    // "enabled" is the WhatsApp switch; a customer's page chat has its own (contact_mode).
    if (!ctx || (site && !ctx.bot.enabled) || !pageActive(ctx.agency)) { res.status(503).json({ error: 'chat_off', ...extra }); return; }
    // Same training; only the handoff line changes, because on the web nobody can answer later.
    const bot = { ...ctx.bot, handoff: site ? webHandoffText(ctx.agency, ctx.bot) : pageHandoffText(ctx.bot) };
    // A shop with products (WebListo Pro) answers with its seller; every other page as always.
    const store = site ? null : await (deps.loadStore || loadStore)(svc, ag.id);
    if (!site) {
      const cap = MINI_CHAT_CAP[store ? 'shop' : 'page'];
      const used = await (deps.countReply || countReply)(ag.id);
      if (used > cap) {
        if (used === cap + 1) await (deps.alertOwner || alertOwner)(ag.id, 'Tu empleado de IA llegó a su límite del mes',
          [['Respuestas este mes', String(cap)], ['Mientras tanto', 'Tus clientes te dejan sus datos y siguen viendo tus preguntas frecuentes.']]);
        res.status(503).json({ error: 'chat_cap' }); return;
      }
    }
    let out;
    if (store) {
      const own = b.order ? await orderByToken(svc, b.order, 'buyer') : null;
      out = await (deps.sellerReply || sellerReply)({ ...ctx, bot }, { store, cart: b.cart, order: own && own.agency_id === ag.id ? own : null, history });
    } else out = await (deps.botReply || botReply)({ ...ctx, bot, history, channel: site ? 'web' : 'page' });
    if (out.busy) { res.status(503).json({ error: 'bot_busy', ...extra }); return; }
    res.status(200).json({ reply: out.reply, handoff: !!out.handoff, ...(store ? { products: out.products, add: out.add } : {}), ...extra });
  } catch (err) {
    logDegraded('mini:webchat', err);
    res.status(500).json({ error: 'chat_failed', detail: safeDetail(err), ...extra });
  }
}
