-- Proplync.mx · 030 · WebListo: the new plans and the renewal notices
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- 1. mini_payments only accepted 'page' and 'crm'. The plans on sale are now
--    starter (promotional month), page, page_year and negocio (api/_lib/plans.js
--    MINI_PLANS). Without this, a paid order could not be recorded.
-- 2. mini_reminders: one row per renewal notice sent. The unique key is the lock:
--    a job that runs twice, or two at once, can't email the same notice again.
--    It includes the expiry date, so a renewed page gets its notices next period.
--
-- Idempotent: safe to run twice. Service role only (RLS on, no policies).
-- -----------------------------------------------------------------------------

alter table mini_payments drop constraint if exists mini_payments_product_check;
alter table mini_payments add constraint mini_payments_product_check
  check (product in ('page', 'crm', 'starter', 'page_year', 'negocio'));

create table if not exists mini_reminders (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  kind text not null check (kind in ('d10', 'd3', 'd0')),
  expires_on date not null,
  created_at timestamptz not null default now(),
  unique (agency_id, kind, expires_on)
);

alter table mini_reminders enable row level security;
revoke all on mini_reminders from anon, authenticated;
