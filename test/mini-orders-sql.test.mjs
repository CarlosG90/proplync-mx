/* WebListo Pro, stage 2: the order functions of supabase/036 on a real, throwaway Postgres.
   Stock and money live in SQL, so a fake database would prove nothing. Skipped where Postgres isn't installed. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { noPostgres as skip, startPostgres, migration } from './helpers/postgres.mjs';

let pg;
const sql = (q) => pg.sql(q), fails = (q) => pg.fails(q), later = (q) => pg.later(q);

const AG = '11111111-0000-4000-8000-000000000001', B = '22222222-0000-4000-8000-000000000001';
const P = (n) => `33333333-0000-4000-8000-00000000000${n}`, Z = '44444444-0000-4000-8000-000000000001', ZB = '44444444-0000-4000-8000-000000000002';
let k = 0;
const key = () => `55555555-0000-4000-8000-${String(++k).padStart(12, '0')}`;
const place = (items, order = {}, expected = 0, agency = AG) => `select mini_place_order('${agency}', '${JSON.stringify(items)}', '${JSON.stringify({
  client_key: key(), method: 'pickup', payment: 'cash', name: 'Ana', phone: '2381112233', ...order })}', ${expected})`;
const stock = (n) => sql(`select stock from mini_products where id='${P(n)}'`);
const buy = (...a) => JSON.parse(sql(place(...a)));

before(() => {
  if (skip) return;
  pg = startPostgres(`
    create role anon; create role authenticated; create role service_role;
    create table agencies (id uuid primary key);
    create function get_my_agency_id() returns uuid language sql as 'select null::uuid';
    create table mini_payments (product text); create table mini_cases (source text constraint mini_cases_source_check check (true));
    ${migration('035_mini_products.sql')}\n${migration('036_mini_orders.sql')}\n${migration('036_mini_orders.sql')}
    insert into agencies values ('${AG}', now() + interval '9 days'), ('${B}', now() + interval '9 days');
    insert into mini_shop (agency_id, orders_on, min_order, pay_online) values ('${AG}', true, 50, true), ('${B}', true, 0, false);
    insert into mini_products (id, agency_id, name, price, stock) values
      ('${P(1)}','${AG}','Croquetas',450.50,3), ('${P(2)}','${AG}','Correa',180,null), ('${P(3)}','${AG}','Premio',60,1), ('${P(4)}','${B}','Ajeno',10,9), ('${P(5)}','${AG}','Dulce',5,null);
    insert into mini_delivery_zones (id, agency_id, name, key, fee) values ('${Z}','${AG}','Centro','centro',35), ('${ZB}','${B}','Centro','centro',1);`);
});
after(() => { if (pg) pg.stop(); });

test('the total comes from the tables, and a different total on screen is refused', { skip }, () => {
  const items = [{ id: P(1), qty: 1 }, { id: P(2), qty: 2 }], order = { method: 'delivery', zone_id: Z, address: 'Calle 1' };
  assert.match(fails(place(items, order, 1)), /total_changed[\s\S]*845\.50/);
  assert.equal(stock(1), '3', 'a refused order takes nothing');
  const o = buy(items, order, 845.5);
  assert.deepEqual([o.number, o.status, Number(o.subtotal), Number(o.fee), Number(o.total), o.zone_name], [1, 'new', 810.5, 35, 845.5, 'Centro']);
  assert.equal(stock(1), '2'); assert.equal(stock(2), '');
  assert.equal(sql(`select mini_cancel_order('${o.id}', '{new}')`), 't');
  assert.equal(sql(`select mini_cancel_order('${o.id}', '{new}')`), 'f');
  assert.equal(stock(1), '3', 'cancelling twice gives the pieces back once');
});

test('what the shop does not offer is refused', { skip }, () => {
  const one = [{ id: P(2), qty: 1 }];
  for (const [q, code] of [
    [place([], {}, 0), 'empty_cart'], [place([{ id: P(2), qty: 0 }], {}, 0), 'empty_cart'], [place([{ id: P(2), qty: -3 }], {}, 0), 'empty_cart'],
    [place([{ id: P(4), qty: 1 }], {}, 10), 'not_available'], [place([{ id: P(3), qty: 2 }], {}, 120), 'out_of_stock'],
    [place([{ id: P(5), qty: 1 }], {}, 5), 'below_minimum'], [place(one, { payment: 'transfer' }, 180), 'bad_payment'], [place(one, { payment: null }, 180), 'bad_payment'],
    [place(one, { method: 'drone' }, 180), 'bad_method'],
    [place(one, { method: 'delivery', zone_id: ZB }, 181), 'unknown_zone'], [place(one, { method: 'delivery' }, 180), 'unknown_zone']
  ]) assert.match(fails(q), new RegExp(code), code);
  sql(`update agencies set pro_until = now() - interval '1 day' where id='${AG}'`);
  assert.match(fails(place(one, {}, 180)), /orders_off/);
  sql(`update agencies set pro_until = now() + interval '9 days' where id='${AG}'`);
});

test('the last piece goes to one of ten buyers, and a double tap is one order', { skip }, async () => {
  const all = await Promise.all(Array.from({ length: 10 }, () => later(place([{ id: P(3), qty: 1 }], {}, 60))));
  assert.equal(all.filter((r) => r.code === 0).length, 1);
  assert.ok(all.filter((r) => r.code).every((r) => /out_of_stock/.test(r.err)));
  assert.equal(stock(3), '0');
  const same = place([{ id: P(1), qty: 1 }], {}, 450.5);
  const [a, b] = await Promise.all([later(same), later(same)]);
  assert.equal(JSON.parse(a.out).id, JSON.parse(b.out).id);
  assert.equal(stock(1), '2');
});

test('an unpaid online order expires and frees its pieces; a late payment takes them again or warns', { skip }, () => {
  const old = (id) => sql(`update mini_orders set expires_at = now() - interval '1 minute', mp_order_id = 'MP-${id}' where id='${id}'`);
  const row = (id) => sql(`select status, held, coalesce(attention,''), paid_at is not null from mini_orders where id='${id}'`);
  const one = buy([{ id: P(1), qty: 2 }], { payment: 'online' }, 901);
  assert.equal(one.status, 'pending_payment'); assert.equal(stock(1), '0');
  assert.equal(sql(`select mini_expire_orders('${AG}')`), '0', 'not before its time');
  old(one.id);
  assert.equal(sql(`select mini_expire_orders()`), '1'); assert.equal(sql(`select mini_expire_orders()`), '0');
  assert.equal(stock(1), '2');
  assert.equal(sql(`select mini_order_paid('${one.id}', 'MP-otra')`), 'not_found');
  assert.equal(sql(`select mini_order_paid('${one.id}', 'MP-${one.id}')`), 'late');
  assert.equal(row(one.id), 'new|t|late_payment|t'); assert.equal(stock(1), '0');
  assert.equal(sql(`select mini_order_paid('${one.id}', 'MP-${one.id}')`), 'repeated');

  sql(`update mini_products set stock = 1 where id='${P(1)}'`);
  const two = buy([{ id: P(1), qty: 1 }], { payment: 'online' }, 450.5);
  old(two.id); sql('select mini_expire_orders()');
  buy([{ id: P(1), qty: 1 }], {}, 450.5);
  assert.equal(sql(`select mini_order_paid('${two.id}', 'MP-${two.id}')`), 'late');
  assert.equal(row(two.id), 'new|f|late_payment_no_stock|t'); assert.equal(stock(1), '0');
  assert.equal(sql(`select mini_cancel_order('${two.id}', '{new}')`), 't');
  assert.equal(stock(1), '0', 'it held nothing, so it gives nothing back');
});

test('only the server may run the order functions, and every table has RLS', { skip }, () => {
  for (const role of ['anon', 'authenticated']) {
    assert.match(fails(`set role ${role}; select mini_expire_orders()`), /permission denied/);
    assert.match(fails(`set role ${role}; ${place([{ id: P(2), qty: 1 }], {}, 180)}`), /permission denied/);
  }
  assert.equal(sql(`select count(*) from pg_class where relname in ('mini_shop','mini_delivery_zones','mini_couriers','mini_orders','mini_order_items','mini_push') and relrowsecurity`), '6');
});
