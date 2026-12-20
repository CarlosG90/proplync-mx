-- 029 · WebListo: "Comercios y pymes" business type
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Shops and small businesses (stores, restaurants, distributors) were landing on
-- "Otro servicio", which suggests nothing and follows a generic CRM flow. They now
-- get their own template, `commerce` (mini/js/business-types.js), so the closed list
-- from 019 grows by one. The same list lives in api/_lib/listing-fields.js
-- (BUSINESS_TYPE_KEYS); test/mini-services.test.mjs fails if they disagree.
--
-- Apply BEFORE deploying the code that offers the option, or a save with it fails
-- this check. Idempotent: safe to run twice. Existing rows are untouched.
-- -----------------------------------------------------------------------------

alter table agencies drop constraint if exists agencies_business_type_check;
alter table agencies add constraint agencies_business_type_check
  check (business_type in ('real_estate', 'professional', 'trades', 'beauty', 'commerce', 'general'));
