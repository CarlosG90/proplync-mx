/**
 * WebListo · the owner's page link (slug)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * The link is generated from the name at signup ("estudio-valeria-2"). Owners print it on cards and QR codes,
 * so they want a short one they choose ("valeria"). GET ?action=slug-check&slug= tells them live whether it is
 * free; POST ?action=slug saves it. The old link stops working, so the panel says so before it saves.
 *
 * WHY A RESERVED LIST
 * The WebListo domain serves /:slug for pages and also /panel, /agenda, /privacidad, /terminos, /api…, so a page named
 * "panel" would shadow (or be shadowed by) a real route. Those names are refused.
 * -----------------------------------------------------------------------------
 */
export const RESERVED_SLUGS = new Set(['api', 'panel', 'agenda', 'analiticas', 'pedido', 'entrega', 'privacidad', 'terminos', 'pago', 'pagina', 'mini', 'css', 'js', 'img', 'favicon',
  'index', 'login', 'signup', 'admin', 'www', 'agencia', 'propiedad', 'propiedades', 'invitacion', 'search', 'static', 'assets', 'legal',
  'robots', 'sitemap', 'proplync', 'weblisto', 'soporte', 'ayuda', 'help', 'app', 'null', 'undefined']);

/** What the owner typed → a clean slug, or { error }. Pure, for tests. */
export function cleanSlug(input) {
  const s = String(input == null ? '' : input).trim().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  if (s.length < 3) return { error: 'slug_too_short' };
  if (s.length > 40) return { error: 'slug_too_long' };
  if (RESERVED_SLUGS.has(s)) return { error: 'slug_reserved' };
  return { slug: s };
}

/** GET ?slug= → { slug, available } · POST { slug } → changes the signed-in owner's link. */
export async function handleSlug(req, res, { auth, svc }) {
  const raw = req.method === 'GET' ? (req.query && req.query.slug) : (req.body && req.body.slug);
  const { slug, error } = cleanSlug(raw);
  if (error) { res.status(req.method === 'GET' ? 200 : 400).json(req.method === 'GET' ? { available: false, reason: error } : { error }); return; }
  const { data: mine, error: mErr } = await svc.from('agencies').select('id, slug').eq('id', auth.agencyId).maybeSingle();
  if (mErr) throw mErr;
  if (!mine) { res.status(404).json({ error: 'not_found' }); return; }
  const { data: taken, error: tErr } = await svc.from('agencies').select('id').eq('slug', slug).maybeSingle();
  if (tErr) throw tErr;
  const isMine = !!taken && taken.id === mine.id;
  if (req.method === 'GET') { res.status(200).json({ slug, available: !taken || isMine, current: isMine }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method_not_allowed' }); return; }
  if (taken && !isMine) { res.status(409).json({ error: 'slug_taken' }); return; }
  if (isMine) { res.status(200).json({ slug, changed: false }); return; }
  const { error: uErr } = await svc.from('agencies').update({ slug }).eq('id', auth.agencyId);
  if (uErr) {
    if (uErr.code === '23505') { res.status(409).json({ error: 'slug_taken' }); return; }
    throw uErr;
  }
  res.status(200).json({ slug, changed: true, previous: mine.slug });
}
