/**
 * Proplync.mx · a WebListo owner who chose "chat only" (supabase/032)
 * WHY: PropLync's agency and property routes read the same rows as the WebListo
 * page, so they must not hand out a number the owner hid there. Before 032 the
 * column doesn't exist and nothing is hidden.
 */
export async function numberHidden(svc, agencyId, plan) {
  if (String(plan || '').toLowerCase() !== 'mini') return false;
  const { data, error } = await svc.from('mini_bot').select('contact_mode').eq('agency_id', agencyId).maybeSingle();
  return !error && !!data && data.contact_mode === 'chat';
}
