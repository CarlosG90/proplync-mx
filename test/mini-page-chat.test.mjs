/* WebListo · the chat on a customer's page (supabase/032): who gets it, the hidden number, leaving details,
   and the owner's alert. Database faked, no network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const P = await import('../mini/api/_pagechat.js');
const { buildModel } = await import('../mini/api/_page-model.js');
const { default: chat } = await import('../mini/api/chat.js');
const { numberHidden } = await import('../api/_lib/number-hidden.js');

const FUTURE = new Date(Date.now() + 9 * 86400000).toISOString();
const AGENCY = { id: 'a1', slug: 'corte', name: 'Corte', plan: 'mini', plan_expires_at: FUTURE, whatsapp_number: '+5212380000000', phone: '2380000000' };

test('pageChat: off by default; only answered questions, at most 10', () => {
  assert.equal(P.pageChat(null), null);
  assert.equal(P.pageChat({ contact_mode: 'whatsapp', faq: [{ q: 'a', a: 'b' }] }), null);
  const faq = [{ q: 'sin respuesta', a: '' }, ...Array.from({ length: 12 }, (_, i) => ({ q: 'q' + i, a: 'a' + i }))];
  const c = P.pageChat({ contact_mode: 'both', faq });
  assert.equal(c.questions.length, 10);
  assert.equal(c.questions[0].q, 'q0');
});

test('chat only: the number is not in the page data at all', () => {
  const hidden = buildModel(AGENCY, [], Date.now(), { chat: { mode: 'chat', questions: [] } });
  assert.equal(JSON.stringify(hidden).includes('2380000000'), false);
  const both = buildModel(AGENCY, [], Date.now(), { chat: { mode: 'both', questions: [] } });
  assert.equal(both.agency.whatsapp_number, AGENCY.whatsapp_number);
  assert.equal('chat' in buildModel(AGENCY, []), false);
});

test('cleanInquiry: needs a name, a usable phone or email, and a question', () => {
  assert.equal(P.cleanInquiry({ name: 'Ana', contact: '238 123 4567', question: '¿Hay?' }).inquiry.contact, '238 123 4567');
  assert.ok(P.cleanInquiry({ name: 'Ana', contact: 'ana@x.mx', question: 'q' }).inquiry);
  assert.equal(P.cleanInquiry({ contact: 'ana@x.mx', question: 'q' }).error, 'missing_name');
  assert.equal(P.cleanInquiry({ name: 'Ana', contact: '123', question: 'q' }).error, 'invalid_contact');
  assert.equal(P.cleanInquiry({ name: 'Ana', contact: 'ana@x.mx' }).error, 'missing_question');
});

function fakeDb(inserted) {
  return { from: (table) => ({
    select: (_c, opts) => ({ eq: () => opts && opts.count ? { gte: async () => ({ count: 1 }) } : { maybeSingle: async () => ({ data: AGENCY }) } }),
    insert: async (row) => { inserted.push({ table, row }); return {}; }
  }) };
}
async function call(body, deps) {
  const res = { code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await chat({ method: 'POST', body, headers: {} }, res, { enforceRateLimit: async () => false, ...deps });
  return res;
}

test('public chat: a page without the chat does not answer', async () => {
  const r = await call({ slug: 'corte', messages: [{ role: 'user', body: 'hola' }] },
    { getServiceClient: () => fakeDb([]), loadPageChat: async () => null });
  assert.equal(r.code, 404);
});

test('public chat: details are saved, the owner is emailed, and no number comes back', async () => {
  const inserted = [], mails = [];
  const r = await call({ slug: 'corte', inquiry: { name: 'Ana', contact: '2381234567', question: '¿Atienden hoy?' } },
    { getServiceClient: () => fakeDb(inserted), loadPageChat: async () => ({ mode: 'chat', questions: [] }), alertOwner: async (...a) => mails.push(a) });
  assert.equal(r.code, 201);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(inserted[0].table, 'mini_inquiries');
  assert.equal(inserted[0].row.agency_id, 'a1');
  assert.equal(mails.length, 1);
});

test('public chat: uses the page rules even with the WhatsApp switch off', async () => {
  let seen;
  const r = await call({ slug: 'corte', messages: [{ role: 'user', body: '¿precio?' }] }, {
    getServiceClient: () => fakeDb([]), loadPageChat: async () => ({ mode: 'both', questions: [] }),
    loadBotContext: async () => ({ agency: AGENCY, bot: { enabled: false, tone: 'tu' }, knowledge: '' }),
    botReply: async (ctx) => { seen = ctx; return { reply: 'ok', handoff: true }; }
  });
  assert.equal(r.code, 200);
  assert.equal(seen.channel, 'page');
  assert.match(seen.bot.handoff, /datos aquí abajo/);
  assert.equal(r.body.whatsapp, undefined);
});

test('PropLync routes hide the number of a "chat only" page, and only that', async () => {
  const db = (mode, error) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { contact_mode: mode }, error }) }) }) }) });
  assert.equal(await numberHidden(db('chat'), 'a1', 'mini'), true);
  assert.equal(await numberHidden(db('both'), 'a1', 'mini'), false);
  assert.equal(await numberHidden(db('chat'), 'a1', 'pro'), false);
  assert.equal(await numberHidden(db(null, { message: 'column does not exist' }), 'a1', 'mini'), false);
});

test('alert email escapes what the visitor typed', () => {
  const m = P.alertEmail({ subject: 's', rows: [['Pregunta', '<img onerror=x>']] });
  assert.equal(m.html.includes('<img'), false);
});

test('booking alert: the email carries a WhatsApp reply to the client (10 digits gets Mexico\'s code)', async () => {
  const { replyToClient } = await import('../mini/api/agenda.js');
  const a = replyToClient({ client_name: 'Ana', client_phone: '998 123 4567', date: '2027-01-04', time: '10:00' }, 'Studio');
  assert.match(a.url, /^https:\/\/wa\.me\/529981234567\?text=Hola%20Ana/);
  const mail = P.alertEmail({ subject: 's', rows: [], action: a });
  assert.ok(mail.html.includes('Responder por WhatsApp') && mail.text.includes(a.url));
});
