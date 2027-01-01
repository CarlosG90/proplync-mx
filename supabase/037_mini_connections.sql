-- Proplync.mx · 037 · WebListo Pro: the shop's own Mercado Pago account
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Stage 4 of WebListo Pro. The buyer's money goes straight to the shop: orders
-- are created with the shop's own credentials (Mercado Pago OAuth), and WebListo
-- never touches it.
--
-- WHY secret IS ENCRYPTED AND THERE IS NO POLICY
-- It can charge in the shop's name. It is encrypted by the server with a key that
-- lives only in Vercel (MINI_SECRETS_KEY), so a copy of this table is useless, and
-- no browser role can read the row at all. The panel only learns "connected".
--
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

create table if not exists mini_connections (
  agency_id uuid primary key references agencies(id) on delete cascade,
  provider text not null default 'mercadopago' check (provider = 'mercadopago'),
  account_id text not null,
  secret text not null,
  expires_at timestamptz not null,
  live_mode boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table mini_connections enable row level security;   -- no policy: server only
revoke all on mini_connections from anon, authenticated;
