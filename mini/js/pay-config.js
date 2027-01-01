/* WebListo · how customers pay (Mercado Pago Checkout Pro, Orders API, when `mercadoPago` is on, else manual)
   ─────────────────────────────────────────────────────────────────
   WHY A FILE OF ITS OWN: these are the only business details the panel shows
   that change without a code change in logic. Fill them in and redeploy.
   While `clabe` is empty the panel does not invent account details: it offers
   "Pedir datos de pago", which reaches the operator like a payment notice.
   The amount and period come from api/_lib/plans.js on the server; these only
   decide what the customer reads. */
var MINI_PAY = {
  amount: 249,          // MXN, must match MINI_PRICE_MXN in api/_lib/plans.js (manual payment only)
  // What the payment sheet offers. Amounts and the date must match MINI_PLANS / MINI_PROMO_ENDS in api/_lib/plans.js
  // (test/mini-plans.test.mjs checks it); the server decides the price and who may buy the promotion.
  plans: { starter: 49, page: 249, page_year: 799, negocio: 499, page_month: 99, negocio_month: 199, pro_month: 349 },
  promoEnds: '2027-02-08T06:00:00Z',
  periodEs: '3 meses',
  periodEn: '3 months',
  holder: '',           // account holder name
  bank: '',             // bank name
  clabe: '',            // 18-digit CLABE for SPEI transfers
  whatsapp: '',         // optional: number customers can message about payments, digits with country code
  // On: the panel offers "Pagar con Mercado Pago" (mini/api/_mercadopago.js) and the webhook activates on its own.
  // Needs MERCADOPAGO_ACCESS_TOKEN and MERCADOPAGO_WEBHOOK_SECRET (production, set 2026-12-20) on the weblisto Vercel project.
  // Set false to go back to manual payment (transfer + operator activation) without a code change elsewhere.
  mercadoPago: true
};
