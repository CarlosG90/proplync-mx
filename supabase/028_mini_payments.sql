-- 028 · PropLync Mini: payments received through Mercado Pago
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Mercado Pago notifies the webhook (mini/api/pay.js) several times per payment and retries
-- on any error. One row per Mercado Pago payment id, unique, makes a payment activate a page
-- (or the client list) exactly once: the insert is the lock (mini/api/_mercadopago.js).
-- It is also the record of what was paid, for support and taxes.
--
-- WHY ON DELETE RESTRICT
-- A payment is a money record: deleting an agency must not erase it silently. Delete the
-- payments on purpose (after the tax retention period) before deleting the agency.
--
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

create table if not exists mini_payments (
  id uuid primary key default gen_random_uuid(),
  mp_payment_id text not null unique,
  agency_id uuid not null references agencies(id) on delete restrict,
  product text not null check (product in ('page', 'crm')),
  amount numeric(10, 2) not null check (amount > 0),
  currency text not null default 'MXN' check (currency = 'MXN'),
  status text not null,
  live_mode boolean not null default true,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mini_payments_agency_idx on mini_payments (agency_id, created_at desc);

-- The owner may read their own payments; only the webhook (service role) writes.
alter table mini_payments enable row level security;
drop policy if exists mini_payments_select_own on mini_payments;
create policy mini_payments_select_own on mini_payments for select using (agency_id = get_my_agency_id());
