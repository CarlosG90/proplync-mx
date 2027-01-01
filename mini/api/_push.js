/**
 * WebListo Pro · notifications on the owner's phone (Web Push)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * An order needs an answer in minutes; an email doesn't ring. The panel asks the
 * owner once, the browser gives an address (mini_push, supabase/036) and every new
 * order is sent there. On an iPhone it works only if the panel was saved to the
 * home screen; the panel says so.
 *
 * WHY THE ADDRESS IS CHECKED
 * The server posts to whatever address the browser sent. Only the push services of
 * the real browsers are accepted, so it can't be pointed at anything else.
 *
 * Off until VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY exist in Vercel. Never throws:
 * the order is already saved and the email goes out too.
 * -----------------------------------------------------------------------------
 */
import { logDegraded } from './_proplync/_lib/health.js';

const HOSTS = /^([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/i;
const MAX_DEVICES = 10;
export const pushKey = (env = process.env) => (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? env.VAPID_PUBLIC_KEY : null);

/** The browser's subscription → { endpoint, keys }, or null. Pure. */
export function cleanSubscription(s) {
  try {
    const u = new URL(s.endpoint), k = s.keys || {};
    if (u.protocol !== 'https:' || u.port || !HOSTS.test(u.hostname) || s.endpoint.length > 1000) return null;
    if (!/^[\w-]{80,100}=*$/.test(k.p256dh) || !/^[\w-]{20,30}=*$/.test(k.auth)) return null;
    return { endpoint: s.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
  } catch { return null; }
}

/** POST { subscription } turns this device on; DELETE { endpoint } turns it off. */
export async function handlePush(req, res, { auth, svc }) {
  if (!pushKey()) { res.status(503).json({ error: 'push_off' }); return; }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (req.method === 'POST') {
    const sub = cleanSubscription(b.subscription);
    if (!sub) { res.status(400).json({ error: 'invalid_subscription' }); return; }
    const { count } = await svc.from('mini_push').select('endpoint', { count: 'exact', head: true }).eq('agency_id', auth.agencyId);
    if ((count || 0) >= MAX_DEVICES) { res.status(403).json({ error: 'too_many' }); return; }
    const { error } = await svc.from('mini_push').upsert({ ...sub, agency_id: auth.agencyId }, { onConflict: 'endpoint' });
    if (error) throw error;
    res.status(201).json({ ok: true }); return;
  }
  if (req.method === 'DELETE') {
    const { error } = await svc.from('mini_push').delete().eq('endpoint', String(b.endpoint || '')).eq('agency_id', auth.agencyId);
    if (error) throw error;
    res.status(200).json({ ok: true }); return;
  }
  res.status(405).json({ error: 'method_not_allowed' });
}

/** Best effort, to every device of the shop. A device that is gone is forgotten. */
export async function sendPush(svc, agencyId, note, deps = {}) {
  const env = deps.env || process.env;
  if (!pushKey(env)) return { sent: 0 };
  try {
    const { data, error } = await svc.from('mini_push').select('endpoint, keys').eq('agency_id', agencyId).limit(MAX_DEVICES);
    if (error) throw error;
    if (!data || !data.length) return { sent: 0 };
    const wp = deps.webpush || (await import('web-push')).default;
    const options = { TTL: 3600, urgency: 'high', timeout: 5000, vapidDetails: { subject: 'mailto:hola@weblisto.app', publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY } };
    const done = await Promise.all(data.map(async (d) => {
      try { await wp.sendNotification(d, JSON.stringify(note), options); return 1; } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) await svc.from('mini_push').delete().eq('endpoint', d.endpoint);
        else logDegraded('mini:push', err);
        return 0;
      }
    }));
    return { sent: done.reduce((a, b) => a + b, 0) };
  } catch (err) { logDegraded('mini:push', err); return { sent: 0 }; }
}
