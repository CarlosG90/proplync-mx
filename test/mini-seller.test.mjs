/* WebListo Pro, stage 3: the selling assistant. No model is called: these are the checks around whatever it says. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
const { findProducts, findZone, sellerContext, sellerReply, unsafeClaim, resolveRefs, cartLines } = await import('../mini/api/_seller.js');
const { systemPrompt, parseBotReply } = await import('../mini/api/_bot.js');
const chat = (await import('../mini/api/chat.js')).default;

const products = [
  { id: 'a', name: 'Croquetas adulto', variant: '10 kg', price: 450, out: false, left: 3 }, { id: 'b', name: 'Croquetas adulto', variant: '20 kg', price: 820, out: true, left: null },
  { id: 'c', name: 'Croquetas cachorro', variant: '4 kg', price: 260, out: false, left: null }, { id: 'd', name: 'Correa reforzada', variant: null, price: 180.5, out: false, left: null },
  { id: 'e', name: 'Champú', variant: '500 ml', price: 95, description: 'Para perro', out: false, left: null }];
const shop = { delivery: true, pickup: true, min: 200, pay: ['cash', 'transfer'], days: [1], from: '09:00', to: '19:00', eta: null, pickup_address: 'Av. 1', zones: [{ id: 'z', name: 'Centro', fee: 30 }, { id: 'y', name: 'Centro Norte', fee: 45 }] };
const store = { products, shop }, user = (body) => [{ role: 'user', body }];
const base = { agency: { name: 'La Huella' }, bot: { tone: 'tu', handoff: 'Déjanos tus datos.' }, knowledge: 'NEGOCIO: La Huella. Tel 238 111 2233. 10% de descuento en efectivo los martes.', services: [] };
const say = (history, model, extra = {}) => sellerReply(base, { store, cart: [], order: null, history, ...extra }, { groqChat: async (b) => { say.prompt = b.messages[0].content; return { choices: [{ message: { content: JSON.stringify({ handoff: false, service: null, ...model }) } }] }; } });

test('search: accents, plurals and sizes; sold-out ones still appear, marked', () => {
  const ids = (q) => findProducts(products, q).products.map((p) => p.id);
  assert.equal(ids('¿Tienen CROQUETA de 10 kilos?')[0], 'a');
  assert.equal(ids('croquetas de 20kg')[0] === 'b' || ids('croquetas de 20 kg')[0] === 'b', true);
  assert.deepEqual(ids('una correa'), ['d']); assert.deepEqual(ids('shampoo champu'), ['e']);
  const none = findProducts(products, 'pecera'); assert.equal(none.matched, false); assert.ok(!none.products.some((p) => p.out));
});

test('the delivery fee is looked up, longest name first, never guessed', () => {
  assert.equal(findZone(shop.zones, 'vivo en céntro norte').id, 'y'); assert.equal(findZone(shop.zones, 'Centro, calle 3').id, 'z'); assert.equal(findZone(shop.zones, 'centroamérica'), null);
  const c = sellerContext({ store, cart: [{ id: 'a', qty: 2 }], history: user('soy del centro') });
  assert.match(c.text, /Subtotal \$900/); assert.match(c.text, /ENVÍO a Centro: \$30.*Total con envío: \$930/);
  assert.match(sellerContext({ store, history: user('soy de Juárez') }).text, /no hay entrega ahí: marca handoff/);
});

test('the cart a browser sends is only ids and sane quantities', () => {
  assert.deepEqual(cartLines(products, [{ id: 'a', qty: 1, price: 1 }, { id: 'a', qty: 5 }, { id: 'b', qty: 1 }, { id: 'x', qty: 1 }, { id: 'c', qty: -1 }, { id: 'd', qty: 1.5 }]).map((l) => [l.p.id, l.qty]), [['a', 1]]);
  assert.deepEqual(cartLines(products, 'x'), []);
});

test('cards and cart come from the catalog: made-up, sold-out or too many are dropped', async () => {
  const r = await say(user('croquetas de 10 kg'), { reply: 'Las de 10 kg cuestan $450.', show: ['P1', 'P99', 'Croquetas', 'P1'], add: [{ ref: 'P1', qty: 2 }, { ref: 'P1', qty: 1 }, { ref: 'P77', qty: 1 }] });
  assert.deepEqual(r.products.map((p) => p.id), ['a']); assert.deepEqual(r.add, [{ id: 'a', qty: 2 }]);
  const c = sellerContext({ store, cart: [{ id: 'a', qty: 2 }], history: user('croquetas') }), ref = (id) => 'P' + (c.refs.findIndex((p) => p.id === id) + 1);
  assert.deepEqual(resolveRefs({ add: [{ ref: ref('b'), qty: 1 }, { ref: ref('a'), qty: 2 }, { ref: ref('c'), qty: 0 }, { ref: ref('c'), qty: 500 }] }, c).add, []);
  assert.deepEqual(resolveRefs({ add: [{ ref: ref('c'), qty: 1 }] }, sellerContext({ store: { products }, history: user('croquetas') })).add, [], 'a shop that takes no orders has no cart');
});

test('an invented price, discount or payment never reaches the buyer', async () => {
  for (const reply of ['Te las dejo en $300.', 'Son 399 pesos nada más.', 'Te hago 50% de descuento.', 'Hoy hay 15 por ciento menos.', 'Listo, tu pago fue recibido.', 'Tu transferencia ya está confirmada, gracias.', 'Cuestan MXN 1.', 'Con envío serían $999.99']) {
    const r = await say(user('croquetas de 10 kg más baratas'), { reply, show: ['P1'], add: [{ ref: 'P1', qty: 1 }] });
    assert.ok(!r.reply.includes(reply), reply); assert.equal(r.handoff, true); assert.deepEqual(r.add, []); assert.ok(r.products.length);
  }
  for (const reply of ['La de 10 kg cuesta $450.', 'Dos bolsas son $900.', 'El champú cuesta $95 y la correa $180.50.', 'Los martes hay 10% de descuento en efectivo.', 'El negocio revisa tu transferencia; aún no está confirmada.', 'Con $1,350 llevas tres.']) {
    assert.ok((await say(user('croquetas, correa y champú'), { reply })).reply.includes(reply), reply);
  }
});

test('the order status comes from its record', async () => {
  const order = { number: 7, status: 'on_way', total: 480, paid_at: '2027-01-01' };
  await say(user('¿cómo va mi pedido?'), { reply: 'Va en camino.' }, { order });
  assert.match(say.prompt, /PEDIDO 7 DE ESTE CLIENTE: en camino\. Total \$480\. Pago: confirmado/);
  assert.equal(unsafeClaim('Tu pago está confirmado.', '', { refs: [], text: 'Pago: confirmado.' }), null);
});

test('without products the assistant is the same as before', () => {
  const p = systemPrompt({ agency: { name: 'X' }, bot: {}, knowledge: 'K', channel: 'page' });
  assert.ok(!/show|VENTAS|"add"/.test(p));
  assert.deepEqual(Object.keys(parseBotReply('{"reply":"hola","handoff":false}')), ['reply', 'handoff', 'service']);
});

test('chat endpoint: a shop gets the seller with its cart; other pages the usual assistant', async () => {
  const agency = { id: 'A', name: 'X', plan: 'mini', plan_expires_at: '2099-01-01' };
  const svc = { from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: agency, error: null }) }; return q; } };
  const run = async (loaded, body = {}) => {
    const res = { status(c) { this.c = c; return this; }, json(b) { this.b = b; }, setHeader() {} }; let got = null;
    await chat({ method: 'POST', body: { slug: 'x', messages: user('hola'), cart: [{ id: 'a', qty: 1 }], ...body } }, res, { enforceRateLimit: async () => false, getServiceClient: () => svc, loadPageChat: async () => ({ mode: 'both' }), loadStore: async () => loaded,
      loadBotContext: async () => ({ ...base, agency }), botReply: async () => ({ reply: 'normal', handoff: false }), sellerReply: async (c, x) => { got = x; return { reply: 'venta', handoff: false, products: [products[0]], add: [] }; } });
    return [res, got];
  };
  const [a, got] = await run(store); assert.equal(a.b.reply, 'venta'); assert.deepEqual(got.cart, [{ id: 'a', qty: 1 }]); assert.equal(a.b.products[0].id, 'a');
  const [b] = await run(null); assert.equal(b.b.reply, 'normal'); assert.ok(!('products' in b.b));
  assert.equal((await run(store, { order: 'x.y' }))[1].order, null);
});

test('the words match the cart: short stock and price questions (live test, 2027-01-01)', async () => {
  const c = sellerContext({ store, history: user('agrega cinco croquetas de 10 kg') }), ref = 'P' + (c.refs.findIndex((p) => p.id === 'a') + 1);
  const over = await say(user('agrega cinco croquetas de 10 kg'), { reply: 'Se añaden 5 al carrito.', add: [{ ref, qty: 5 }] });
  assert.deepEqual(over.add, []); assert.match(over.reply, /solo quedan 3/); assert.ok(!/añaden/.test(over.reply));
  const none = await say(user('agrega cinco croquetas de 10 kg'), { reply: 'Se añaden 5 al carrito.' });
  assert.match(none.reply, /Todavía no hay nada nuevo/);
  const asked = await say(user('¿cuánto es dos croquetas de 10 kg?'), { reply: 'Serían $900. ¿Las agrego?', add: [{ ref, qty: 2 }] });
  assert.deepEqual(asked.add, []); assert.match(asked.reply, /\$900/);
  const both = await say(user('agrega dos croquetas de 10 kg, ¿cuánto es?'), { reply: 'Agrego dos: $900.', add: [{ ref, qty: 2 }] });
  assert.deepEqual(both.add, [{ id: 'a', qty: 2 }]);
});

test('an English question gets English instructions and greeting', async () => {
  const { enforceRules } = await import('../mini/api/_bot.js');
  assert.match(sellerContext({ store, history: user('Do you deliver? I need dog food') }).text, /en inglés/);
  assert.ok(!/en inglés/.test(sellerContext({ store, history: user('¿Hacen envíos? ok') }).text));
  assert.equal(enforceRules({ reply: 'Hello! Yes, we deliver.' }, { agency: { name: 'X' }, history: user('Do you deliver?') }).reply, "Hi, I'm the automated assistant of X. Yes, we deliver.");
});

test('product references never show in the words', async () => {
  const r = await say(user('croquetas de 10 kg'), { reply: 'Tenemos las de 10 kg (P1) y cachorro (P2, P3).' });
  assert.ok(r.reply.endsWith('Tenemos las de 10 kg y cachorro.'), r.reply);
});
