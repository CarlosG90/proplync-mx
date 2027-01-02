/**
 * Proplync.mx · Plan tiers and their caps
 * -----------------------------------------------------------------------------
 * A free tier with a listing cap is what makes the public listing worth paying
 * to escape, and it doubles as abuse control now that owners can publish
 * without an agency behind them.
 *
 * The caps live here, once, because they are enforced in two places that must
 * agree: api/my-listings.js on write, and dashboard.html in the UI. A limit the
 * client shows but the server does not enforce is decoration.
 *
 * `plan` may not exist on a given row yet (the column is added by schema.sql,
 * and older rows predate it), so planFor() treats anything unrecognised as
 * free. Failing closed to the cheapest tier is the safe direction: the worst
 * case is asking someone to upgrade, not silently handing out paid limits.
 * -----------------------------------------------------------------------------
 */

export const PLANS = {
  // `marketingTrials` is how many real generations a plan gets from inside the
  // dashboard before the paywall. Free gets one on purpose: an agency that has
  // seen the seven formats built from their own listing is a far better
  // conversation than one reading a feature list.
  //
  // `reelsPerMonth` is the one cap here that is about money rather than
  // packaging. Every other limit costs us nothing to raise — Groq's copy
  // generation is a free tier, photos are Sharp on a function we already pay
  // for. A Runway Reel bills real credits on every single run, so
  // `marketing: true` deliberately does NOT mean unlimited video the way it
  // means unlimited copy.
  //
  // The numbers, measured against Runway rather than estimated:
  //   gen4.5 costs 12 credits per second of output.
  //   A standard Reel (hook + 3 scenes + CTA) is 17s = 204 credits.
  //   So pro at 8/mo = ~1,632 credits/mo, vip at 25/mo = ~5,100.
  // The account's own ceiling is maxMonthlyCreditSpend (10,000 when this was
  // written), which is roughly 49 Reels a month across EVERY agency combined.
  // Raising these two numbers without raising that ceiling just moves where
  // the failure lands — from a clean "quota reached" to Runway refusing
  // mid-Reel. Check the Runway plan before raising them.
  //
  // Free gets none: the marketing trial exists to show an agency the seven
  // formats, and it can do that with the still-photo Reel the canvas renderer
  // has always produced.
  free: { id: 'free', label: 'Gratis',  listings: 10,       photos: 10, agents: 1,  marketing: false, marketingTrials: 1,        instagram: false, reelsPerMonth: 0  },
  pro:  { id: 'pro',  label: 'Pro',     listings: Infinity, photos: 30, agents: 4,  marketing: true,  marketingTrials: Infinity, instagram: true,  reelsPerMonth: 8  },
  vip:  { id: 'vip',  label: 'VIP',     listings: Infinity, photos: 30, agents: 10, marketing: true,  marketingTrials: Infinity, instagram: true,  reelsPerMonth: 25 },
  // `mini` is the self-serve "all your properties in one link" page sold from
  // ads (docs/CONTEXT-MAP.md, "WebListo pages"). It is a page, not the SaaS: no
  // marketing, no Instagram, no Reels, one agent. 10 properties, as in the offer
  // it competes with. It is PAID before it goes live: MXN 249 buys 3 months
  // (MINI_PERIOD_DAYS), carried on agencies.plan_expires_at (migration 018) and
  // read by pageActive() below; renewing adds another period.
  mini: { id: 'mini', label: 'WebListo',    listings: 10,       photos: 10, agents: 1,  marketing: false, marketingTrials: 0,        instagram: false, reelsPerMonth: 0  }
};

export const DEFAULT_PLAN = 'free';

/* What one WebListo payment buys, and the prices the pages quote. The monthly plan
   with the CRM (30 properties) arrives with Mercado Pago; until then both
   payments are placeholders and an operator activates by hand (scripts/mini.mjs). */
export const MINI_PERIOD_DAYS = 90;
export const MINI_PRICE_MXN = 249;
export const MINI_MONTHLY_PRICE_MXN = 149;

/* What a WebListo customer can buy (owner's decision 2026-12-24). `page` and `page_year` are the
   Página plan; `negocio` adds the client CRM; `starter` is the opening promotion: one month with
   everything, once per business, so the owner has bookings and clients in it when it is time to renew.
   `crm` is the old add-on: no longer sold, kept so a payment already on its way is still applied. */
// AI replies a page's chat gives per calendar month (UTC). Without it one script could run up the model bill.
// About MXN 10 at 300 and MXN 50 at 1,500 (2027-01 estimate). The landing's FAQ quotes both numbers.
export const MINI_CHAT_CAP = { page: 300, shop: 1500 };

export const MINI_PLANS = {
  starter: { amount: 49, days: 30, crm: true, sold: true },
  page: { amount: MINI_PRICE_MXN, days: MINI_PERIOD_DAYS, crm: false, sold: true },
  page_year: { amount: 799, days: 365, crm: false, sold: true },
  negocio: { amount: 499, days: 90, crm: true, sold: true },
  // Paid by hand each month: nothing is charged by itself (owner's decision 2026-12-25).
  page_month: { amount: 99, days: 30, crm: false, sold: true },
  negocio_month: { amount: 199, days: 30, crm: true, sold: true },
  crm: { amount: MINI_MONTHLY_PRICE_MXN, days: 30, crm: true, sold: false },
  // WebListo Pro (the store with stock). Pilot only: the operator turns it on (scripts/mini.mjs); no checkout yet.
  pro_month: { amount: 349, days: 30, crm: true, pro: true, sold: true }
};

/* The promotion can be started until the end of 7 February 2027, Mexico City time (UTC-6). */
export const MINI_PROMO_ENDS = '2027-02-08T06:00:00Z';

/** May this page still buy the promotional month? null = yes, else the error code. */
export function starterBlocked(agency, now = Date.now()) {
  if (agency && agency.plan_expires_at) return 'promo_used'; // it has been live before: not a new business
  return now < Date.parse(MINI_PROMO_ENDS) ? null : 'promo_ended';
}

/* The client CRM ("Clientes", supabase/022) is a monthly add-on to a WebListo page (owner's decision
   2026-11-27: MXN 149 a month, activated by hand like the page: scripts/mini.mjs crm <slug>).
   agencies.crm_until carries the paid period; writes need it, reads never stop (data is kept). */
export const CRM_PERIOD_DAYS = 30;
export const CRM_PRICE_MXN = MINI_MONTHLY_PRICE_MXN;
/** WebListo Pro (products, stock; supabase/035) is paid up to agencies.pro_until. */
export function proActive(agency, now = Date.now()) {
  const until = agency && agency.pro_until ? Date.parse(agency.pro_until) : NaN;
  return Number.isFinite(until) && until > now;
}

export function crmActive(agency, now = Date.now()) {
  const until = agency && agency.crm_until ? Date.parse(agency.crm_until) : NaN;
  return Number.isFinite(until) && until > now;
}

/* The new end of a paid period: from today, or from the current end if it still runs, so paying early never
   loses days. Shared by the operator script (scripts/mini.mjs) and the Mercado Pago webhook (mini/api/pay.js). */
export function extendUntil(currentIso, periods = 1, now = Date.now(), days = MINI_PERIOD_DAYS) {
  const current = Date.parse(currentIso || '');
  const from = Number.isFinite(current) && current > now ? current : now;
  return new Date(from + periods * days * 86400000).toISOString();
}
export function extendCrm(currentIso, days = CRM_PERIOD_DAYS, now = Date.now()) {
  const cur = currentIso ? Date.parse(currentIso) : NaN;
  const from = Number.isFinite(cur) && cur > now ? cur : now;
  return new Date(from + days * 864e5).toISOString();
}

/** Resolve a plan record from whatever the agency row carries. */
export function planFor(agency) {
  const key = String((agency && agency.plan) || DEFAULT_PLAN).toLowerCase();
  return PLANS[key] || PLANS[DEFAULT_PLAN];
}

/** How many listings this agency may have. One place, so the dashboard and the API agree. */
export function listingLimit(agency) {
  return planFor(agency).listings;
}

const isMini = (agency) => Boolean(agency && String(agency.plan || '').toLowerCase() === 'mini');

/**
 * Is this agency's public page live? Every plan except mini: always. A mini page
 * is live only while it is paid for: plan_expires_at set and in the future. Not
 * paid yet (null) or the period over: the page shows a paused notice and no
 * listings (api/search.js ?agency=); nothing is deleted, and the dashboard keeps
 * working so the agent can pay or renew. An unreadable date counts as not paid:
 * a mini page is only shown on proof of payment.
 */
export function pageActive(agency, now = Date.now()) {
  if (!isMini(agency)) return true;
  const t = Date.parse(agency.plan_expires_at || '');
  return Number.isFinite(t) && t > now;
}

/** The WebListo page's state for the dashboard: not yet paid, active until a date, or lapsed. */
export function miniState(agency, now = Date.now()) {
  if (!isMini(agency)) return null;
  const until = agency.plan_expires_at || null;
  return {
    state: !until ? 'pending' : pageActive(agency, now) ? 'active' : 'expired',
    activeUntil: until
  };
}

/**
 * Whether this agency may generate marketing from inside the dashboard right
 * now, and why not when it may not. Trials are counted on the agency row, so
 * clearing browser storage does not hand out another one.
 */
export function marketingAccess(agency) {
  const plan = planFor(agency);
  if (plan.marketing) return { allowed: true, reason: 'plan', trialsLeft: null };
  const used = Number((agency && agency.marketing_trials_used) || 0);
  const left = Math.max(0, plan.marketingTrials - used);
  return {
    allowed: left > 0,
    reason: left > 0 ? 'trial' : 'upgrade_required',
    trialsLeft: left
  };
}

/**
 * Whether this agency may generate a Runway Reel right now.
 *
 * Separate from marketingAccess() because it answers a different question:
 * marketing access is "has this agency paid for the module", reel access is
 * "has this agency spent this month's video budget". A Pro agency passes the
 * first and can still fail the second.
 *
 * @param {object} agency  the agency row
 * @param {number} usedThisMonth  reel_jobs rows for this agency since the 1st,
 *   counted by the caller (api/reel.js) — plans.js stays free of DB access.
 */
export function reelAccess(agency, usedThisMonth) {
  const plan = planFor(agency);
  const limit = plan.reelsPerMonth || 0;
  const used = Number(usedThisMonth || 0);
  const left = Math.max(0, limit - used);
  if (limit === 0) return { allowed: false, reason: 'upgrade_required', left: 0, limit };
  return {
    allowed: left > 0,
    reason: left > 0 ? 'quota' : 'quota_exhausted',
    left,
    limit
  };
}

/** Client-safe view of a plan plus current usage. */
export function planStatus(agency, listingCount) {
  const plan = planFor(agency);
  const marketing = marketingAccess(agency);
  const limit = listingLimit(agency);
  return {
    plan: plan.id,
    label: plan.label,
    listingsUsed: listingCount,
    listingsLimit: limit === Infinity ? null : limit,
    photosPerListing: plan.photos,
    atListingLimit: listingCount >= limit,
    // A WebListo page's payment state, so the dashboard can say "activa hasta ..." and offer to pay or renew.
    mini: miniState(agency),
    // Drives the lock on the dashboard's Marketing button. The server enforces
    // the same rule in api/generate.js; this only decides what the UI shows.
    marketing: {
      included: plan.marketing,
      allowed: marketing.allowed,
      trialsLeft: marketing.trialsLeft,
      instagram: plan.instagram,
      // The dashboard shows "3 of 8 Reels left this month"; the count itself
      // comes from api/reel.js, which is the only place that queries reel_jobs.
      reelsPerMonth: plan.reelsPerMonth
    }
  };
}
