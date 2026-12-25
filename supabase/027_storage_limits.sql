-- Proplync.mx · 027 · Storage: what the public listing-photos bucket accepts
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- listing-photos is public and had no type or size limit. The storage policies only check the folder
-- (<agency_id>/...), so any signed-in member, including a self-serve WebListo account, could upload an HTML or
-- SVG file, or a 500 MB video, and get a public URL on our Supabase domain to phish from or host for free.
-- Supabase checks these two columns on every upload, the service role included.
--
-- WHAT THE APPS UPLOAD (keep this list in sync before narrowing it)
--   image/jpeg  every WebListo photo, logo and cover (mini/index.html, mini/panel.html); watermarked listing photos
--   image/png, image/webp, image/avif   the dashboard keeps these formats (dashboard.html ALLOWED_IMAGE_TYPES);
--               WebListo material keeps png/webp; Instagram renders are png/jpeg (api/instagram-publish.js)
--   application/pdf  WebListo material (mini/panel.html uploadAsset, max 15 MB)
-- The size cap is the biggest of those: 15 MB for a WebListo PDF (images stop at 8 MB in the browser).
--
-- WHY NOT SVG OR GIF
-- SVG can carry script; nothing we ship uploads it. GIF is not offered by any picker.
-- Idempotent: it sets the same values each time it runs.
-- -----------------------------------------------------------------------------
update storage.buckets
   set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'application/pdf'],
       file_size_limit    = 15728640   -- 15 MB
 where id = 'listing-photos';
