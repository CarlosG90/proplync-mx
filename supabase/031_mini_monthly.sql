-- Proplync.mx · 031 · WebListo: the monthly plans
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- mini_payments only accepts the products listed in 030. Without 'page_month' and
-- 'negocio_month' a paid monthly order could not be recorded, so the page would
-- not switch on. Apply BEFORE deploying the code that sells them.
--
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

alter table mini_payments drop constraint if exists mini_payments_product_check;
alter table mini_payments add constraint mini_payments_product_check
  check (product in ('page', 'crm', 'starter', 'page_year', 'negocio', 'page_month', 'negocio_month'));
