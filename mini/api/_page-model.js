/**
 * WebListo · what a public page shows (shared by api/page.js and api/panel.js)
 * -----------------------------------------------------------------------------
 * WHY A SEPARATE FILE
 * page.js reads the p.html template when it loads, which only its own function
 * bundle carries (vercel.json includeFiles). The panel's preview needs the same
 * model, so the model lives here and both functions import it.
 * -----------------------------------------------------------------------------
 */

import { pageActive, MINI_PLANS, starterBlocked } from './_proplync/_lib/plans.js';
import { typeFor } from './_business-types.js';
import { lookOf } from './_look.js';

export const AGENCY_FIELDS = 'id, name, slug, logo_url, cover_url, primary_color, whatsapp_number, phone, ' +
  'public_email, address, maps_url, services, bio, business_type, profession, instagram, facebook, tiktok, website, agenda, look, plan, plan_expires_at';
export const LISTING_FIELDS = 'public_id, title_es, title_en, town, neighborhood, bedrooms, bathrooms, size, ' +
  'parking, operation, currency, amount, image, images, features, description_es, description_en, property_type';

/** What the page shows, from the rows. Internal columns never reach the browser. Pure, for tests.
 *  `services` are the published mini_services rows (supabase/019); business_type picks the template. */
export function buildModel(agency, listings, now = Date.now(), { preview = false, services = [], assets = [], chat = null, store = null } = {}) {
  if (!agency) return { state: 'not_found' };
  const active = pageActive(agency, now);
  const type = typeFor(agency.business_type);
  const card = {
    name: agency.name || '', slug: agency.slug, business_type: type.key,
    logo_url: agency.logo_url || null, cover_url: agency.cover_url || null, primary_color: agency.primary_color || null
  };
  if (!active && !preview) return { state: 'paused', agency: card, listings: [], services: [], assets: [] };
  // "Chat only": the number never reaches the browser. The call button too, since it is usually the same number.
  const noNumber = !!chat && chat.mode === 'chat';
  return {
    state: active ? 'active' : 'preview',
    agency: {
      ...card,
      whatsapp_number: (!noNumber && agency.whatsapp_number) || null, phone: (!noNumber && agency.phone) || null,
      public_email: agency.public_email || null, address: agency.address || null, maps_url: agency.maps_url || null,
      services: Array.isArray(agency.services) ? agency.services : [], bio: agency.bio || '',
      profession: agency.profession || '', instagram: agency.instagram || null, facebook: agency.facebook || null,
      tiktok: agency.tiktok || null, website: agency.website || null,
      // Only whether to show "Agendar cita"; the free times come from mini/api/agenda.js.
      agenda_on: !!(agency.agenda && agency.agenda.enabled),
      look: lookOf(agency.look)
    },
    ...(chat ? { chat } : {}),
    // WebListo Pro's products (api/_products.js loadStore): only present when there is something to sell.
    ...(store ? { store } : {}),
    listings: (listings || []).map((l) => ({ ...l })),
    services: (services || []).map((x) => ({ ...x })),
    // The owner's infographics and PDFs (mini_assets, supabase/020).
    assets: (assets || []).map((x) => ({ id: x.id, url: x.url, kind: x.kind, title: x.title || null, service_id: x.service_id || null })),
    ...(active ? {} : { publish: { price: MINI_PLANS[starterBlocked(agency, now) ? 'page_month' : 'starter'].amount } })
  };
}

