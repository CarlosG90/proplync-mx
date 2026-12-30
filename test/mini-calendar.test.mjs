/* WebListo · the owner's calendar (/agenda): days in the owner's zone, week and month, overlapping appointments,
   the range the server reads, and the address no customer page may take. No network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
globalThis.escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
await import('../mini/js/agenda-core.js');
const C = globalThis.WL_AGENDA;
const { agendaRange } = await import('../mini/api/_agenda.js');
const { cleanSlug } = await import('../mini/api/_slug.js');
const { uniqueSlug } = await import('../api/_lib/agency.js');

test('week: Monday to Sunday, across a year end; month: whole weeks', () => {
  assert.deepEqual(C.viewDays('week', '2027-01-03'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  const jan = C.viewDays('month', '2027-01-15');
  assert.deepEqual([jan[0], jan[jan.length - 1], jan.length], ['2026-12-28', '2027-01-31', 35]);
  assert.equal(C.viewDays('month', '2027-02-10').length, 28, 'February 2027 is four exact weeks');
  assert.equal(C.viewDays('month', '2027-08-10').length, 42);
});

test('moving: by day, week and month, without skipping short months', () => {
  assert.equal(C.step('day', '2026-12-31', 1), '2027-01-01');
  assert.equal(C.step('week', '2026-12-31', -1), '2026-12-24');
  assert.equal(C.step('month', '2027-01-31', 1), '2027-02-01');
  assert.equal(C.step('month', '2027-01-31', -1), '2026-12-01');
});

test('a day is the owner\'s: the same instant falls on different days in Cancún and Mexico City', () => {
  assert.equal(C.dateOf('2026-12-31T05:30:00Z', 'America/Cancun'), '2026-12-31');
  assert.equal(C.dateOf('2026-12-31T05:30:00Z', 'America/Mexico_City'), '2026-12-30');
  assert.equal(C.timeOf('2026-12-31T06:00:00Z', 'America/Mexico_City'), '00:00');
});

test('layout: overlapping appointments share the width, separate ones do not', () => {
  const at = (time, minutes) => ({ starts_at: '2026-12-30T' + time + ':00Z', minutes });
  const out = C.layout([at('16:00', 60), at('15:00', 90), at('18:00', 30), at('15:30', 15)], 'America/Mexico_City');
  assert.deepEqual(out.map((i) => [i.from, i.to, i.col, i.cols]), [[540, 630, 0, 2], [570, 585, 1, 2], [600, 660, 1, 2], [720, 750, 0, 1]]);
  assert.equal(C.layout([at('05:30', 120)], 'America/Mexico_City')[0].to, 1440, 'never past midnight');
});

test('hours shown: the working shifts, widened for anything outside them', () => {
  const cfg = { days: [1, 2, 3], start: '09:00', end: '18:00', hours: { 2: [['10:00', '13:00'], ['16:00', '20:30']] } };
  assert.deepEqual(C.shifts(cfg, '2026-12-29'), [[600, 780], [960, 1230]]);
  assert.deepEqual(C.shifts(cfg, '2027-01-03'), [], 'Sunday off');
  assert.deepEqual(C.hourRange(cfg, ['2026-12-28', '2026-12-29'], []), [9, 21]);
  assert.deepEqual(C.hourRange(cfg, ['2026-12-28'], [{ from: 430, to: 460 }]), [7, 18]);
  assert.deepEqual(C.hourRange(cfg, ['2027-01-03'], []), [9, 18], 'a day off still shows a grid');
});

test('an appointment\'s card escapes what clients typed', () => {
  const ui = C.ui({ tz: () => 'America/Cancun', services: () => [], business: () => 'X', t: (es) => es, isEn: () => false });
  const html = ui.item({ id: '1', starts_at: '2099-01-01T15:00:00Z', minutes: 60, status: 'requested', source: 'page', client_name: '<img src=x>', client_phone: '9841234567', note: '<b>' }, 'x');
  assert.ok(!html.includes('<img') && !html.includes('<b>'));
  assert.ok(html.includes('data-st="confirmed"') && html.includes('wa.me/529841234567'));
});

test('server range: both days included with a day of margin, 62 days at most', () => {
  assert.deepEqual(agendaRange({ from: '2026-10-26', to: '2026-11-01' }), { from: '2026-10-25T00:00:00.000Z', to: '2026-11-03T00:00:00.000Z' });
  assert.deepEqual(agendaRange({}, Date.parse('2026-12-30T00:00:00Z')), { from: '2026-10-29T00:00:00.000Z', to: null });
  for (const q of [{ from: '2026-01-01', to: '2026-12-01' }, { from: '2026-02-02', to: '2026-02-01' }, { from: '2026-02-30', to: '2026-03-01' }, { from: '2026-02-01' }, { from: 'x', to: 'y' }]) {
    assert.equal(agendaRange(q), null, JSON.stringify(q));
  }
});

test('/agenda belongs to the calendar: an owner cannot choose it and a sign-up cannot be given it', async () => {
  assert.equal(cleanSlug('Agenda').error, 'slug_reserved');
  const svc = (used) => ({ from: () => ({ select: () => ({ eq: (k, v) => ({ maybeSingle: async () => ({ data: used.includes(v) ? { id: 1 } : null }) }) }) }) });
  assert.equal(await uniqueSlug(svc([]), 'agenda'), 'agenda-2');
  assert.equal(await uniqueSlug(svc(['agenda-2']), 'agenda'), 'agenda-3');
  assert.equal(await uniqueSlug(svc([]), 'ana'), 'ana');
  assert.equal(await uniqueSlug(svc(['ana']), 'ana'), 'ana-2');
});

test('panel and calendar load the shared core; nothing of the old month grid is left', () => {
  const panel = readFileSync(new URL('../mini/panel.html', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../mini/agenda.html', import.meta.url), 'utf8');
  for (const h of [panel, page]) assert.ok(h.includes('/js/agenda-core.js'));
  assert.ok(!/renderCal|agForm|agItem|agPhone|agWa\(|agDate|ag-cal|ag-form/.test(panel));
  assert.ok(page.includes("location.replace('/panel?next=agenda')") && panel.includes("get('next') === 'agenda'"));
});
