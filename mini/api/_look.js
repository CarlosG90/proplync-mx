/**
 * WebListo · the page's look: a theme and which sections show (agencies.look, supabase/026)
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Owners want the page to feel theirs without a designer. Five palettes with the same gold: navy (default), forest
 * and graphite are dark; white and rose are light ones for cafés, beauty and similar. And four sections an owner
 * can hide when they don't use them. Colour tokens live in p.html (:root[data-mpt=…]); this file only validates
 * what may be stored, so the page can trust it.
 * -----------------------------------------------------------------------------
 */
export const THEMES = ['navy', 'forest', 'graphite', 'white', 'rose'];
export const SECTIONS = ['menu', 'cards', 'material', 'qr'];
export const DEFAULT_LOOK = { theme: 'navy', hide: [] };

/** Stored value (or nothing) → a complete, safe look. Pure. */
export function lookOf(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return { theme: THEMES.includes(r.theme) ? r.theme : 'navy', hide: SECTIONS.filter((k) => Array.isArray(r.hide) && r.hide.includes(k)) };
}

/** The owner's form → a clean look, or { error }. Pure, for tests. */
export function cleanLook(body) {
  const b = body && typeof body === 'object' ? body : {};
  if (b.theme !== undefined && !THEMES.includes(b.theme)) return { error: 'invalid_theme' };
  if (b.hide !== undefined && (!Array.isArray(b.hide) || !b.hide.every((k) => SECTIONS.includes(k)))) return { error: 'invalid_hide' };
  return { look: lookOf(b) };
}

/** GET → the look · PUT { theme, hide } → saves it (the signed-in owner's own page). */
export async function handleLook(req, res, { auth, svc }) {
  if (req.method === 'GET') {
    const { data, error } = await svc.from('agencies').select('look').eq('id', auth.agencyId).maybeSingle();
    if (error) throw error;
    res.status(200).json({ look: lookOf(data && data.look), themes: THEMES, sections: SECTIONS });
    return;
  }
  if (req.method === 'PUT' || req.method === 'PATCH') {
    const { look, error } = cleanLook(req.body);
    if (error) { res.status(400).json({ error }); return; }
    const { error: uErr } = await svc.from('agencies').update({ look }).eq('id', auth.agencyId);
    if (uErr) throw uErr;
    res.status(200).json({ look });
    return;
  }
  res.status(405).json({ error: 'method_not_allowed' });
}
