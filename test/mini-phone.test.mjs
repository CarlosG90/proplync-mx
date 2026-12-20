// WebListo WhatsApp numbers (mini/js/phone.js): what the owner types → what is saved for wa.me.
// The file is a classic browser script, so it runs in a vm with a fake window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {}, String };
vm.runInNewContext(readFileSync(new URL('../mini/js/phone.js', import.meta.url), 'utf8'), ctx);
const { normalize, matchDial } = ctx.window.WL_PHONE;

test('México: the number as people share it gets +52 (the raices-de-plata case)', () => {
  assert.equal(normalize('52', '238 222 4306'), '+52 2382224306');
  assert.equal(normalize('52', '(998) 123-4567'), '+52 9981234567');
  assert.equal(normalize('52', '52 998 123 4567'), '+52 9981234567');
  assert.equal(normalize('52', '521 998 123 4567'), '+52 9981234567');
  assert.equal(normalize('52', '044 998 123 4567'), '+52 9981234567');
});

test('a number typed with its own + code is kept, whatever the picker says', () => {
  assert.equal(normalize('52', '+353 87 123 4567'), '+353 871234567');
  assert.equal(normalize('52', '0034 612 345 678'), '+34 612345678');
  assert.equal(normalize('1', '+52 998 123 4567'), '+52 9981234567');
});

test('other countries: national trunk 0 dropped, code typed without + not doubled', () => {
  assert.equal(normalize('353', '087 123 4567'), '+353 871234567');
  assert.equal(normalize('34', '612 345 678'), '+34 612345678');
  assert.equal(normalize('34', '34612345678'), '+34 612345678');
  assert.equal(normalize('1', '(305) 555-0123'), '+1 3055550123');
});

test('empty stays empty; longest dial code wins', () => {
  assert.equal(normalize('52', '   '), '');
  assert.equal(matchDial('353871234567'), '353');
  assert.equal(matchDial('529981234567'), '52');
});
