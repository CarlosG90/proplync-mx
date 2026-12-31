-- Proplync.mx · 035 · WebListo Pro, stage 1: products and stock
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- A shop on WebListo Pro sells things it can run out of. Services (019) describe
-- what a business does and have no stock, so products are their own table.
--
-- ONE ROW PER VARIANT
-- "Croquetas 10 kg" and "Croquetas 20 kg" are two rows (same name, different
-- variant), each with its own price and stock. That is all a small shop needs,
-- and it keeps orders (stage 2) pointing at exactly one countable thing.
--
-- stock NULL = the shop doesn't count it (made to order, food).
--
-- READ-ONLY FOR THE BROWSER
-- Only a select policy: every write goes through the API (service role), which
-- checks the Pro plan. An owner's token alone can't add rows or change stock.
--
-- agencies.pro_until: WebListo Pro is paid up to this date (plans.js proActive).
-- Data is never deleted when it lapses.
-- Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

alter table agencies add column if not exists pro_until timestamptz;

create table if not exists mini_products (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  variant text check (variant is null or length(variant) <= 60),
  description text check (description is null or length(description) <= 400),
  price numeric(12,2) not null check (price >= 0),
  image text check (image is null or length(image) <= 1000),
  stock integer check (stock is null or stock >= 0),
  available boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mini_products_agency_idx on mini_products (agency_id, sort, created_at);

alter table mini_products enable row level security;
drop policy if exists mini_products_select_own on mini_products;
create policy mini_products_select_own on mini_products for select using (agency_id = get_my_agency_id());

-- The payments table accepts the Pro plan too, so a payment recorded for it is never rejected.
alter table mini_payments drop constraint if exists mini_payments_product_check;
alter table mini_payments add constraint mini_payments_product_check
  check (product in ('page', 'crm', 'starter', 'page_year', 'negocio', 'page_month', 'negocio_month', 'pro_month'));
