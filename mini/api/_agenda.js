/**
 * WebListo · "Agendar cita": the owner's settings, the free times, one request
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * Clients book from the WebListo page (mini/api/agenda.js); the owner approves in the
 * panel (mini/api/panel.js ?resource=agenda). This file is the shared, pure part:
 * what settings are allowed, which times are free, and what a request must carry.
 *
 * WHY TIME ZONES
 * Mexico has several (Cancún is UTC-5, CDMX UTC-6, Tijuana UTC-8 most of the
 * year). The owner's hours are local; appointments are stored as UTC instants
 * (mini_appointments.starts_at) and shown back in the owner's zone. Offsets come
 * from Intl, so a zone that changes rules stays right without code changes.
 * -----------------------------------------------------------------------------
 */

export const TIME_ZONES = ['America/Mexico_City', 'America/Cancun', 'America/Merida', 'America/Monterrey',
  'America/Chihuahua', 'America/Mazatlan', 'America/Hermosillo', 'America/Tijuana'];
export const DEFAULT_AGENDA = { enabled: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', slot: 60, ahead: 30, notice: 2, tz: 'America/Mexico_City' };
export const APPOINTMENT_FIELDS = 'id, service_id, starts_at, minutes, client_name, client_phone, note, status, source, created_at';
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PHONE = /^[0-9+()\-\s]{6,30}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mins = (s) => { const m = HHMM.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const hhmm = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');

/** Stored settings (or nothing) → complete settings. Pure. */
export function agendaConfig(raw) {
  return { ...DEFAULT_AGENDA, ...(raw && typeof raw === 'object' ? raw : {}) };
}

/** The owner's form → clean settings, or { error }. Pure, for tests. */
export function cleanAgenda(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  if (b.enabled !== undefined) { if (typeof b.enabled !== 'boolean') return { error: 'invalid_enabled' }; out.enabled = b.enabled; }
  if (b.days !== undefined) {
    if (!Array.isArray(b.days) || !b.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return { error: 'invalid_days' };
    out.days = [...new Set(b.days)].sort();
    if (!out.days.length) return { error: 'invalid_days' };
  }
  for (const k of ['start', 'end']) if (b[k] !== undefined) { if (!HHMM.test(String(b[k]))) return { error: 'invalid_' + k }; out[k] = b[k]; }
  if (b.slot !== undefined) { if (![15, 20, 30, 45, 60, 90, 120].includes(b.slot)) return { error: 'invalid_slot' }; out.slot = b.slot; }
  if (b.ahead !== undefined) { if (!Number.isInteger(b.ahead) || b.ahead < 1 || b.ahead > 90) return { error: 'invalid_ahead' }; out.ahead = b.ahead; }
  if (b.notice !== undefined) { if (!Number.isInteger(b.notice) || b.notice < 0 || b.notice > 72) return { error: 'invalid_notice' }; out.notice = b.notice; }
  // Hours per day (null = the same every day): { "6": [["10:00","14:00"], ["16:00","20:00"]] }.
  if (b.hours !== undefined) {
    if (b.hours === null) out.hours = null;
    else {
      if (typeof b.hours !== 'object' || Array.isArray(b.hours)) return { error: 'invalid_hours' };
      out.hours = {};
      for (const [day, shifts] of Object.entries(b.hours)) {
        if (!/^[0-6]$/.test(day) || !Array.isArray(shifts) || shifts.length < 1 || shifts.length > 2) return { error: 'invalid_hours' };
        let after = 0;
        for (const x of shifts) {
          if (!Array.isArray(x) || x.length !== 2 || !HHMM.test(String(x[0])) || !HHMM.test(String(x[1]))) return { error: 'invalid_hours' };
          if (mins(x[0]) < after || mins(x[1]) - mins(x[0]) < 15) return { error: 'invalid_hours' };
          after = mins(x[1]);
        }
        out.hours[day] = shifts.map((x) => [x[0], x[1]]);
      }
    }
  }
  if (b.tz !== undefined) { if (!TIME_ZONES.includes(b.tz)) return { error: 'invalid_tz' }; out.tz = b.tz; }
  const merged = { ...DEFAULT_AGENDA, ...out };
  if ((out.start !== undefined || out.end !== undefined) && mins(merged.end) - mins(merged.start) < 15) return { error: 'invalid_hours' };
  return { agenda: out };
}

/** Minutes a zone is ahead of UTC at an instant (negative for Mexico). */
export function tzOffset(tz, instant) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(instant)).reduce((a, x) => (a[x.type] = x.value, a), {});
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60000);
}
/** A local date + time in a zone → the UTC instant (ms). */
export function localToUtc(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d, Math.floor(mins(time) / 60), mins(time) % 60);
  const first = guess - tzOffset(tz, guess) * 60000;
  return guess - tzOffset(tz, first) * 60000;
}
/** A UTC instant → { date: 'YYYY-MM-DD', time: 'HH:MM', weekday 0-6 } in a zone. */
export function utcToLocal(instant, tz) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
    .formatToParts(new Date(instant)).reduce((a, x) => (a[x.type] = x.value, a), {});
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

/** Stored appointments (or bare instants) → [start, end) in ms. Pure. */
export function busySpans(taken, slot) {
  return (taken || []).map((x) => {
    const row = x && typeof x === 'object' && !(x instanceof Date) ? x : { starts_at: x };
    const from = new Date(row.starts_at).getTime();
    return [from, from + (row.minutes || slot) * 60000];
  });
}
export const overlaps = (spans, at, minutes) => spans.some(([from, to]) => at < to && at + minutes * 60000 > from);

/**
 * The free times for the next `ahead` days: [{ date, weekday, times: ['09:00', …] }], one entry per day in the
 * window (empty times = not bookable; the page strikes it through). `taken` is what already holds time: rows
 * { starts_at, minutes } (requested, confirmed, blocked) or bare instants, which last one slot. A time is free only
 * if the whole appointment fits without touching any of them, so a changed slot length or an owner's own entry at
 * an odd hour never gets double-booked. Times closer than `notice` hours from now are not offered. Pure, for tests.
 */
export function freeSlots(rawConfig, taken = [], now = Date.now()) {
  const c = agendaConfig(rawConfig);
  const busy = busySpans(taken, c.slot);
  const today = utcToLocal(now, c.tz).date;
  const out = [];
  for (let i = 0; i <= c.ahead; i++) {
    const base = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10) + i, 12);
    const date = new Date(base).toISOString().slice(0, 10);
    const weekday = new Date(base).getUTCDay();
    const times = [];
    if (c.enabled && c.days.includes(weekday)) {
      // A day without its own hours uses the general ones.
      for (const [from, to] of (c.hours && c.hours[weekday]) || [[c.start, c.end]]) {
        for (let m = mins(from); m + c.slot <= mins(to); m += c.slot) {
          const t = hhmm(m), at = localToUtc(date, t, c.tz);
          if (at < now + c.notice * 3600000 || overlaps(busy, at, c.slot)) continue;
          times.push(t);
        }
      }
    }
    out.push({ date, weekday, times });
  }
  return out;
}

/** A client's request → a clean row, or { error }. The slot itself is checked against freeSlots by the caller. Pure. */
export function cleanBooking(body) {
  const b = body && typeof body === 'object' ? body : {};
  if (!DATE.test(String(b.date || ''))) return { error: 'invalid_date' };
  if (!HHMM.test(String(b.time || ''))) return { error: 'invalid_time' };
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 120) return { error: 'invalid_name' };
  const phone = typeof b.phone === 'string' ? b.phone.trim() : '';
  if (!PHONE.test(phone) || phone.replace(/\D/g, '').length < 8) return { error: 'invalid_phone' };
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 500) : null;
  let service_id = null;
  if (b.service_id) { if (!UUID.test(String(b.service_id))) return { error: 'invalid_service' }; service_id = b.service_id; }
  return { booking: { date: b.date, time: b.time, client_name: name, client_phone: phone, note, service_id } };
}

/**
 * What the owner writes in the panel → rows to store, or { error }. Two kinds:
 *   { type: 'appointment', date, time, minutes, name, phone?, service_id?, note? }
 *   { type: 'block', date, until?, from?, to?, label? }   (no hours = the whole day; `until` repeats it daily)
 * Each row: { date, time, minutes, client_name, client_phone, note, service_id, source }. Pure, for tests.
 */
export function cleanOwnerEntry(body) {
  const b = body && typeof body === 'object' ? body : {};
  const real = (d) => DATE.test(String(d || '')) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
  if (!real(b.date)) return { error: 'invalid_date' };
  const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  if (b.type === 'block') {
    const all = !b.from && !b.to;
    if (!all && !(HHMM.test(String(b.from)) && HHMM.test(String(b.to)))) return { error: 'invalid_time' };
    const from = all ? '00:00' : b.from, minutes = all ? 1440 : mins(b.to) - mins(b.from);
    if (minutes < 15) return { error: 'invalid_hours' };
    const until = b.until || b.date;
    if (!real(until) || until < b.date) return { error: 'invalid_until' };
    const rows = [];
    for (let d = b.date; d <= until; d = new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)) {
      if (rows.length === 60) return { error: 'block_too_long' };
      rows.push({ date: d, time: from, minutes, client_name: text(b.label, 120) || 'Bloqueado', client_phone: null, note: null, service_id: null, source: 'block' });
    }
    return { rows };
  }
  if (b.type !== 'appointment') return { error: 'invalid_type' };
  if (!HHMM.test(String(b.time || ''))) return { error: 'invalid_time' };
  if (!Number.isInteger(b.minutes) || b.minutes < 10 || b.minutes > 480) return { error: 'invalid_slot' };
  const name = text(b.name, 120);
  if (!name) return { error: 'invalid_name' };
  const phone = text(b.phone, 40);
  if (phone && (!PHONE.test(phone) || phone.replace(/\D/g, '').length < 8)) return { error: 'invalid_phone' };
  let service_id = null;
  if (b.service_id) { if (!UUID.test(String(b.service_id))) return { error: 'invalid_service' }; service_id = b.service_id; }
  return { rows: [{ date: b.date, time: b.time, minutes: b.minutes, client_name: name, client_phone: phone, note: text(b.note, 500), service_id, source: 'manual' }] };
}

/**
 * What the owner's calendar reads: ?from=&to= (days, both included, 62 at most) or, without them, from 62 days
 * back onwards. A day is added on each side because the days are the owner's and the rows are in UTC. null = bad range.
 */
export function agendaRange(query, now = Date.now()) {
  const q = query || {}, day = 86400000;
  if (q.from === undefined && q.to === undefined) return { from: new Date(now - 62 * day).toISOString(), to: null };
  const at = (v) => {
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? Date.parse(v + 'T00:00:00Z') : NaN;
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v ? ms : NaN;
  };
  const from = at(q.from), to = at(q.to);
  if (!(to >= from) || to - from > 62 * day) return null;
  return { from: new Date(from - day).toISOString(), to: new Date(to + 2 * day).toISOString() };
}
