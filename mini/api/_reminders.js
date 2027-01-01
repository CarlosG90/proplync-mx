/**
 * WebListo · renewal notices
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Nothing renews by itself, and until now nothing told the owner their page was
 * about to pause: they found out when a client did. Each paid period gets three
 * emails: about 10 days before the end, 3 days before, and once it has ended.
 *
 * WHY THEY SHOW THE OWNER'S OWN NUMBERS
 * The honest reason to renew is what the page did: visits and booking requests in
 * the last 30 days. With no visits we say nothing about them and suggest sharing
 * the link instead; a number is never invented or rounded up.
 *
 * WHY THE ROW IS WRITTEN BEFORE THE EMAIL
 * mini_reminders (supabase/030) is unique per page, notice and expiry date: the
 * insert is the lock, so two runs can't both send. If the email fails, the row is
 * removed and tomorrow's run tries again.
 *
 * A missed day doesn't lose a notice: each one is due during a range of days, and
 * a page only gets the latest one that applies.
 * -----------------------------------------------------------------------------
 */
import { notifyOwner } from './_proplync/_lib/notify.js';
import { logDegraded } from './_proplync/_lib/health.js';
import { MINI_PLANS } from './_proplync/_lib/plans.js';

const DAY = 864e5;
const PER_RUN = 60;       // one function call; the rest go out tomorrow
const FROM = 'WebListo <no-responder@weblisto.app>';

/** Which notice is due for this expiry date: 'd10', 'd3', 'd0' (just ended) or null. Pure. */
export function reminderDue(expiresIso, now = Date.now()) {
  const left = (Date.parse(expiresIso || '') - now) / DAY;
  if (!Number.isFinite(left)) return null;
  if (left > 10 || left <= -3) return null;
  return left > 3 ? 'd10' : left > 0 ? 'd3' : 'd0';
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (iso) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });

/** The email. Pure, for tests. */
export function reminderEmail({ agency, kind, visits, bookings, site = 'https://weblisto.app' }) {
  if (kind.startsWith('pro_')) return shopEmail({ agency, kind, site });
  const day = fmt(agency.plan_expires_at);
  // A page whose shop ends the same day gets one email that says both, and renews to Tienda.
  const shop = !!agency.pro_until && sameDay(agency.pro_until, agency.plan_expires_at);
  const link = `${site}/panel?pay=${shop ? 'tienda' : '1'}&utm_source=correo&utm_medium=email&utm_campaign=renovar-${kind}`;
  const page = `${site}/${agency.slug}`;
  const subject = kind === 'd0' ? 'Tu página está en pausa' : `Tu página está activa hasta el ${day}`;
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  const results = visits > 0
    ? `En los últimos 30 días tu página tuvo ${n(visits, 'visita', 'visitas')}${bookings > 0 ? ` y ${n(bookings, 'solicitud de cita', 'solicitudes de cita')}` : ''}.`
    : `Un consejo: pon tu link (${page}) en tu perfil de Instagram y en tus estados de WhatsApp para que tus clientes lo vean.`;
  const state = (shop ? 'Tu tienda termina con tu página. ' : '') + (kind === 'd0'
    ? `El periodo de ${agency.name} terminó el ${day} y tu página dejó de verse. No se borró nada: en cuanto renueves, vuelve a estar en línea en el mismo link.`
    : `El periodo de ${agency.name} termina el ${day}. No hacemos ningún cargo automático: si no renuevas, tu página se pausa y no se borra nada.`);
  const prices = `Página: $${MINI_PLANS.page_month.amount} al mes, $${MINI_PLANS.page.amount} por 3 meses o $${MINI_PLANS.page_year.amount} por un año. ` +
    `Negocio, con tu lista de clientes: $${MINI_PLANS.negocio_month.amount} al mes o $${MINI_PLANS.negocio.amount} por 3 meses.` + (agency.pro_until ? ` Tienda, con pedidos y entregas: $${MINI_PLANS.pro_month.amount} al mes.` : '');
  const p = (t) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#14202f">${esc(t)}</p>`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:24px">
<h1 style="margin:0 0 16px;font-size:23px;line-height:1.25;color:#0a1628">${esc(subject)}</h1>
${p(results)}${p(state)}${p(prices)}
<p style="margin:22px 0"><a href="${esc(link)}" style="display:inline-block;padding:14px 24px;background:#c9a96e;color:#0a1628;text-decoration:none;border-radius:999px;font-size:16px;font-weight:600">Renovar mi página</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#5f6b7c">Recibes este aviso porque tienes una página en WebListo. ¿Dudas? Responde a este correo.</p>
</div>`;
  return { subject, html, text: [subject, '', results, '', state, '', prices, '', `Renovar mi página: ${link}`, '', '¿Dudas? Responde a este correo.'].join('\n') };
}

const sameDay = (a, b) => new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);

/** The shop's own notice, for a shop that ends while the page goes on (a Tienda month on top of a longer plan). */
function shopEmail({ agency, kind, site }) {
  const day = fmt(agency.pro_until);
  const link = `${site}/panel?pay=tienda&utm_source=correo&utm_medium=email&utm_campaign=renovar-${kind}`;
  const subject = kind === 'pro_d0' ? 'Tu tienda está en pausa' : `Tu tienda está activa hasta el ${day}`;
  const body = (kind === 'pro_d0'
    ? `La tienda de ${agency.name} terminó el ${day}: tu página sigue en línea, pero ya no muestra productos ni recibe pedidos.`
    : `La tienda de ${agency.name} termina el ${day}. No hacemos ningún cargo automático: si no renuevas, la tienda se pausa.`) +
    ` No se borra nada. Renovarla cuesta $${MINI_PLANS.pro_month.amount} al mes.`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:24px">
<h1 style="margin:0 0 16px;font-size:23px;line-height:1.25;color:#0a1628">${esc(subject)}</h1>
<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#14202f">${esc(body)}</p>
<p style="margin:22px 0"><a href="${esc(link)}" style="display:inline-block;padding:14px 24px;background:#c9a96e;color:#0a1628;text-decoration:none;border-radius:999px;font-size:16px;font-weight:600">Renovar mi tienda</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#5f6b7c">Recibes este aviso porque tienes una tienda en WebListo. ¿Dudas? Responde a este correo.</p>
</div>`;
  return { subject, html, text: [subject, '', body, '', `Renovar mi tienda: ${link}`, '', '¿Dudas? Responde a este correo.'].join('\n') };
}

/** Visits (distinct browser sessions) and booking requests in the last 30 days. */
async function results(svc, agency, now) {
  const since = new Date(now - 30 * DAY).toISOString();
  const [v, b] = await Promise.all([
    svc.from('events').select('session').eq('name', 'mini_page_view').eq('props->>slug', agency.slug).gte('created_at', since).limit(1000),
    svc.from('mini_appointments').select('id', { count: 'exact', head: true }).eq('agency_id', agency.id).eq('source', 'page').gte('created_at', since)
  ]);
  if (v.error) throw v.error;
  if (b.error) throw b.error;
  return { visits: new Set((v.data || []).map((r) => r.session)).size, bookings: b.count || 0 };
}

/** One daily run. Returns counts for the log. */
async function paysMonthly(svc, agencyId) {
  const { data, error } = await svc.from('mini_payments').select('product').eq('agency_id', agencyId)
    .order('created_at', { ascending: false }).limit(1);
  if (error) { logDegraded('mini:remind', error); return false; }
  return /_month$/.test((data && data[0] && data[0].product) || '');
}

/** Shops ending on another day than their page: 3 days before and once ended. Same lock, kinds pro_d3 / pro_d0 (supabase/038). */
async function shopReminders(svc, { now, send, out }) {
  const { data, error } = await svc.from('agencies').select('id, name, slug, plan_expires_at, pro_until').eq('plan', 'mini')
    .gt('pro_until', new Date(now - 3 * DAY).toISOString()).lte('pro_until', new Date(now + 3 * DAY).toISOString()).limit(500);
  if (error) { logDegraded('mini:remind', error); return; }
  for (const agency of data || []) {
    if (out.sent + out.failed >= PER_RUN) break;
    if (agency.plan_expires_at && sameDay(agency.pro_until, agency.plan_expires_at)) continue;   // the page's notice says it
    const due = reminderDue(agency.pro_until, now);
    if (!due || due === 'd10') continue;
    out.due++;
    const key = { agency_id: agency.id, kind: 'pro_' + due, expires_on: new Date(agency.pro_until).toISOString().slice(0, 10) };
    const { error: lockErr } = await svc.from('mini_reminders').insert(key);
    if (lockErr) {
      if (lockErr.code === '23505') { out.already++; continue; }
      logDegraded('mini:remind', lockErr); continue;   // 038 not applied yet must not break the page notices
    }
    let ok = false;
    try { ok = (await send({ agencyId: agency.id, from: FROM, ...reminderEmail({ agency, kind: key.kind }) })).sent; } catch (err) { logDegraded('mini:remind', err); }
    if (ok) { out.sent++; continue; }
    out.failed++;
    await svc.from('mini_reminders').delete().eq('agency_id', key.agency_id).eq('kind', key.kind).eq('expires_on', key.expires_on);
  }
}

export async function sendReminders(svc, { now = Date.now(), send = notifyOwner } = {}) {
  const out = { due: 0, sent: 0, already: 0, failed: 0 };
  const { data: pages, error } = await svc.from('agencies').select('id, name, slug, plan_expires_at, pro_until').eq('plan', 'mini')
    .gt('plan_expires_at', new Date(now - 3 * DAY).toISOString()).lte('plan_expires_at', new Date(now + 10 * DAY).toISOString())
    .order('plan_expires_at', { ascending: true }).limit(500);
  if (error) throw error;
  for (const agency of pages || []) {
    if (out.sent + out.failed >= PER_RUN) break;
    const kind = reminderDue(agency.plan_expires_at, now);
    if (!kind) continue;
    // A one-month plan would get "10 days left" after three weeks of use: those only get the 3-day and ended notices.
    if (kind === 'd10' && await paysMonthly(svc, agency.id)) continue;
    out.due++;
    const key = { agency_id: agency.id, kind, expires_on: new Date(agency.plan_expires_at).toISOString().slice(0, 10) };
    const { error: lockErr } = await svc.from('mini_reminders').insert(key);
    if (lockErr) {
      if (lockErr.code === '23505') { out.already++; continue; }
      throw lockErr;
    }
    let ok = false;
    try {
      ok = (await send({ agencyId: agency.id, from: FROM, ...reminderEmail({ agency, kind, ...(await results(svc, agency, now)) }) })).sent;
    } catch (err) {
      logDegraded('mini:remind', err);
    }
    if (ok) { out.sent++; continue; }
    out.failed++;
    await svc.from('mini_reminders').delete().eq('agency_id', key.agency_id).eq('kind', key.kind).eq('expires_on', key.expires_on);
  }
  await shopReminders(svc, { now, send, out });
  return out;
}
