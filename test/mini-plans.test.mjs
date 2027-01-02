// WebListo's plans, the opening promotion and the renewal notices (api/_lib/plans.js, mini/api/_mercadopago.js,
// mini/api/panel.js checkout, mini/api/_reminders.js): right price and period per plan, promotion once and only
// until its date, money that arrives late still honoured, and never two emails for the same notice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const plans = await import('../api/_lib/plans.js');
const mp = await import('../mini/api/_mercadopago.js');
const { handleCheckout } = await import('../mini/api/panel.js');
const { reminderDue, reminderEmail, sendReminders } = await import('../mini/api/_reminders.js');
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

const AG = '11111111-2222-4333-8444-555555555555';
const DAY = 864e5, NOW = Date.parse('2027-01-10T12:00:00Z');
const inDays = (n, from = NOW) => new Date(from + n * DAY).toISOString();
const res = () => ({ statusCode: 0, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader() {} });

/* An in-memory Supabase with the unique keys of mini_payments and mini_reminders. */
function fakeSvc(db) {
  const UNIQUE = { mini_payments: ['mp_order_id'], mini_reminders: ['agency_id', 'kind', 'expires_on'] };
  return { db, from(table) {
    let op = 'select', row = null; const tests = [];
    const val = (r, c) => (c === 'props->>slug' ? r.props.slug : r[c]);
    const add = (fn) => { tests.push(fn); return b; };
    const run = () => {
      const all = (db[table] ||= []), hit = all.filter((r) => tests.every((t) => t(r)));
      if (op === 'insert') {
        const u = UNIQUE[table];
        if (u && all.some((r) => u.every((c) => r[c] === row[c]))) return { error: { code: '23505' } };
        all.push({ ...row }); return { error: null };
      }
      if (op === 'update') { hit.forEach((r) => Object.assign(r, row)); return { error: null }; }
      if (op === 'delete') { db[table] = all.filter((r) => !hit.includes(r)); return { error: null }; }
      return { data: hit, count: hit.length, error: null };
    };
    const b = {
      select: () => b, order: () => b, limit: () => b,
      eq: (c, v) => add((r) => val(r, c) === v), gt: (c, v) => add((r) => r[c] > v), gte: (c, v) => add((r) => r[c] >= v), lte: (c, v) => add((r) => r[c] <= v),
      insert(r) { op = 'insert'; row = r; return b; }, update(p) { op = 'update'; row = p; return b; }, delete() { op = 'delete'; return b; },
      maybeSingle: async () => ({ data: run().data[0] || null, error: null }),
      then: (ok, ko) => Promise.resolve(run()).then(ok, ko)
    };
    return b;
  } };
}
const agency = (over = {}) => ({ id: AG, name: 'QA', slug: 'qa', plan: 'mini', plan_expires_at: null, crm_until: null, ...over });
const order = (product, amount, id = 'ORD1') => ({ id, status: 'processed', currency: 'MXN', total_amount: amount, total_paid_amount: amount, external_reference: `mini_${AG}_${product}` });

test('each plan: exact price, its own days, and the client list only where it is included', async () => {
  for (const [product, amount, days, crm] of [['starter', '49.00', 30, true], ['page', '249.00', 90, false], ['page_year', '799.00', 365, false], ['negocio', '499.00', 90, true], ['page_month', '99.00', 30, false], ['negocio_month', '199.00', 30, true]]) {
    const built = mp.buildOrder({ agency: { id: AG }, product, email: 'a@b.co', site: 'https://s' });
    assert.equal(built.total_amount, amount, product);
    assert.match(built.external_reference, /^[A-Za-z0-9_-]{1,64}$/);
    assert.deepEqual(mp.parseReference(built.external_reference), { agencyId: AG, product });
    const svc = fakeSvc({ agencies: [agency()], listings: [{ agency_id: AG, status: 'draft' }] });
    const o = order(product, amount), checked = mp.checkOrder(o);
    assert.equal(checked.ok, true, product);
    await mp.applyOrder(svc, o, checked, NOW);
    assert.equal(svc.db.agencies[0].plan_expires_at, inDays(days), product);
    assert.equal(svc.db.agencies[0].crm_until, crm ? inDays(days) : null, product);
    assert.equal(svc.db.listings[0].status, 'published');
  }
});

test('a cheap plan cannot pay for a dearer one', () => {
  assert.equal(mp.checkOrder(order('negocio', '49.00')).reason, 'wrong_amount');
  assert.equal(mp.checkOrder(order('page_year', '249.00')).reason, 'wrong_amount');
});

test('renewing early keeps the days already paid', async () => {
  const svc = fakeSvc({ agencies: [agency({ plan_expires_at: inDays(5), crm_until: inDays(5) })] });
  const o = order('negocio', '499.00');
  await mp.applyOrder(svc, o, mp.checkOrder(o), NOW);
  assert.equal(svc.db.agencies[0].plan_expires_at, inDays(95));
  assert.equal(svc.db.agencies[0].crm_until, inDays(95));
});

async function checkout(product, ag, now = NOW) {
  const r = res();
  await handleCheckout({ method: 'POST', body: { product }, headers: {} }, r, { now, env: { MERCADOPAGO_ACCESS_TOKEN: 't' }, enforceRateLimit: async () => false,
    requireAgencyUser: async () => ({ agencyId: AG, user: { email: 'a@b.co' } }), getServiceClient: () => fakeSvc({ agencies: [ag] }), createCheckout: async () => ({ url: 'https://mp' }) });
  return r;
}
test('promotion: new pages only, once, until its date; the old add-on is no longer sold', async () => {
  const end = Date.parse(plans.MINI_PROMO_ENDS);
  assert.equal((await checkout('starter', agency())).statusCode, 200);
  assert.equal((await checkout('starter', agency(), end - 1)).statusCode, 200);
  assert.equal((await checkout('starter', agency(), end)).body.error, 'promo_ended');
  assert.equal((await checkout('starter', agency({ plan_expires_at: inDays(20) }))).body.error, 'promo_used');
  assert.equal((await checkout('starter', agency({ plan_expires_at: inDays(-20) }))).body.error, 'promo_used', 'a lapsed page is not new');
  assert.equal((await checkout('negocio', agency({ plan_expires_at: inDays(20) }))).statusCode, 200);
  assert.equal((await checkout('crm', agency())).statusCode, 400);
  assert.equal((await checkout('constructor', agency())).statusCode, 400);
});

test('an OXXO payment that arrives after the promotion ended is still applied', async () => {
  const svc = fakeSvc({ agencies: [agency()] }), late = Date.parse(plans.MINI_PROMO_ENDS) + 3 * DAY, o = order('starter', '49.00');
  assert.equal((await mp.applyOrder(svc, o, mp.checkOrder(o), late)).applied, true);
  assert.equal(svc.db.agencies[0].plan_expires_at, inDays(30, late));
});

test('the pages quote the same prices and date as plans.js', () => {
  const MINI_PAY = new Function(read('mini/js/pay-config.js') + ';return MINI_PAY;')();
  const sold = Object.fromEntries(Object.entries(plans.MINI_PLANS).filter(([, p]) => p.sold).map(([k, p]) => [k, p.amount]));
  assert.deepEqual(MINI_PAY.plans, sold);
  assert.deepEqual(new Function('return ' + /var PRICES = (\{[^}]*\})/.exec(read('mini/js/meta-pixel.js'))[1])(), sold);
  assert.equal(MINI_PAY.promoEnds, plans.MINI_PROMO_ENDS);
  for (const f of ['mini/index.html', 'mini/js/webchat.js']) assert.ok(read(f).includes(`Date.parse('${plans.MINI_PROMO_ENDS}')`), f);
  for (const f of ['mini/index.html', 'mini/js/webchat.js', 'mini/terminos.html']) for (const n of Object.values(sold)) assert.match(read(f), new RegExp(`(\\$|MXN )${n}\\b`), `${f} ${n}`);
  const sql = read('supabase/035_mini_products.sql'); // the latest mini_payments product list
  for (const k of Object.keys(plans.MINI_PLANS)) assert.ok(sql.includes(`'${k}'`), k);
});

test('reminder windows: 10 days, 3 days, just ended; nothing outside', () => {
  for (const [d, kind] of [[11, null], [10, 'd10'], [4, 'd10'], [3, 'd3'], [0.5, 'd3'], [0, 'd0'], [-2, 'd0'], [-3, null], [-40, null]]) assert.equal(reminderDue(inDays(d), NOW), kind, String(d));
  assert.equal(reminderDue(null, NOW), null);
});

test('reminder email: real numbers, no visits means no number, names are escaped', () => {
  const a = agency({ name: 'Uñas <b>Lú</b>', plan_expires_at: inDays(9) });
  const m = reminderEmail({ agency: a, kind: 'd10', visits: 64, bookings: 1 });
  assert.match(m.text, /64 visitas y 1 solicitud de cita\./);
  assert.match(m.text, /No hacemos ningún cargo automático/);
  assert.ok(!m.html.includes('<b>Lú'));
  const none = reminderEmail({ agency: a, kind: 'd10', visits: 0, bookings: 0 });
  assert.ok(!/visita/.test(none.text)); assert.match(none.text, /weblisto\.app\/qa/);
  assert.match(reminderEmail({ agency: a, kind: 'd0', visits: 1, bookings: 0 }).subject, /en pausa/);
});

test('sendReminders: one email per notice however often it runs; a failed send is retried; other plans are left alone', async () => {
  const svc = fakeSvc({
    agencies: [agency({ plan_expires_at: inDays(9) }), agency({ id: 'b', slug: 'b', plan_expires_at: inDays(60) }), agency({ id: 'c', slug: 'c', plan: 'pro', plan_expires_at: inDays(2) })],
    events: ['s1', 's1', 's2'].map((session) => ({ name: 'mini_page_view', session, props: { slug: 'qa' }, created_at: inDays(-1) })),
    mini_appointments: [{ id: 1, agency_id: AG, source: 'page', created_at: inDays(-2) }]
  });
  const mail = [], send = async (m) => { mail.push(m); return { sent: true }; };
  assert.deepEqual(await sendReminders(svc, { now: NOW, send: async () => ({ sent: false }) }), { due: 1, sent: 0, already: 0, failed: 1 });
  assert.deepEqual(await sendReminders(svc, { now: NOW, send }), { due: 1, sent: 1, already: 0, failed: 0 });
  assert.deepEqual(await sendReminders(svc, { now: NOW + DAY, send }), { due: 1, sent: 0, already: 1, failed: 0 });
  assert.equal(mail.length, 1);
  assert.equal(mail[0].agencyId, AG);
  assert.match(mail[0].text, /2 visitas y 1 solicitud de cita/);
  assert.equal((await sendReminders(svc, { now: NOW + 7 * DAY, send })).sent, 1, 'the 3-day notice is a different one');
});

test('the reminder job is schedule-only', () => {
  const v = JSON.parse(read('mini/vercel.json'));
  assert.deepEqual(v.functions['api/remind.js'].experimentalTriggers, [{ type: 'schedule/v1beta' }]);
  assert.equal(v.schedules['renewal-notices'].function, 'api/remind');
});

test('the landing quotes the monthly price and what the longer plans save', () => {
  const page = read('mini/index.html'), P = plans.MINI_PLANS;
  for (const n of [P.page_month.amount, P.negocio_month.amount]) assert.match(page, new RegExp(`<b>\\$${n}</b> <span data-es="al mes"`));
  for (const n of [P.page_month.amount * 3 - P.page.amount, P.page_month.amount * 12 - P.page_year.amount, P.negocio_month.amount * 3 - P.negocio.amount]) {
    assert.match(page, new RegExp(`ahorras \\$${n}`)); assert.match(page, new RegExp(`save MXN ${n}`));
  }
});

test('each niche ad link borrows a real template and speaks both languages', () => {
  const src = read('mini/index.html').match(/var NICHE = (\{[\s\S]*?\n  \});/)[1];
  const shared = ['x', 'y'];
  const niches = new Function('PRICES', 'BOOKS', 'LINK', 'return ' + src)(shared, shared, shared);
  assert.deepEqual(Object.keys(niches).sort(), ['barberia', 'entrenador', 'fisioterapia']);
  for (const [key, n] of Object.entries(niches)) {
    assert.ok(['professional', 'trades', 'beauty', 'commerce', 'general'].includes(n.type), key);
    // three ticks under the shared headline, each [es, en]; PRICES/BOOKS/LINK are the shared ones
    assert.equal(n.hero.length, 3, key);
    assert.ok(n.hero.every(([es, en]) => es && en), key);
    assert.ok(n.services.length >= 3 && n.services.every(([es, en]) => es && en), key);
    assert.equal(n.demo[1].length, 3, key);
  }
});

test('a monthly page skips the 10-day notice but still gets the 3-day one', async () => {
  const run = async (days, product) => {
    const svc = fakeSvc({ agencies: [agency({ plan_expires_at: inDays(days) })], mini_payments: [{ agency_id: AG, product }] });
    let sent = 0;
    await sendReminders(svc, { now: NOW, send: async () => { sent++; return { sent: true }; } });
    return sent;
  };
  assert.equal(await run(9, 'page_month'), 0);
  assert.equal(await run(2, 'page_month'), 1);
  assert.equal(await run(9, 'negocio'), 1);
});

test('Tienda: paying turns on page, client list and shop, once; a wrong amount turns on nothing', async () => {
  const svc = fakeSvc({ agencies: [agency({ plan_expires_at: inDays(200) })], listings: [] });
  const o = order('pro_month', '349.00'), checked = mp.checkOrder(o);
  assert.equal(checked.ok, true);
  assert.equal((await mp.applyOrder(svc, o, checked, NOW)).applied, true);
  assert.equal((await mp.applyOrder(svc, o, checked, NOW)).duplicate, true);
  const a = svc.db.agencies[0];
  assert.deepEqual([a.plan_expires_at, a.crm_until, a.pro_until], [inDays(230), inDays(30), inDays(30)]);
  assert.equal(mp.checkOrder(order('pro_month', '199.00')).reason, 'wrong_amount');
  assert.equal((await checkout('pro_month', agency())).statusCode, 200);
  // Another plan never touches the shop.
  const n = order('negocio', '499.00', 'ORD2');
  await mp.applyOrder(svc, n, mp.checkOrder(n), NOW);
  assert.equal(svc.db.agencies[0].pro_until, inDays(30));
});

test('a shop ending with its page gets one notice; ending alone it gets its own', async () => {
  const run = async (over) => {
    const svc = fakeSvc({ agencies: [agency(over)], mini_payments: [{ agency_id: AG, product: 'pro_month' }] }), mail = [];
    await sendReminders(svc, { now: NOW, send: async (m) => { mail.push(m); return { sent: true }; } });
    return mail;
  };
  const both = await run({ plan_expires_at: inDays(2), pro_until: inDays(2) });
  assert.equal(both.length, 1);
  assert.match(both[0].text, /Tu tienda termina con tu página[\s\S]*\$349[\s\S]*pay=tienda/);
  const alone = await run({ plan_expires_at: inDays(200), pro_until: inDays(2) });
  assert.equal(alone.length, 1);
  assert.match(alone[0].subject, /Tu tienda está activa/);
  assert.equal((await run({ plan_expires_at: inDays(200), pro_until: inDays(-1) }))[0].subject, 'Tu tienda está en pausa');
  assert.match(read('supabase/038_mini_shop_reminders.sql'), /'pro_d3', 'pro_d0'/);
});

test('the landing offers the agent and the shop, and no longer says the first month includes everything', () => {
  const page = read('mini/index.html');
  // the AI employee and the shop come right under the hero, and every price card leads with the employee
  assert.match(page, /id="agente"[\s\S]*id="tienda"[\s\S]*\$349 al mes[\s\S]*id="que-hace"[\s\S]*id="precios"/);
  assert.match(page, />Con un <em>empleado de IA<\/em> que vende por ti 24\/7<\/h1>/);
  const cards = page.slice(page.indexOf('id="precios"')).split('<ul class="mn-feats">').slice(1);
  assert.equal(cards.length, 4);
  for (const c of cards) assert.match(c.split('</li>')[0], /Empleado de IA 24\/7/);
  // the FAQ quotes the caps the server applies
  assert.ok(page.includes(`Hasta ${plans.MINI_CHAT_CAP.page} respuestas al mes, y ${plans.MINI_CHAT_CAP.shop.toLocaleString('en-US')} con el plan Tienda`));
  assert.doesNotMatch(page + read('mini/js/webchat.js') + read('mini/panel.html'), /todo incluido|everything included/i);
});

test('the landing phone stories add up and never borrow the calendar\'s closed-day class', () => {
  const page = read('mini/index.html'), motion = read('mini/js/landing-motion.js');
  assert.match(page, /<script src="\/js\/landing-motion\.js[^"]*" defer>/);
  assert.match(motion, /prefers-reduced-motion/);
  assert.ok(!motion.includes("toggle('off'"));
  for (const total of ['$450', '$630', '$660', 'Pedido nuevo: $660']) assert.ok(page.includes(total), total);
  assert.equal(450 + 180 + 30, 660);
  assert.match(page, /card\.querySelector\('div'\)\.hidden = shop/);
});
