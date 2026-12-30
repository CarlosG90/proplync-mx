/* A price per kilo (supabase/034): validation, link previews, the assistant's text, and the SQL check. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { buildModel, renderPage } = await import('../mini/api/page.js');
const { cleanService, PRICE_KINDS } = await import('../mini/api/_services.js');
const { cleanAiServices } = await import('../mini/api/_ai.js');
const { miniServiceFields } = await import('../api/onboard.js');

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SQL = read('supabase/034_price_per_kg.sql');

test('per_kg is accepted everywhere a price is saved, and the SQL check agrees', () => {
  const x = { title_es: 'Ropa', price: 21, price_kind: 'per_kg' };
  assert.equal(cleanService(x).service.price_kind, 'per_kg');
  assert.equal(miniServiceFields(x).price_kind, 'per_kg');
  assert.equal(cleanAiServices([x])[0].price_kind, 'per_kg');
  const inSql = SQL.match(/price_kind in \(([^)]+)\)/)[1].match(/'([a-z_0-9]+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(inSql, PRICE_KINDS);
});

test('a link to a per-kilo service previews "por kilo"', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const agency = { name: 'Lavandería', slug: 'lav', plan: 'mini', plan_expires_at: new Date(Date.now() + 864e5).toISOString(), business_type: 'general', services: [] };
  const model = buildModel(agency, [], Date.now(), { services: [{ id, title_es: 'Ropa', price: 21, price_kind: 'per_kg', currency: 'MXN' }] });
  assert.match(renderPage(read('mini/p.html'), model, { service: id }), /og:description" content="MXN \$21 por kilo/);
});
