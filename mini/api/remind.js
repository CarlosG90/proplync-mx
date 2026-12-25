/**
 * WebListo · daily renewal notices (Vercel Schedule "renewal-notices", mini/vercel.json)
 * A schedule-only function: it has no public address, so there is no secret to keep.
 * What it does, and why, is in _reminders.js.
 */
import { handleSchedule } from '@vercel/schedules';
import { getServiceClient } from './_proplync/_lib/supabase.js';
import { sendReminders } from './_reminders.js';

export const POST = handleSchedule(async () => {
  const out = await sendReminders(getServiceClient());
  console.log(`[remind] due=${out.due} sent=${out.sent} already=${out.already} failed=${out.failed}`);
});
