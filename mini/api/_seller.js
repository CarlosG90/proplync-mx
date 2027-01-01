/**
 * WebListo Pro · the selling assistant
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Stage 3 of WebListo Pro: the page's chat finds products, puts them in the cart,
 * quotes the delivery and says how an order is going.
 *
 * WHY THE CODE DOES THE WORK AND THE MODEL TALKS
 * Before the model is asked, the server reads the catalog, the cart, the delivery
 * fee and the order, and writes them down (sellerContext). The model answers with
 * words and with references to those products (P1, P2…). It can't name a product
 * that isn't there: a reference that doesn't exist is dropped, and names, prices
 * and "sold out" on the cards come from the database.
 *
 * WHY EVERY AMOUNT IN THE ANSWER IS CHECKED
 * A model can still write "te lo dejo en $300". Any amount or percentage that isn't
 * in what the server wrote (or a product's price times a quantity) means the whole
 * answer is thrown away and replaced by a safe one. The same for claims about
 * payments, which only the order's record can confirm.
 * -----------------------------------------------------------------------------
 */
import { plain } from './_delivery.js';
import { botReply, inEnglish } from './_bot.js';

const SHOW = 8, MAX_QTY = 20;
const money = (n) => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const STOP = new Set(['para', 'por', 'con', 'una', 'uno', 'unos', 'unas', 'los', 'las', 'del', 'que', 'tienen', 'tiene', 'tienes', 'hay', 'quiero', 'quisiera', 'busco', 'necesito', 'algo', 'mas', 'como',
  'cuanto', 'cuesta', 'cuestan', 'precio', 'vale', 'venden', 'vendes', 'dame', 'agrega', 'agregar', 'pon', 'ponme', 'favor', 'hola', 'buenas', 'tardes', 'dias', 'the', 'and', 'have', 'want', 'you', 'how', 'much', 'esta', 'ese', 'esa', 'otro', 'otra']);
const stem = (w) => (w.length > 4 ? w.replace(/(es|s)$/, '') : w);
const words = (s) => plain(s).split(' ').filter((w) => (w.length > 2 || /^\d+$/.test(w)) && !STOP.has(w)).map(stem);

/** The products closest to what was asked, best first; when nothing matches, the first ones on the page. Pure. */
export function findProducts(products, text, limit = SHOW) {
  const want = [...new Set(words(text))];
  const scored = products.map((p, i) => {
    const name = words(`${p.name} ${p.variant || ''}`), rest = words(p.description || '');
    let score = 0;
    for (const w of want) {
      if (name.includes(w)) score += /^\d+$/.test(w) ? 2 : 4;
      else if (w.length > 3 && name.some((n) => n.startsWith(w) || (n.length > 3 && w.startsWith(n)))) score += 3;
      else if (rest.includes(w)) score += 1;
    }
    return { p, i, score };
  });
  const hits = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.p.out - b.p.out || a.i - b.i);
  return { matched: hits.length > 0, products: (hits.length ? hits : scored.filter((x) => !x.p.out)).slice(0, limit).map((x) => x.p) };
}

/** The colonia the visitor named, if the shop delivers there; the longest name wins ("Centro Norte" over "Centro"). Pure. */
export function findZone(zones, text) {
  const said = ` ${plain(text)} `;
  return zones.filter((z) => said.includes(` ${plain(z.name)} `)).sort((a, b) => b.name.length - a.name.length)[0] || null;
}

const STATUS = { pending_payment: 'esperando el pago en línea', new: 'recibido, falta que el negocio lo acepte', accepted: 'aceptado, en preparación', ready: 'listo para recoger',
  on_way: 'en camino', delivered: 'entregado', cancelled: 'cancelado', expired: 'vencido: no se completó el pago' };

/** The cart the browser sent → real lines: unknown products and odd quantities are dropped. Pure. */
export function cartLines(products, cart) {
  const by = new Map(products.map((p) => [p.id, p])), out = [];
  for (const x of Array.isArray(cart) ? cart.slice(0, 60) : []) {
    const p = x && by.get(x.id);
    if (p && !p.out && Number.isInteger(x.qty) && x.qty > 0 && x.qty < 100 && !out.some((l) => l.p === p)) out.push({ p, qty: x.qty });
  }
  return out;
}

/** What the model may use, in words, and the products behind each reference. Pure. */
export function sellerContext({ store, cart = [], history = [], order = null }) {
  const { products, shop } = store;
  const asked = history.filter((m) => m.role !== 'bot').slice(-3).map((m) => m.body);
  const last = asked[asked.length - 1] || '';
  const now = findProducts(products, last), before = findProducts(products, asked.join(' '));
  const lines = cartLines(products, cart);
  // What was just asked, then what the talk is about ("sí, dos" names nothing), then the cart.
  const refs = [...new Set([...(now.matched ? now.products : []), ...before.products, ...lines.map((l) => l.p)])].slice(0, 14);
  const label = (p) => `${p.name}${p.variant ? ' ' + p.variant : ''}`;
  const t = ['PRODUCTOS (los más parecidos a lo que pide; son los únicos que puedes ofrecer):'];
  refs.forEach((p, i) => t.push(`P${i + 1}: ${label(p)} · ${money(p.price)} · ${p.out ? 'AGOTADO' : p.left ? `quedan ${p.left}` : 'disponible'}${p.description ? ' · ' + p.description.slice(0, 160) : ''}`));
  if (!now.matched && !before.matched) t.push('(Nada coincide con sus palabras: dilo con naturalidad y ofrece ver estos o pregunta qué busca.)');
  if (products.length > refs.length) t.push(`En la página hay ${products.length} productos en total, con buscador.`);
  const sub = lines.reduce((s, l) => s + Math.round(l.p.price * 100) * l.qty, 0) / 100;
  if (shop) {
    t.push('', lines.length ? `CARRITO: ${lines.map((l) => `${l.qty} × ${label(l.p)} = ${money(l.p.price * l.qty)}`).join('; ')}. Subtotal ${money(sub)}.` : 'CARRITO: vacío.');
    if (shop.min) t.push(`Pedido mínimo: ${money(shop.min)}.`);
    if (shop.delivery) {
      const z = findZone(shop.zones, asked.join(' . '));
      t.push(`Entrega a domicilio${shop.eta ? ' (' + shop.eta + ')' : ''}, de ${shop.from} a ${shop.to}. El envío depende de la colonia.`);
      if (z) t.push(`ENVÍO a ${z.name}: ${Number(z.fee) ? money(z.fee) : 'gratis'}.${lines.length ? ` Total con envío: ${money(sub + z.fee)}.` : ''}`);
      else t.push(`Colonias con entrega: ${shop.zones.slice(0, 60).map((x) => x.name).join(', ')}. Si dice otra colonia, no hay entrega ahí: marca handoff.`);
    } else t.push('No hay entrega a domicilio.');
    if (shop.pickup) t.push(`Puede recoger${shop.pickup_address ? ' en ' + shop.pickup_address : ' en la tienda'}.`);
    t.push(`Formas de pago: ${shop.pay.map((x) => ({ cash: 'efectivo al recibir', transfer: 'transferencia', online: 'Mercado Pago' }[x])).join(', ')}. El pedido se confirma con el botón "Ver pedido" de la página, no en este chat.`);
    if (shop.pay.includes('transfer')) t.push('Los datos para transferir aparecen al confirmar el pedido: explícalo así, sin marcar handoff.');
  } else t.push('', 'Todavía no se piden productos en línea: para comprar, marca handoff.');
  if (order) t.push('', `PEDIDO ${order.number} DE ESTE CLIENTE: ${STATUS[order.status]}. Total ${money(order.total)}. Pago: ${order.paid_at ? 'confirmado' : 'aún no confirmado'}.`);
  // The rule "answer in their language" alone was ignored: everything else in the prompt is Spanish.
  if (inEnglish(last)) t.push('', 'EL CLIENTE ESCRIBE EN INGLÉS: escribe toda tu respuesta en inglés.');
  return { text: t.join('\n'), refs, lines, canOrder: !!shop };
}

const num = (s) => Number(String(s).replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
const AMOUNT = /(?:\$|mxn)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:pesos|mxn|\$|varos)/gi;

/** Does the answer say an amount, a percentage or a payment the server didn't write? → the reason, or null. Pure. */
export function unsafeClaim(reply, known, ctx) {
  const allowed = new Set([...`${known}\n${ctx.text}`.matchAll(AMOUNT)].map((m) => num(m[1] || m[2])));
  // The owner may have written "cuesta 150" without a sign. One-digit numbers are never taken for a price.
  for (const n of known.match(/\d[\d,]*(?:\.\d+)?/g) || []) if (num(n) >= 10) allowed.add(num(n));
  for (const p of ctx.refs) for (let q = 1; q <= MAX_QTY; q++) allowed.add(Math.round(p.price * q * 100) / 100);
  for (const m of reply.matchAll(AMOUNT)) if (!allowed.has(num(m[1] || m[2]))) return 'amount';
  for (const m of reply.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:%|por ciento|percent)/gi)) if (!new RegExp(`\\b${m[1]}\\s*(%|por ciento)`).test(known)) return 'discount';
  if (/\b(pago|transferencia|dep[oó]sito)\b[^.?!]{0,40}\b(confirmad[oa]|recibid[oa]|acreditad[oa]|aprobad[oa])/i.test(reply) && !/\b(no|cuando|una vez|aún|todavía|sin)\b/i.test(reply) && !/Pago: confirmado/.test(ctx.text)) return 'payment';
  return null;
}

/** The model's references → the cards and what goes to the cart. Unknown or sold-out ones are dropped. Pure. */
export function resolveRefs(out, ctx) {
  const at = (r) => { const m = /^P(\d{1,2})$/i.exec(String(r || '').trim()); return m ? ctx.refs[Number(m[1]) - 1] : null; };
  const show = [...new Set((Array.isArray(out.show) ? out.show : []).map(at).filter(Boolean))].slice(0, 4);
  const add = [], short = [];
  if (ctx.canOrder) for (const x of (Array.isArray(out.add) ? out.add : []).slice(0, 6)) {
    const p = at(x && x.ref), qty = Number(x && x.qty);
    if (!p || p.out || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY || add.some((a) => a.id === p.id)) continue;
    const have = (ctx.lines.find((l) => l.p === p) || { qty: 0 }).qty;
    if (p.left && have + qty > p.left) { short.push({ p, have }); continue; }
    add.push({ id: p.id, qty });
  }
  return { products: show, add, short };
}

// "¿Cuánto es…?" asks for a price: nothing goes to the cart unless the same message also asks for it.
const ASKS_PRICE = /\b(cuanto|precio|cuesta|cuestan|how much)\b/;
const ASKS_ADD = /\b(agrega|agregame|agregar|anade|anademe|pon|ponme|quiero|dame|llevo|mandame|add)\b/;
const SAYS_ADDED = /(agrego|agregamos|agregué|añado|añadimos|añadí|se agregan?|se añaden?)(?![a-záéíóú])/i;

/**
 * The words must match what really went to the cart: the model once answered "se añaden 5" with 3 in
 * stock, so nothing was added (live test, 2027-01-01). Pure.
 */
export function honestCart(reply, { add, short }, asked, tu) {
  const said = plain(asked);
  if (ASKS_PRICE.test(said) && !ASKS_ADD.test(said)) add = [];
  if (short.length) {
    const why = short.map(({ p, have }) => `De ${p.name}${p.variant ? ' ' + p.variant : ''} solo quedan ${p.left}${have ? ` y ya ${tu ? 'llevas' : 'lleva'} ${have} en el carrito` : ''}.`).join(' ');
    return { reply: `${why} ${tu ? '¿Cuántas quieres que agregue?' : '¿Cuántas quiere que agregue?'}`, add };
  }
  if (!add.length && SAYS_ADDED.test(reply.replace(/¿[^?]*\?/g, ''))) return { reply: `Todavía no hay nada nuevo en el carrito. ${tu ? 'Usa' : 'Use'} el botón "Agregar" del producto.`, add };
  return { reply, add };
}

/** "(P3)" is for the server; the model sometimes leaves it in the words (live retest, 2027-01-01). Pure. */
export const withoutRefs = (reply) => reply.replace(/\s*[([]\s*P\d{1,2}(?:\s*(?:,|y|and)\s*P\d{1,2})*\s*[)\]]/g, '');

export const SELLER_RULES = [
  'VENTAS (tienda en línea):',
  'a. Ofrece solo productos de PRODUCTOS, con su precio exacto. Uno AGOTADO no se ofrece como disponible: dilo y sugiere el más parecido.',
  'b. "show": hasta 4 referencias (P1, P2…) de los productos de los que hablas; la página muestra la foto, el precio y el botón. No repitas la lista completa en el texto.',
  'c. "add": solo cuando el cliente pide claramente agregar o comprar un producto concreto y sabes cuál es; si hay varias presentaciones, pregunta cuál. Es lo que se SUMA al carrito, no lo que ya está. Para quitar o cambiar cantidades, dile que use el botón "Ver pedido", sin marcar handoff.',
  'd. Después de resolver lo que pidió puedes sugerir UN complemento que esté en PRODUCTOS. Si no le interesa, no insistas.',
  'e. No hay descuentos, regalos ni apartados fuera de lo escrito en CONOCIMIENTO. Si regatea, dilo con amabilidad y marca handoff.',
  'f. Nunca digas que un pago fue recibido ni que un pedido quedó hecho. El cliente lo confirma en "Ver pedido". Un comprobante lo revisa el negocio.',
  'g. Si pregunta por el envío y no ha dicho su colonia, pregúntala.'
].join('\n');

/** One reply. → { reply, handoff, products, add } or { busy }. */
export async function sellerReply(ctx, { store, cart, order, history }, deps = {}) {
  const sell = sellerContext({ store, cart, history, order });
  const knowledge = `${ctx.knowledge}\n\n${sell.text}`;
  const out = await (deps.botReply || botReply)({ ...ctx, knowledge, history, channel: 'page', selling: SELLER_RULES }, deps);
  if (out.busy) return out;
  const why = unsafeClaim(out.reply, ctx.knowledge, sell);
  if (why) {
    console.log('[seller] reply replaced: ' + why);
    const some = findProducts(store.products, history[history.length - 1].body);
    const tu = ctx.bot && ctx.bot.tone === 'tu';
    return { reply: (some.matched ? 'Estos son los precios que tengo registrados. ' : '') + `No puedo ofrecer otro precio ni confirmar pagos por aquí. ${ctx.bot.handoff || (tu ? 'Déjanos tus datos y te contestamos.' : 'Déjenos sus datos y le contestamos.')}`,
      handoff: true, products: some.matched ? some.products.slice(0, 4) : [], add: [] };
  }
  const cards = resolveRefs(out, sell);
  const { reply, add } = honestCart(withoutRefs(out.reply), cards, history[history.length - 1].body, ctx.bot && ctx.bot.tone === 'tu');
  return { reply, handoff: !!out.handoff, products: cards.products, add };
}
