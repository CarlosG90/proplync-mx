/* A real, throwaway Postgres for tests whose point is what the database does (stock, money, permissions).
   Uses the server already installed (Ubuntu and GitHub's runners have one); null where there is none, and the tests skip.
   client(): just enough of supabase-js on top of psql, so handlers run against the real SQL without a new dependency. */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, mkdtempSync, chmodSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = '/usr/lib/postgresql';
const bin = existsSync(base) ? readdirSync(base).sort((a, b) => b - a).map((v) => `${base}/${v}/bin`).find((d) => existsSync(d + '/initdb')) : null;
export const noPostgres = bin ? false : 'PostgreSQL is not installed here';
const root = process.getuid && process.getuid() === 0;
const as = (cmd, args) => (root ? ['runuser', ['-u', 'postgres', '--', cmd, ...args]] : [cmd, args]);
const sh = (cmd, args) => execFileSync(...as(cmd, args), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: '/' });
export const migration = (f) => readFileSync(new URL('../../supabase/' + f, import.meta.url), 'utf8');

export function startPostgres(setup) {
  const dir = mkdtempSync(join(tmpdir(), 'wl-pg-')); chmodSync(dir, 0o777);
  const psql = ['-h', dir, '-p', '54329', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-qAt'];
  sh(bin + '/initdb', ['-D', dir + '/d', '-U', 'postgres', '--auth=trust', '-N', '-E', 'UTF8', '--locale=C.UTF-8']);
  sh(bin + '/pg_ctl', ['-D', dir + '/d', '-w', '-l', dir + '/log', '-o', `-k ${dir} -p 54329 -h ''`, 'start']);
  writeFileSync(dir + '/m.sql', setup); chmodSync(dir + '/m.sql', 0o644);
  sh(bin + '/psql', [...psql, '-f', dir + '/m.sql']);
  const sql = (q) => sh(bin + '/psql', [...psql, '-c', q]).trim();
  return {
    sql,
    fails: (q) => { try { sql(q); } catch (e) { return String(e.stderr); } return ''; },
    /** Its own connection, at the same time as others. */
    later: (q) => new Promise((ok) => {
      const p = spawn(...as(bin + '/psql', [...psql, '-c', q]), { cwd: '/' }); let out = '', err = '';
      p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => ok({ code, out: out.trim(), err }));
    }),
    client: () => client(sql),
    stop: () => { try { sh(bin + '/pg_ctl', ['-D', dir + '/d', '-m', 'immediate', 'stop']); } catch { /* already down */ } rmSync(dir, { recursive: true, force: true }); }
  };
}

const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const lit = (v) => v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v)
  : Array.isArray(v) ? quote('{' + v.map((x) => JSON.stringify(x)).join(',') + '}') : quote(typeof v === 'object' ? JSON.stringify(v) : v);

function client(sql) {
  const ask = (q) => {
    try { return { data: JSON.parse(sql(q) || 'null'), error: null }; } catch (e) {
      const m = /ERROR:\s+(\w{5}): (.*)(?:[\s\S]*?DETAIL:\s+(.*))?/.exec(String(e.stderr));
      if (!m) throw e;
      return { data: null, count: null, error: { code: m[1], message: m[2], details: m[3] || null } };
    }
  };
  return {
    rpc: async (fn, args) => ask(`select to_json(${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${v && typeof v === 'object' && k !== 'p_from' ? quote(JSON.stringify(v)) + '::jsonb' : lit(v)}`)}))`),
    from(table) {
      let op = 'select', cols = '*', row, conflict, head = false, limit = ''; const where = [], order = [];
      const run = () => {
        const w = where.length ? ' where ' + where.join(' and ') : '';
        if (op === 'select' && head) { const r = ask(`select count(*) from ${table}${w}`); return { count: r.data, data: null, error: r.error }; }
        const rows = Array.isArray(row) ? row : [row], keys = row ? Object.keys(rows[0]) : [];
        const q = op === 'select' ? `select ${cols} from ${table}${w}${order.length ? ' order by ' + order : ''}${limit}`
          : op === 'update' ? `update ${table} set ${keys.map((k) => `${k} = ${lit(row[k])}`)}${w} returning *`
          : op === 'delete' ? `delete from ${table}${w} returning *`
          : `insert into ${table} (${keys}) values ${rows.map((r) => `(${keys.map((k) => lit(r[k]))})`)}${conflict ? ` on conflict (${conflict}) do update set ${keys.map((k) => `${k} = excluded.${k}`)}` : ''} returning *`;
        return ask(`with x as (${q}) select coalesce(json_agg(x), '[]') from x`);
      };
      const test = (o) => (k, v) => { where.push(`${k} ${o} ${lit(v)}`); return b; };
      const b = {
        select(c, o) { if (op === 'select') { cols = c || '*'; head = !!(o && o.head); } return b; },
        insert(r) { op = 'insert'; row = r; return b; }, upsert(r, o) { op = 'upsert'; row = r; conflict = o.onConflict; return b; },
        update(r) { op = 'update'; row = r; return b; }, delete() { op = 'delete'; return b; },
        eq: test('='), gte: test('>='), lt: test('<'), is: (k) => { where.push(k + ' is null'); return b; },
        in(k, v) { where.push(`${k}::text = any(${lit(v)}::text[])`); return b; },
        order(k, o) { order.push(k + (o && o.ascending === false ? ' desc' : '')); return b; }, limit(n) { limit = ' limit ' + n; return b; },
        maybeSingle: async () => { const r = run(); return { data: (r.data && r.data[0]) || null, error: r.error }; },
        then: (ok, ko) => Promise.resolve().then(run).then(ok, ko)
      };
      return b;
    }
  };
}
