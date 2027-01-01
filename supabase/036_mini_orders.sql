-- Proplync.mx · 036 · WebListo Pro: orders and local delivery
-- -----------------------------------------------------------------------------
-- WHY THIS EXISTS
-- Stage 2 of WebListo Pro. A buyer fills a cart on the shop's page, sees the
-- delivery fee for their colonia and places an order; the shop accepts it, hands
-- it to a courier and the buyer follows it.
--
-- WHY mini_place_order IS A DATABASE FUNCTION
-- Two buyers can want the last piece in the same second. Checking stock and
-- taking it must be one step, with the product rows locked. The same function
-- reads every price, the fee and the minimum from the tables, so a total can't
-- come from a browser or from the assistant. p_expected is what the buyer saw:
-- if the shop changed a price meanwhile, the order is refused and shown again.
--
-- WHY held
-- True while the order's pieces are out of mini_products.stock. Cancelling and
-- expiring give them back once, whatever order the calls arrive in.
--
-- WHY THE LINKS ARE NOT STORED
-- /pedido and /entrega open with a signature of the order id and a random salt
-- (mini/api/_orders.js). Changing courier_salt kills the previous courier's link.
--
-- Money functions run only as service_role. Owners read their rows; every write
-- goes through the API. Idempotent: safe to run twice.
-- -----------------------------------------------------------------------------

create table if not exists mini_shop (
  agency_id uuid primary key references agencies(id) on delete cascade,
  orders_on boolean not null default false,
  delivery boolean not null default true,
  pickup boolean not null default true,
  min_order numeric(12,2) not null default 0 check (min_order >= 0),
  -- 0 = Sunday … 6 = Saturday; times are the shop's own.
  days smallint[] not null default '{1,2,3,4,5,6}',
  from_time text not null default '09:00' check (from_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  to_time text not null default '19:00' check (to_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  tz text not null default 'America/Mexico_City',
  eta text check (eta is null or length(eta) <= 80),
  pickup_address text check (pickup_address is null or length(pickup_address) <= 200),
  pay_cash boolean not null default true,
  pay_transfer boolean not null default false,
  pay_online boolean not null default false,
  transfer_info text check (transfer_info is null or length(transfer_info) <= 400),
  last_number integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists mini_delivery_zones (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  -- The name without accents or capitals, so a colonia is never listed twice.
  key text not null,
  fee numeric(12,2) not null check (fee >= 0),
  created_at timestamptz not null default now(),
  unique (agency_id, key)
);

create table if not exists mini_couriers (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  phone text not null check (length(phone) <= 30),
  created_at timestamptz not null default now()
);
create index if not exists mini_couriers_agency_idx on mini_couriers (agency_id);

create table if not exists mini_orders (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  number integer not null,
  -- The browser's own id for this attempt: a double tap or a retry returns the same order.
  client_key uuid not null,
  status text not null check (status in ('pending_payment', 'new', 'accepted', 'on_way', 'ready', 'delivered', 'cancelled', 'expired')),
  method text not null check (method in ('delivery', 'pickup')),
  payment text not null check (payment in ('cash', 'transfer', 'online')),
  paid_at timestamptz,
  held boolean not null default true,
  -- Paid after it expired and a piece was already sold: the owner must decide.
  attention text check (attention is null or length(attention) <= 200),
  customer_name text not null check (length(customer_name) between 1 and 120),
  customer_phone text not null check (length(customer_phone) <= 30),
  customer_email text check (customer_email is null or length(customer_email) <= 160),
  zone_id uuid references mini_delivery_zones(id) on delete set null,
  zone_name text,
  address text check (address is null or length(address) <= 300),
  notes text check (notes is null or length(notes) <= 400),
  subtotal numeric(12,2) not null check (subtotal >= 0),
  fee numeric(12,2) not null default 0 check (fee >= 0),
  total numeric(12,2) not null check (total >= 0),
  courier_id uuid references mini_couriers(id) on delete set null,
  salt uuid not null default gen_random_uuid(),
  courier_salt uuid not null default gen_random_uuid(),
  mp_order_id text unique,
  pay_url text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agency_id, number),
  unique (agency_id, client_key)
);
create index if not exists mini_orders_agency_idx on mini_orders (agency_id, created_at desc);
create index if not exists mini_orders_expiry_idx on mini_orders (expires_at) where status = 'pending_payment';

create table if not exists mini_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references mini_orders(id) on delete cascade,
  agency_id uuid not null references agencies(id) on delete cascade,
  product_id uuid references mini_products(id) on delete set null,
  -- Copied: the order keeps what was bought even if the product changes or is deleted.
  name text not null,
  variant text,
  price numeric(12,2) not null,
  qty integer not null check (qty between 1 and 99),
  -- Whether this line took pieces from a counted product.
  counted boolean not null default false
);
create index if not exists mini_order_items_order_idx on mini_order_items (order_id);

create table if not exists mini_push (
  endpoint text primary key check (length(endpoint) <= 1000),
  agency_id uuid not null references agencies(id) on delete cascade,
  keys jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists mini_push_agency_idx on mini_push (agency_id);

alter table mini_shop enable row level security;
alter table mini_delivery_zones enable row level security;
alter table mini_couriers enable row level security;
alter table mini_orders enable row level security;
alter table mini_order_items enable row level security;
alter table mini_push enable row level security;   -- no policy: server only
drop policy if exists mini_shop_select_own on mini_shop;
create policy mini_shop_select_own on mini_shop for select using (agency_id = get_my_agency_id());
drop policy if exists mini_delivery_zones_select_own on mini_delivery_zones;
create policy mini_delivery_zones_select_own on mini_delivery_zones for select using (agency_id = get_my_agency_id());
drop policy if exists mini_couriers_select_own on mini_couriers;
create policy mini_couriers_select_own on mini_couriers for select using (agency_id = get_my_agency_id());
drop policy if exists mini_orders_select_own on mini_orders;
create policy mini_orders_select_own on mini_orders for select using (agency_id = get_my_agency_id());
drop policy if exists mini_order_items_select_own on mini_order_items;
create policy mini_order_items_select_own on mini_order_items for select using (agency_id = get_my_agency_id());

-- A buyer becomes a client in the CRM.
alter table mini_cases drop constraint if exists mini_cases_source_check;
alter table mini_cases add constraint mini_cases_source_check check (source in ('manual', 'whatsapp', 'agenda', 'order'));

/* Give an order's pieces back, once. The caller holds the order's row lock. */
create or replace function mini_release_stock(p_order uuid)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from mini_products p join mini_order_items i on i.product_id = p.id
    where i.order_id = p_order and i.counted order by p.id for update of p;
  -- stock is not null: the owner may have stopped counting this product since.
  update mini_products p set stock = p.stock + i.qty, updated_at = now()
    from (select product_id, sum(qty)::int as qty from mini_order_items where order_id = p_order and counted group by product_id) i
    where p.id = i.product_id and p.stock is not null;
  update mini_orders set held = false where id = p_order;
end;
$$;

/* Online payments nobody finished: 30 minutes later the pieces go back on sale. */
create or replace function mini_expire_orders(p_agency uuid default null)
returns integer language plpgsql set search_path = public as $$
declare o record; n integer := 0;
begin
  for o in select id, held from mini_orders
    where status = 'pending_payment' and expires_at < now() and (p_agency is null or agency_id = p_agency)
    order by id for update skip locked
  loop
    if o.held then perform mini_release_stock(o.id); end if;
    update mini_orders set status = 'expired', updated_at = now() where id = o.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

/* The API runs mini_expire_orders first, in its own transaction: done in here, it would lock products out of
   order and could deadlock with a cancellation.
   Places an order or raises a code the API passes on: orders_off, empty_cart, not_available, out_of_stock,
   unknown_zone, below_minimum, bad_method, bad_payment, total_changed. */
create or replace function mini_place_order(p_agency uuid, p_items jsonb, p_order jsonb, p_expected numeric)
returns jsonb language plpgsql set search_path = public as $$
declare
  s mini_shop%rowtype; o mini_orders%rowtype; z mini_delivery_zones%rowtype; r record;
  v_sub numeric(12,2) := 0; v_fee numeric(12,2) := 0; v_n integer := 0;
  v_method text := p_order->>'method'; v_pay text := p_order->>'payment';
begin
  -- Locking the shop's row first gives each order its number and makes orders of one shop queue up.
  select * into s from mini_shop where agency_id = p_agency for update;
  if not found or not s.orders_on
    or not exists (select 1 from agencies where id = p_agency and pro_until > now()) then
    raise exception 'orders_off';
  end if;
  select * into o from mini_orders where agency_id = p_agency and client_key = (p_order->>'client_key')::uuid;
  if found then return to_jsonb(o) || jsonb_build_object('repeated', true); end if;

  if v_method is null or not ((v_method = 'delivery' and s.delivery) or (v_method = 'pickup' and s.pickup)) then raise exception 'bad_method'; end if;
  if v_pay is null or not ((v_pay = 'cash' and s.pay_cash) or (v_pay = 'transfer' and s.pay_transfer) or (v_pay = 'online' and s.pay_online)) then raise exception 'bad_payment'; end if;

  for r in
    select x.id as wanted, x.qty, p.id, p.name, p.price, p.stock, p.available
    from (select (e->>'id')::uuid as id, sum((e->>'qty')::int)::int as qty from jsonb_array_elements(p_items) e group by 1) x
    left join mini_products p on p.id = x.id and p.agency_id = p_agency
    order by x.id
  loop
    if r.qty < 1 or r.qty > 99 then raise exception 'empty_cart'; end if;
    if r.id is null then raise exception 'not_available' using detail = r.wanted::text; end if;
    -- Read again under the lock: another order may have just taken the last one.
    select id, name, price, stock, available into r.id, r.name, r.price, r.stock, r.available from mini_products where id = r.wanted for update;
    if r.id is null or not r.available then raise exception 'not_available' using detail = r.wanted::text; end if;
    if r.stock is not null and r.stock < r.qty then raise exception 'out_of_stock' using detail = r.wanted::text; end if;
    v_sub := v_sub + r.price * r.qty;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'empty_cart'; end if;
  if v_sub < s.min_order then raise exception 'below_minimum' using detail = s.min_order::text; end if;

  if v_method = 'delivery' then
    select * into z from mini_delivery_zones where id = nullif(p_order->>'zone_id', '')::uuid and agency_id = p_agency;
    if not found then raise exception 'unknown_zone'; end if;
    v_fee := z.fee;
  end if;
  if p_expected is distinct from v_sub + v_fee then raise exception 'total_changed' using detail = (v_sub + v_fee)::text; end if;

  update mini_shop set last_number = last_number + 1 where agency_id = p_agency returning last_number into v_n;
  insert into mini_orders (agency_id, number, client_key, status, method, payment, customer_name, customer_phone, customer_email,
      zone_id, zone_name, address, notes, subtotal, fee, total, expires_at)
    values (p_agency, v_n, (p_order->>'client_key')::uuid, case when v_pay = 'online' then 'pending_payment' else 'new' end, v_method, v_pay,
      p_order->>'name', p_order->>'phone', p_order->>'email', z.id, z.name, case when v_method = 'delivery' then p_order->>'address' end, p_order->>'notes',
      v_sub, v_fee, v_sub + v_fee, case when v_pay = 'online' then now() + interval '30 minutes' end)
    returning * into o;
  insert into mini_order_items (order_id, agency_id, product_id, name, variant, price, qty, counted)
    select o.id, p_agency, p.id, p.name, p.variant, p.price, x.qty, p.stock is not null
    from (select (e->>'id')::uuid as id, sum((e->>'qty')::int)::int as qty from jsonb_array_elements(p_items) e group by 1) x
    join mini_products p on p.id = x.id;
  update mini_products p set stock = p.stock - i.qty, updated_at = now()
    from mini_order_items i where i.order_id = o.id and i.counted and p.id = i.product_id;
  return to_jsonb(o);
end;
$$;

/* Cancel from any open state; the pieces go back. p_from limits it (a buyer can only cancel what the shop hasn't accepted).
   A paid online order is never cancelled here by the buyer: the money has to be returned by the shop. */
create or replace function mini_cancel_order(p_order uuid, p_from text[])
returns boolean language plpgsql set search_path = public as $$
declare o mini_orders%rowtype;
begin
  select * into o from mini_orders where id = p_order for update;
  if not found or not (o.status = any(p_from)) then return false; end if;
  if o.held then perform mini_release_stock(o.id); end if;
  update mini_orders set status = 'cancelled', updated_at = now() where id = o.id;
  return true;
end;
$$;

/* Mercado Pago approved the payment. Applied once. If the 30 minutes had passed, the pieces are taken again;
   if one is gone, the order still counts as paid and the owner is told, because the buyer's money is real. */
create or replace function mini_order_paid(p_order uuid, p_mp_order text)
returns text language plpgsql set search_path = public as $$
declare o mini_orders%rowtype; short boolean;
begin
  select * into o from mini_orders where id = p_order and mp_order_id = p_mp_order for update;
  if not found then return 'not_found'; end if;
  if o.paid_at is not null then return 'repeated'; end if;
  if o.status = 'pending_payment' then
    update mini_orders set status = 'new', paid_at = now(), expires_at = null, updated_at = now() where id = o.id;
    return 'paid';
  end if;
  if o.status not in ('expired', 'cancelled') then
    update mini_orders set paid_at = now(), updated_at = now() where id = o.id;
    return 'paid';
  end if;
  perform 1 from mini_products p join mini_order_items i on i.product_id = p.id
    where i.order_id = o.id and i.counted order by p.id for update of p;
  -- A deleted product counts as gone; one no longer counted is fine.
  select exists (select 1 from mini_order_items i left join mini_products p on p.id = i.product_id
    where i.order_id = o.id and i.counted and (p.id is null or (p.stock is not null and p.stock < i.qty))) into short;
  if not short then
    update mini_products p set stock = p.stock - i.qty, updated_at = now()
      from mini_order_items i where i.order_id = o.id and i.counted and p.id = i.product_id and p.stock is not null;
  end if;
  update mini_orders set status = 'new', paid_at = now(), expires_at = null, held = not short, updated_at = now(),
    attention = case when short then 'late_payment_no_stock' else 'late_payment' end where id = o.id;
  return 'late';
end;
$$;

revoke all on function mini_release_stock(uuid) from public, anon, authenticated;
revoke all on function mini_expire_orders(uuid) from public, anon, authenticated;
revoke all on function mini_place_order(uuid, jsonb, jsonb, numeric) from public, anon, authenticated;
revoke all on function mini_cancel_order(uuid, text[]) from public, anon, authenticated;
revoke all on function mini_order_paid(uuid, text) from public, anon, authenticated;
grant execute on function mini_release_stock(uuid) to service_role;
grant execute on function mini_expire_orders(uuid) to service_role;
grant execute on function mini_place_order(uuid, jsonb, jsonb, numeric) to service_role;
grant execute on function mini_cancel_order(uuid, text[]) to service_role;
grant execute on function mini_order_paid(uuid, text) to service_role;
