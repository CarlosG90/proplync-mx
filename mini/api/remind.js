/**
 * WebListo · daily renewal notices (Vercel Schedule "renewal-notices", mini/vercel.json)
 * A schedule-only function: it has no public address, so there is no secret to keep.
 * What it does, and why, is in _reminders.js. It also closes WebListo Pro's unpaid orders (_orders.js) and renews
 * the shops' Mercado Pago credentials (_connect.js).
 */
import { handleSchedule } from '@vercel/schedules';
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { sendReminders } from './_reminders.js';
import { settleOrders } from './_orders.js';
import { renewConnections } from './_connect.js';
import { logDegraded } from './_proplync/_lib/health.js';

export const POST = handleSchedule(async () => {
  const svc = getServiceClient();
  const out = await sendReminders(svc);
  console.log(`[remind] due=${out.due} sent=${out.sent} already=${out.already} failed=${out.failed}`);
  // WebListo Pro housekeeping. Apart, so one failing never stops the other or the notices.
  for (const [name, job] of [['orders', settleOrders], ['connections', renewConnections]]) {
    try { console.log(`[remind] ${name} ${JSON.stringify(await job(svc))}`); } catch (err) { logDegraded('mini:' + name, err); }
  }
});
