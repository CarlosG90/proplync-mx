/* WebListo · how customers pay (Mercado Pago Checkout Pro, Orders API, when `mercadoPago` is on, else manual)
   ─────────────────────────────────────────────────────────────────
   WHY A FILE OF ITS OWN: these are the only business details the panel shows
   that change without a code change in logic. Fill them in and redeploy.
   While `clabe` is empty the panel does not invent account details: it offers
   "Pedir datos de pago", which reaches the operator like a payment notice.
   The amount and period come from api/_lib/plans.js on the server; these only
   decide what the customer reads. */
var MINI_PAY = {
  amount: 249,          // MXN, must match MINI_PRICE_MXN in api/_lib/plans.js
  periodEs: '3 meses',
  periodEn: '3 months',
  holder: '',           // account holder name
  bank: '',             // bank name
  clabe: '',            // 18-digit CLABE for SPEI transfers
  whatsapp: '',         // optional: number customers can message about payments, digits with country code
  // true once MERCADOPAGO_ACCESS_TOKEN and MERCADOPAGO_WEBHOOK_SECRET are set on the weblisto Vercel project and a test order has activated a page:
  // the panel then offers "Pagar con Mercado Pago" (mini/api/_mercadopago.js) and activates on its own.
  mercadoPago: false
};
