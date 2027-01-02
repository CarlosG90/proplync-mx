/* WebListo · the assistant as a chat on weblisto.app (mini/api/chat.js): only listed pages answer,
   the history is cleaned, a switched-off bot or a busy Groq points to WhatsApp, the web handoff never
   promises a callback, and the prompt says "sitio web". No network: the database and Groq are faked. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { default: handler, cleanHistory, webHandoffText, WEB_CHAT } = await import('../mini/api/chat.js');
const { systemPrompt, enforceRules } = await import('../mini/api/_bot.js');

const res = () => ({ statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });
const svc = (row = { id: 'ag1' }) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }) });
const ACTIVE = { name: 'WebListo', slug: 'weblisto', plan: 'mini', plan_expires_at: new Date(Date.now() + 864e5 * 30).toISOString() };
const ctx = (bot = {}) => async () => ({ agency: ACTIVE, bot: { enabled: true, tone: 'tu', handoff: 'Te escribo luego.', ...bot }, knowledge: 'K', services: [] });
const deps = (over = {}) => ({ enforceRateLimit: async () => false, getServiceClient: () => svc(), loadBotContext: ctx(), ...over });
const post = (body) => ({ method: 'POST', body, headers: {} });

test('cleanHistory: last 12 turns, trimmed, and the last one must be the visitor\'s', () => {
  assert.equal(cleanHistory([]), null);
  assert.equal(cleanHistory([{ role: 'user', body: 'hola' }, { role: 'bot', body: 'hola' }]), null);
  assert.equal(cleanHistory('x'), null);
  const many = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'bot' : 'user', body: 'm' + i })).concat([{ role: 'user', body: '  último  ' }]);
  const h = cleanHistory(many);
  assert.equal(h.length, 12);
  assert.deepEqual(h[h.length - 1], { role: 'user', body: 'último' });
  assert.equal(cleanHistory([{ role: 'admin', body: 'x'.repeat(5000) }])[0].body.length, 1000, 'unknown roles are the visitor, bodies capped');
});

test('webHandoffText points to WhatsApp, in the bot\'s tone, and never promises a callback', () => {
  assert.match(webHandoffText({ name: 'WebListo' }, { tone: 'tu' }), /escríbenos por WhatsApp/i);
  assert.match(webHandoffText({ name: 'WebListo' }, { tone: 'usted' }), /escríbanos por WhatsApp/i);
  assert.doesNotMatch(webHandoffText({ name: 'WebListo' }, { tone: 'tu' }), /le paso|te responde/i);
});

test('a paraphrased web handoff is not appended a second time (real preview reply, 2026-12-23)', () => {
  const bot = { tone: 'tu', handoff: webHandoffText({}, { tone: 'tu' }) };
  const reply = 'No emitimos factura. Si prefieres hablar con una persona, escríbenos por WhatsApp con el botón de abajo.';
  const out = enforceRules({ reply, handoff: true }, { agency: { name: 'WebListo' }, bot, history: [{ role: 'bot', body: 'x' }] });
  assert.equal(out.reply, reply);
  const bare = enforceRules({ reply: 'No emitimos factura.', handoff: true }, { agency: { name: 'WebListo' }, bot, history: [{ role: 'bot', body: 'x' }] });
  assert.ok(bare.reply.endsWith(bot.handoff), 'still appended when the reply lacks it');
});

test('systemPrompt: the web channel says it is the website chat; WhatsApp stays the default', () => {
  assert.match(systemPrompt({ agency: { name: 'X' } }), /asistente automático de WhatsApp de X/);
  assert.match(systemPrompt({ agency: { name: 'X' }, channel: 'web' }), /asistente automático del chat del sitio web de X/);
});

test('chat: only POST, only listed pages', async () => {
  const r1 = res(); await handler({ method: 'GET', headers: {} }, r1, deps());
  assert.equal(r1.statusCode, 405);
  const r2 = res(); await handler(post({ slug: 'otro-negocio', messages: [{ role: 'user', body: 'hola' }] }), r2, deps());
  assert.equal(r2.statusCode, 404);
  const r3 = res(); await handler(post({ slug: '__proto__', messages: [{ role: 'user', body: 'hola' }] }), r3, deps());
  assert.equal(r3.statusCode, 404);
  assert.ok(WEB_CHAT.weblisto && /^\d{8,15}$/.test(WEB_CHAT.weblisto.whatsapp));
});

test('chat: a reply uses the web channel and the web handoff, and returns the WhatsApp link', async () => {
  let seen = null;
  const r = res();
  await handler(post({ slug: 'weblisto', messages: [{ role: 'user', body: '¿Cuánto cuesta?' }] }), r, deps({
    botReply: async (args) => { seen = args; return { reply: 'Cuesta MXN 249.', handoff: false }; }
  }));
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, { reply: 'Cuesta MXN 249.', handoff: false, whatsapp: 'https://wa.me/' + WEB_CHAT.weblisto.whatsapp });
  assert.equal(seen.channel, 'web');
  assert.equal(seen.bot.handoff, webHandoffText(ACTIVE, { tone: 'tu' }), 'the owner\'s WhatsApp handoff is replaced on the web');
  assert.equal(r.headers['Cache-Control'], 'no-store');
});

test('chat: bot off, page unpaid or Groq busy → 503 with the WhatsApp link; the model is not called when off', async () => {
  let called = false;
  const never = async () => { called = true; return { reply: 'x' }; };
  const off = res(); await handler(post({ slug: 'weblisto', messages: [{ role: 'user', body: 'hola' }] }), off, deps({ loadBotContext: ctx({ enabled: false }), botReply: never }));
  assert.equal(off.statusCode, 503); assert.equal(off.body.error, 'chat_off'); assert.ok(off.body.whatsapp);
  const unpaid = res();
  await handler(post({ slug: 'weblisto', messages: [{ role: 'user', body: 'hola' }] }), unpaid, deps({
    loadBotContext: async () => ({ agency: { ...ACTIVE, plan_expires_at: '2020-01-01T00:00:00Z' }, bot: { enabled: true }, knowledge: '', services: [] }), botReply: never }));
  assert.equal(unpaid.statusCode, 503);
  assert.equal(called, false);
  const busy = res(); await handler(post({ slug: 'weblisto', messages: [{ role: 'user', body: 'hola' }] }), busy, deps({ botReply: async () => ({ busy: true }) }));
  assert.equal(busy.statusCode, 503); assert.equal(busy.body.error, 'bot_busy');
});

test('chat: a rate-limited visitor gets nothing more', async () => {
  let called = false;
  const r = res();
  await handler(post({ slug: 'weblisto', messages: [{ role: 'user', body: 'hola' }] }), r, deps({
    enforceRateLimit: async (_q, s) => { s.status(429).json({ error: 'rate_limited' }); return true; },
    botReply: async () => { called = true; return { reply: 'x' }; } }));
  assert.equal(r.statusCode, 429);
  assert.equal(called, false);
});

test('systemPrompt on the web: relate it to their business and point to the button; WhatsApp keeps its own questions', () => {
  const web = systemPrompt({ agency: { name: 'X' }, channel: 'web' }), wa = systemPrompt({ agency: { name: 'X' } });
  assert.match(web, /"Crear mi página"/);
  assert.match(web, /No pidas su nombre, teléfono ni presupuesto/);
  assert.doesNotMatch(web, /pide su nombre/);
  assert.match(wa, /pide su nombre/);
  assert.doesNotMatch(wa, /Crear mi página/);
});

test('webchat.js: never opens by itself, and its written answers match the price on the page', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../mini/js/webchat.js', import.meta.url), 'utf8');
  const page = await readFile(new URL('../mini/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /setTimeout\(\s*open/);
  assert.match(js, /\$99 pesos al mes, \$249 por 3 meses/); assert.match(page, /desde \$99 al mes/);
  assert.match(js, /WL_START/); assert.match(page, /window\.WL_START = /);
});

test('a customer page stops at its monthly cap and the owner is told once; a shop gets more', async () => {
  const { MINI_CHAT_CAP } = await import('../api/_lib/plans.js');
  const row = { id: 'ag1', name: 'X', plan: 'mini', plan_expires_at: ACTIVE.plan_expires_at };
  const run = async (used, store = null) => {
    let mails = 0, asked = 0;
    const r = res();
    await handler(post({ slug: 'un-negocio', messages: [{ role: 'user', body: 'hola' }] }), r, deps({
      getServiceClient: () => svc(row), loadPageChat: async () => ({ mode: 'both', questions: [] }),
      loadStore: async () => store, countReply: async () => used, alertOwner: async () => { mails++; },
      botReply: async () => { asked++; return { reply: 'ok' }; }, sellerReply: async () => { asked++; return { reply: 'ok', products: [], add: [] }; }
    }));
    return [r.statusCode, asked, mails];
  };
  assert.deepEqual(await run(MINI_CHAT_CAP.page), [200, 1, 0]);
  assert.deepEqual(await run(MINI_CHAT_CAP.page + 1), [503, 0, 1]);
  assert.deepEqual(await run(MINI_CHAT_CAP.page + 2), [503, 0, 0]);
  assert.deepEqual(await run(MINI_CHAT_CAP.page + 1, { products: [] }), [200, 1, 0]);
  assert.deepEqual(await run(null), [200, 1, 0]);   // counter unreachable: answer
});
