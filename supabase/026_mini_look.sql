-- Proplync.mx · 026 · WebListo: the page's look (theme + which sections show)
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Owners want their page to feel theirs without a designer: one of three palettes inside PropLync's navy/gold
-- family, and the freedom to hide what they don't use (the drop-down menu, the service cards, the material, the
-- QR). Stored as { "theme": "navy|forest|graphite", "hide": ["menu","cards","material","qr"] }; null = the default
-- look with everything shown. Validated in mini/api/_look.js. Idempotent.
-- -----------------------------------------------------------------------------
alter table agencies add column if not exists look jsonb;
