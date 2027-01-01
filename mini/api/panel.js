/**
 * WebListo · the customer's panel API
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * mini/panel.html is where a WebListo customer edits their page: their card, up to
 * 10 properties, photos, and telling us they paid. Everything here needs the
 * customer's session (email code; Supabase Auth shared with PropLync).
 *
 * WHAT IT DOES
 *   GET/POST/PUT/DELETE  (?resource=agency, ?id=)  the agency card and listings.
 *       Delegated to api/my-listings.js, so plan caps (10 listings, photo cap),
 *       field validation (api/_lib/listing-fields.js), RLS and the search mirror
 *       are the same rules the PropLync dashboard runs.
 *   POST ?action=paid-notice  "Ya pagué": the customer reports a payment.
 *   POST ?action=checkout { product: 'starter'|'page'|'page_year'|'negocio' }  a Mercado Pago Checkout Pro link; the webhook
 *       (api/pay.js) activates on payment (api/_mercadopago.js).
 *   GET/POST/PUT/DELETE ?resource=services (&id=)  the services catalog
 *       (mini_services, supabase/019; rules in api/_services.js).
 *   GET/POST/PUT/DELETE ?resource=products (&id=)  WebListo Pro's products and stock (supabase/035;
 *       rules in api/_products.js).
 *   GET/PUT ?resource=orders (&id=)  the shop's orders and their status (supabase/036; api/_orders.js).
 *   GET/PUT/POST/DELETE ?resource=delivery  how the shop takes orders: colonias and fees, payment, couriers (api/_delivery.js).
 *   POST/DELETE ?resource=push  new-order notifications on this device (api/_push.js).
 *   GET/POST/DELETE ?resource=connect  the shop's own Mercado Pago account (supabase/037; api/_connect.js).
 *   GET/POST/PUT/DELETE ?resource=assets (&id=)  the owner's material: infographics
 *       and PDFs (mini_assets, supabase/020; rules in api/_assets.js).
 *   GET/PUT ?resource=bot  the WhatsApp assistant's training, this month's usage and
 *       recent conversations (mini_bot, supabase/021; rules in api/_bot.js).
 *   GET/POST/PUT/DELETE ?resource=cases (&id=, &service=&stages=1)  the client CRM:
 *       jobs per service, WhatsApp leads, totals (mini_cases, supabase/022; api/_cases.js).
 *   GET/POST/PUT ?resource=agenda (&id=)  "Agendar cita": settings, calendar, own entries, confirm/decline
 *       (agencies.agenda, mini_appointments, supabase/024; rules in api/_agenda.js).
 *   GET ?action=analytics[&days=&tests=1]  the private funnel for /analiticas; allowlisted emails only (api/_analytics.js)
 *   GET ?action=slug&slug= (is it free?) · POST ?action=slug { slug }  the owner's page link (api/_slug.js)
 *   POST ?action=bot-test  { messages, draft }  one reply from the assistant, for the
 *       panel's test chat, with unsaved training applied. Nothing is stored or sent.
 *   GET ?action=preview&slug=  the customer's own page as buyers will see it,
 *       drafts included, before it is paid. Only for the signed-in owner of that
 *       slug: the preview address (/:slug?vista=1) carries no secret, so a shared
 *       link shows nothing to anyone else (api/page.js).
 *
 * WHY THE PAYMENT NOTICE IS AN EVENTS ROW, NOT ONLY AN EMAIL
 * Payment is collected by hand until Mercado Pago is connected, and the operator
 * email (Resend) can be unconfigured or fail. A notice that only lived in an
 * email could be lost, and the customer would wait for nothing. So it is written
 * to the events table first (supabase/014_events.sql: service role only, no
 * schema change) and `node scripts/mini.mjs list` shows it; the email is the
 * nudge.
 * -----------------------------------------------------------------------------
 */

import listingsHandler from './_proplync/my-listings.js';
import { requireAgencyUser } from './_proplync/_lib/auth.js';
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { enforceRateLimit } from './_proplync/_lib/ratelimit.js';
import { safeDetail, logDegraded } from './_proplync/_lib/health.js';
import { miniState, MINI_PLANS, MINI_PRICE_MXN, CRM_PRICE_MXN, starterBlocked } from './_proplync/_lib/plans.js';
import { notifyOperator } from './_proplync/_lib/notify.js';
import { buildModel, AGENCY_FIELDS, LISTING_FIELDS } from './_page-model.js';
import { handleServices, PUBLIC_SERVICE_FIELDS } from './_services.js';
import { handleProducts, loadStore } from './_products.js';
import { handleDelivery } from './_delivery.js';
import { handleOrders } from './_orders.js';
import { handlePush } from './_push.js';
import { handleConnect, connectReady } from './_connect.js';
import { sellerReply } from './_seller.js';
import { handleAssets, ASSET_FIELDS, missingTable } from './_assets.js';
import { cleanTraining, botDefaults, loadBotContext, botReply, pageHandoffText, BOT_FIELDS } from './_bot.js';
import { handleCases } from './_cases.js';
import { CONTACT_MODES, loadPageChat } from './_pagechat.js';
import { handleSlug } from './_slug.js';
import { handleAnalytics } from './_analytics.js';
import { handleAiWrite } from './_ai.js';
import { handleLook } from './_look.js';
import { cleanAgenda, agendaConfig, cleanOwnerEntry, agendaRange, busySpans, overlaps, localToUtc, APPOINTMENT_FIELDS, TIME_ZONES } from './_agenda.js';
import { createCheckout, siteUrl } from './_mercadopago.js';

/* The shared PropLync listings handler answers any origin (Access-Control-Allow-Origin: *).
   WebListo's panel is only ever called from weblisto.app itself, so the panel drops that header
   here instead of editing the generated copy in _proplync/. Without it, a browser refuses to hand
   another site the response, even if that site somehow had a valid token. */
export function withoutCors(res) {
  const set = res.setHeader.bind(res);
  res.setHeader = (name, value) => (String(name).toLowerCase() === 'access-control-allow-origin' ? res : set(name, value));
  return res;
}

export const PAY_METHODS = ['transfer', 'deposit', 'oxxo', 'other'];

/** The customer's report → a clean notice, or an error code. Pure, for tests. */
export function cleanNotice(body) {
  const b = body && typeof body === 'object' ? body : {};
  const method = String(b.method || '');
  if (!PAY_METHODS.includes(method)) return { error: 'invalid_method' };
  const reference = String(b.reference || '').trim();
  if (reference.length > 80) return { error: 'reference_too_long' };
  const note = String(b.note || '').trim();
  if (note.length > 300) return { error: 'note_too_long' };
  // Which product it is for: the page (MXN 249 / 3 months) or the client CRM add-on (MXN 149 / month).
  const product = ['crm', 'whatsapp'].includes(b.product) ? b.product : 'page';
  return { notice: { method, reference, note, product } };
}

export async function handlePaidNotice(req, res, deps = {}) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-paid', limit: 5, windowSec: 3600 })) return;

  const auth = await (deps.requireAgencyUser || requireAgencyUser)(req);
  if (!auth) { res.status(401).json({ error: 'unauthorized' }); return; }

  const { notice, error } = cleanNotice(req.body);
  if (error) { res.status(400).json({ error }); return; }

  const svc = (deps.getServiceClient || getServiceClient)();
  try {
    const { data: agency, error: agErr } = await svc.from('agencies')
      .select('id, name, slug, plan, plan_expires_at, whatsapp_number').eq('id', auth.agencyId).maybeSingle();
    if (agErr) throw agErr;
    if (!agency || String(agency.plan || '').toLowerCase() !== 'mini') { res.status(400).json({ error: 'not_a_mini_page' }); return; }

    const state = miniState(agency);
    const { error: evErr } = await svc.from('events').insert({
      name: 'mini_paid_notice',
      page: 'panel',
      session: agency.id,
      props: { slug: agency.slug, method: notice.method, reference: notice.reference.slice(0, 80), state: state && state.state, product: notice.product }
    });
    if (evErr) throw evErr;

    await (deps.notifyOperator || notifyOperator)({
      subject: notice.product === 'crm' ? `WebListo: CRM de clientes (${agency.name})` : notice.product === 'whatsapp' ? `WebListo: conectar WhatsApp (${agency.name})` : `WebListo: aviso de pago (${agency.name})`,
      text: `${agency.name} dice que ya pago (MXN ${MINI_PRICE_MXN}).\n` +
        `Metodo: ${notice.method}\nReferencia: ${notice.reference || '-'}\nNota: ${notice.note || '-'}\n` +
        `Correo: ${auth.user && auth.user.email || '-'}\nWhatsApp: ${agency.whatsapp_number || '-'}\n` +
        `Estado actual: ${state ? state.state : '-'}\nSlug: ${agency.slug}\n\n` +
        (notice.product === 'crm'
          ? `Producto: CRM de clientes (MXN ${CRM_PRICE_MXN} al mes).\nVerifica el pago y luego: node scripts/mini.mjs crm ${agency.slug}`
          : `Verifica el pago y luego: node scripts/mini.mjs activate ${agency.slug}`)
    });
    res.status(200).json({ ok: true });
  } catch (err) {
    logDegraded('mini:paid-notice', err);
    res.status(500).json({ error: 'paid_notice_failed', detail: safeDetail(err) });
  }
}

/**
 * "Pagar con Mercado Pago": a Checkout Pro link for one of the plans on sale (plans.js MINI_PLANS).
 * The webhook (api/pay.js) does the activating. The promotion is checked here and not there: an OXXO
 * payment can arrive days after the promotion ended, and money received is always honoured.
 */
export async function handleCheckout(req, res, deps = {}) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-checkout', limit: 20, windowSec: 3600 })) return;

  const auth = await (deps.requireAgencyUser || requireAgencyUser)(req);
  if (!auth) { res.status(401).json({ error: 'unauthorized' }); return; }

  const product = String((req.body && req.body.product) || '');
  if (!Object.hasOwn(MINI_PLANS, product) || !MINI_PLANS[product].sold) { res.status(400).json({ error: 'invalid_product' }); return; }
  const token = (deps.env || process.env).MERCADOPAGO_ACCESS_TOKEN;
  if (!token) { res.status(503).json({ error: 'payments_not_configured' }); return; }

  const svc = (deps.getServiceClient || getServiceClient)();
  try {
    const { data: agency, error } = await svc.from('agencies').select('id, slug, plan, plan_expires_at').eq('id', auth.agencyId).maybeSingle();
    if (error) throw error;
    if (!agency || String(agency.plan || '').toLowerCase() !== 'mini') { res.status(400).json({ error: 'not_a_mini_page' }); return; }
    const blocked = product === 'starter' ? starterBlocked(agency, deps.now) : null;
    if (blocked) { res.status(409).json({ error: blocked }); return; }
    const out = await (deps.createCheckout || createCheckout)({
      agency, product, email: auth.user && auth.user.email, site: siteUrl(req), token
    });
    res.status(200).json({ url: out.url });
  } catch (err) {
    logDegraded('mini:checkout', err);
    res.status(502).json({ error: 'checkout_failed', detail: safeDetail(err) });
  }
}

/** The owner's page as it will look, before it is paid. Signed in, own page only, never cached. */
export async function handlePreview(req, res, deps = {}) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-preview', limit: 120, windowSec: 3600 })) return;
  res.setHeader('Cache-Control', 'no-store');

  const auth = await (deps.requireAgencyUser || requireAgencyUser)(req);
  if (!auth) { res.status(401).json({ error: 'unauthorized' }); return; }

  const svc = (deps.getServiceClient || getServiceClient)();
  try {
    const { data: agency, error } = await svc.from('agencies')
      .select(AGENCY_FIELDS).eq('id', auth.agencyId).maybeSingle();
    if (error) throw error;
    if (!agency || String(agency.plan || '').toLowerCase() !== 'mini') { res.status(400).json({ error: 'not_a_mini_page' }); return; }
    // Signed in, but as someone else: the preview of another page is not theirs to see.
    const slug = String((req.query && req.query.slug) || '').toLowerCase();
    if (slug && slug !== agency.slug) { res.status(403).json({ error: 'not_your_page' }); return; }
    const { data: listings, error: lErr } = await svc.from('listings').select(LISTING_FIELDS)
      .eq('agency_id', agency.id).in('status', ['published', 'draft']).order('created_at', { ascending: false }).limit(30);
    if (lErr) throw lErr;
    // Hidden services stay hidden in the preview too: it shows what clients will see.
    const { data: services, error: sErr } = await svc.from('mini_services').select(PUBLIC_SERVICE_FIELDS)
      .eq('agency_id', agency.id).eq('status', 'published').order('sort', { ascending: true }).limit(40);
    if (sErr) throw sErr;
    const { data: assets, error: aErr } = await svc.from('mini_assets').select(ASSET_FIELDS)
      .eq('agency_id', agency.id).order('sort', { ascending: true }).limit(40);
    if (aErr && !missingTable(aErr)) throw aErr;
    res.status(200).json(buildModel(agency, listings || [], Date.now(), { preview: true, services: services || [], assets: aErr ? [] : assets || [], chat: await loadPageChat(svc, agency.id), store: await loadStore(svc, agency.id, Date.now(), { preview: true }) }));
  } catch (err) {
    logDegraded('mini:preview', err);
    res.status(500).json({ error: 'preview_failed', detail: safeDetail(err) });
  }
}

/** A catalog resource (services, assets): signed in; only the caller's own agency's rows. */
function ownRoute(name, handle) {
  return async function (req, res, deps = {}) {
    if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, req.method === 'GET'
      ? { bucket: 'mini-' + name + '-read', limit: 240, windowSec: 3600 }
      : { bucket: 'mini-' + name + '-write', limit: 90, windowSec: 3600 })) return;
    res.setHeader('Cache-Control', 'no-store');
    const auth = await (deps.requireAgencyUser || requireAgencyUser)(req);
    if (!auth) { res.status(401).json({ error: 'unauthorized' }); return; }
    const svc = (deps.getServiceClient || getServiceClient)();
    try {
      await handle(req, res, { auth, svc });
    } catch (err) {
      logDegraded('mini:' + name, err);
      res.status(500).json({ error: name + '_failed', detail: safeDetail(err) });
    }
  };
}
export const handleServicesRoute = ownRoute('services', handleServices);
export const handleProductsRoute = ownRoute('products', handleProducts);
export const handleOrdersRoute = ownRoute('orders', handleOrders);
export const handleDeliveryRoute = ownRoute('delivery', (req, res, ctx) => handleDelivery(req, res, ctx, { onlineOffered: connectReady }));
export const handlePushRoute = ownRoute('push', handlePush);
export const handleConnectRoute = ownRoute('connect', (req, res, ctx) => handleConnect(req, res, ctx, { site: siteUrl(req) }));

/** Start of the current calendar month (UTC): Meta's free tier resets monthly. */
export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/** GET: training + usage + recent conversations. PUT: save training (partial). */
async function handleBot(req, res, { auth, svc }) {
  if (req.method === 'GET') {
    const [bt, used, recent, mode, inq] = await Promise.all([
      svc.from('mini_bot').select(BOT_FIELDS).eq('agency_id', auth.agencyId).maybeSingle(),
      svc.from('mini_bot_messages').select('id', { count: 'exact', head: true }).eq('agency_id', auth.agencyId)
        .eq('role', 'bot').gte('created_at', monthStart()),
      svc.from('mini_bot_messages').select('contact, role, body, handoff, created_at').eq('agency_id', auth.agencyId)
        .order('created_at', { ascending: false }).limit(150),
      // Both arrive with supabase/032; before it, the page chat is simply not offered.
      svc.from('mini_bot').select('contact_mode').eq('agency_id', auth.agencyId).maybeSingle(),
      svc.from('mini_inquiries').select('id, name, contact, question, status, created_at').eq('agency_id', auth.agencyId)
        .order('created_at', { ascending: false }).limit(50)
    ]);
    if (bt.error) throw bt.error;
    const bot = botDefaults(bt.data);
    res.status(200).json({
      bot: { ...bot, wa_phone_number_id: undefined },
      connected: !!bot.wa_phone_number_id,
      usage: { replies: used.count || 0, cap: bot.monthly_cap, free: 1000 },
      messages: recent.error ? [] : recent.data || [],
      page: mode.error || inq.error ? null : { mode: (mode.data && mode.data.contact_mode) || 'whatsapp', inquiries: inq.data || [] }
    });
    return;
  }
  if (req.method === 'PUT' || req.method === 'PATCH') {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    // How clients reach the owner from the page (supabase/032).
    if (b.contact_mode !== undefined) {
      if (!CONTACT_MODES.includes(b.contact_mode)) { res.status(400).json({ error: 'invalid_contact_mode' }); return; }
      const { error: mErr } = await svc.from('mini_bot')
        .upsert({ agency_id: auth.agencyId, contact_mode: b.contact_mode, updated_at: new Date().toISOString() }, { onConflict: 'agency_id' });
      if (mErr) throw mErr;
      res.status(200).json({ mode: b.contact_mode });
      return;
    }
    // "Atendida": only the owner's own rows.
    if (b.inquiry_done !== undefined) {
      if (!/^[0-9a-f-]{36}$/i.test(String(b.inquiry_done))) { res.status(400).json({ error: 'invalid_id' }); return; }
      const { error: dErr } = await svc.from('mini_inquiries').update({ status: 'done' }).eq('id', b.inquiry_done).eq('agency_id', auth.agencyId);
      if (dErr) throw dErr;
      res.status(200).json({ ok: true });
      return;
    }
    const { training, error } = cleanTraining(req.body);
    if (error) { res.status(400).json({ error }); return; }
    if (!Object.keys(training).length) { res.status(400).json({ error: 'nothing_to_update' }); return; }
    const { data, error: uErr } = await svc.from('mini_bot')
      .upsert({ ...training, agency_id: auth.agencyId, updated_at: new Date().toISOString() }, { onConflict: 'agency_id' })
      .select(BOT_FIELDS).single();
    if (uErr) throw uErr;
    res.status(200).json({ bot: { ...botDefaults(data), wa_phone_number_id: undefined }, connected: !!data.wa_phone_number_id });
    return;
  }
  res.status(405).json({ error: 'method_not_allowed' });
}
export const handleBotRoute = ownRoute('bot', handleBot);
export const handleCasesRoute = ownRoute('cases', handleCases);
export const handleSlugRoute = ownRoute('slug', handleSlug);
export const handleLookRoute = ownRoute('look', handleLook);
export const handleAiRoute = ownRoute('ai', (req, res) => handleAiWrite(req, res));

/** The owner's own appointment or blocked hours. Never over something that already holds the time. */
async function addEntry(req, res, { auth, svc }) {
  const { rows, error } = cleanOwnerEntry(req.body);
  if (error) { res.status(400).json({ error }); return; }
  const { data: ag, error: aErr } = await svc.from('agencies').select('agenda').eq('id', auth.agencyId).maybeSingle();
  if (aErr) throw aErr;
  const tz = agendaConfig(ag && ag.agenda).tz;
  const insert = rows.map(({ date, time, ...row }) => ({
    ...row, agency_id: auth.agencyId, starts_at: new Date(localToUtc(date, time, tz)).toISOString(), status: 'confirmed'
  }));
  const first = Date.parse(insert[0].starts_at), last = Date.parse(insert[insert.length - 1].starts_at);
  const { data: held, error: hErr } = await svc.from('mini_appointments').select('starts_at, minutes, source').eq('agency_id', auth.agencyId)
    .in('status', ['requested', 'confirmed']).gte('starts_at', new Date(first - 86400000).toISOString())
    .lte('starts_at', new Date(last + 86400000).toISOString()).limit(2000);
  if (hErr) throw hErr;
  const clash = (held || []).find((h) => insert.some((n) => overlaps(busySpans([h], n.minutes), Date.parse(n.starts_at), n.minutes)));
  if (clash) {
    res.status(409).json({ error: req.body.type === 'block' && clash.source !== 'block' ? 'has_appointments' : 'slot_taken' });
    return;
  }
  if (insert[0].service_id) {
    const { data: s } = await svc.from('mini_services').select('id').eq('id', insert[0].service_id).eq('agency_id', auth.agencyId).maybeSingle();
    if (!s) insert[0].service_id = null;
  }
  const { data, error: iErr } = await svc.from('mini_appointments').insert(insert).select(APPOINTMENT_FIELDS);
  if (iErr) {
    if (iErr.code === '23505') { res.status(409).json({ error: 'slot_taken' }); return; }
    throw iErr;
  }
  res.status(201).json({ appointments: data || [] });
}

/** "Agendar cita", the owner's side: settings, the calendar, confirm / decline (mini_appointments, supabase/024, 033). */
async function handleAgenda(req, res, { auth, svc }) {
  const id = req.query && req.query.id;
  if (req.method === 'GET') {
    const range = agendaRange(req.query);
    if (!range) { res.status(400).json({ error: 'invalid_range' }); return; }
    let rows = svc.from('mini_appointments').select(APPOINTMENT_FIELDS).eq('agency_id', auth.agencyId).gte('starts_at', range.from);
    if (range.to) rows = rows.lt('starts_at', range.to);
    const [ag, ap] = await Promise.all([
      svc.from('agencies').select('agenda').eq('id', auth.agencyId).maybeSingle(),
      rows.order('starts_at', { ascending: true }).limit(1000)
    ]);
    if (ag.error) throw ag.error;
    if (ap.error) throw ap.error;
    res.status(200).json({ agenda: agendaConfig(ag.data && ag.data.agenda), time_zones: TIME_ZONES, appointments: ap.data || [] });
    return;
  }
  if (req.method === 'POST') { await addEntry(req, res, { auth, svc }); return; }
  if ((req.method === 'PUT' || req.method === 'PATCH') && id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) { res.status(400).json({ error: 'invalid_id' }); return; }
    const status = req.body && req.body.status;
    if (!['confirmed', 'declined', 'cancelled'].includes(status)) { res.status(400).json({ error: 'invalid_status' }); return; }
    const { data, error } = await svc.from('mini_appointments').update({ status, updated_at: new Date().toISOString() })
      .eq('id', id).eq('agency_id', auth.agencyId).select(APPOINTMENT_FIELDS).maybeSingle();
    if (error) throw error;
    if (!data) { res.status(404).json({ error: 'not_found' }); return; }
    res.status(200).json({ appointment: data });
    return;
  }
  if (req.method === 'PUT' || req.method === 'PATCH') {
    const { agenda, error } = cleanAgenda(req.body);
    if (error) { res.status(400).json({ error }); return; }
    const { data: cur, error: rErr } = await svc.from('agencies').select('agenda').eq('id', auth.agencyId).maybeSingle();
    if (rErr) throw rErr;
    const next = { ...agendaConfig(cur && cur.agenda), ...agenda };
    const { error: uErr } = await svc.from('agencies').update({ agenda: next }).eq('id', auth.agencyId);
    if (uErr) throw uErr;
    res.status(200).json({ agenda: next });
    return;
  }
  res.status(405).json({ error: 'method_not_allowed' });
}
export const handleAgendaRoute = ownRoute('agenda', handleAgenda);

/** The test chat: one reply with the saved training plus the unsaved draft. Nothing stored, nothing sent. */
export async function handleBotTest(req, res, deps = {}) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (await (deps.enforceRateLimit || enforceRateLimit)(req, res, { bucket: 'mini-bot-test', limit: 60, windowSec: 3600 })) return;
  res.setHeader('Cache-Control', 'no-store');
  const auth = await (deps.requireAgencyUser || requireAgencyUser)(req);
  if (!auth) { res.status(401).json({ error: 'unauthorized' }); return; }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const messages = Array.isArray(b.messages) ? b.messages.slice(-12) : [];
  const history = messages.map((m) => ({ role: m && m.role === 'bot' ? 'bot' : 'user', body: String((m && m.body) || '').slice(0, 1500) }))
    .filter((m) => m.body.trim());
  if (!history.length || history[history.length - 1].role !== 'user') { res.status(400).json({ error: 'missing_message' }); return; }
  let override = null;
  if (b.draft) {
    const { training, error } = cleanTraining(b.draft);
    if (error) { res.status(400).json({ error }); return; }
    override = training;
  }
  try {
    const ctx = await (deps.loadBotContext || loadBotContext)((deps.getServiceClient || getServiceClient)(), auth.agencyId, { override });
    if (!ctx) { res.status(404).json({ error: 'not_found' }); return; }
    // "Pruébalo" tries the page chat's rules (the WhatsApp ones only say a different goodbye).
    const asPage = b.channel === 'page' ? { bot: { ...ctx.bot, handoff: pageHandoffText(ctx.bot) }, channel: 'page' } : {};
    const store = b.channel === 'page' ? await (deps.loadStore || loadStore)((deps.getServiceClient || getServiceClient)(), auth.agencyId) : null;
    const out = store ? await (deps.sellerReply || sellerReply)({ ...ctx, ...asPage }, { store, cart: b.cart, order: null, history })
      : await (deps.botReply || botReply)({ ...ctx, ...asPage, history });
    if (out.busy) { res.status(503).json({ error: 'bot_busy' }); return; }
    res.status(200).json({ reply: out.reply, handoff: out.handoff, ...(store ? { products: out.products, add: out.add } : {}) });
  } catch (err) {
    logDegraded('mini:bot-test', err);
    res.status(500).json({ error: 'bot_failed', detail: safeDetail(err) });
  }
}
export const handleAssetsRoute = ownRoute('assets', handleAssets);

export default async function handler(req, res) {
  if (req.query && req.query.resource === 'services') return handleServicesRoute(req, res);
  if (req.query && req.query.resource === 'products') return handleProductsRoute(req, res);
  if (req.query && req.query.resource === 'orders') return handleOrdersRoute(req, res);
  if (req.query && req.query.resource === 'delivery') return handleDeliveryRoute(req, res);
  if (req.query && req.query.resource === 'push') return handlePushRoute(req, res);
  if (req.query && req.query.resource === 'connect') return handleConnectRoute(req, res);
  if (req.query && req.query.resource === 'assets') return handleAssetsRoute(req, res);
  if (req.query && req.query.resource === 'bot') return handleBotRoute(req, res);
  if (req.query && req.query.resource === 'cases') return handleCasesRoute(req, res);
  if (req.query && req.query.action === 'analytics') return handleAnalytics(req, res);
  if (req.query && req.query.action === 'slug') return handleSlugRoute(req, res);
  if (req.query && req.query.resource === 'look') return handleLookRoute(req, res);
  if (req.query && req.query.action === 'ai-write') return handleAiRoute(req, res);
  if (req.query && req.query.resource === 'agenda') return handleAgendaRoute(req, res);
  if (req.query && req.query.action === 'bot-test') return handleBotTest(req, res);
  if (req.query && req.query.action === 'paid-notice') return handlePaidNotice(req, res);
  if (req.query && req.query.action === 'checkout') return handleCheckout(req, res);
  if (req.query && req.query.action === 'preview') return handlePreview(req, res);
  return listingsHandler(req, withoutCors(res));
}
