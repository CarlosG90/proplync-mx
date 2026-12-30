-- Proplync.mx · 034 · WebListo: a price per kilo
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Laundries, and shops that sell by weight, charge by the kilo. With only
-- 'fixed' the page showed "MXN $21" and the visitor could not tell it was per
-- kilo. price_kind gains 'per_kg' next to 'per_m2'. Idempotent.
-- -----------------------------------------------------------------------------
alter table mini_services drop constraint if exists mini_services_price_kind_check;
alter table mini_services add constraint mini_services_price_kind_check
  check (price_kind in ('fixed', 'from', 'per_m2', 'per_kg', 'quote'));
