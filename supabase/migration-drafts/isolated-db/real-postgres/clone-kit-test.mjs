// Rehearsal-kit SQL validated on real PostgreSQL 17 (isolated local database; never a remote one):
//  - clone-preflight.sql runs read-only on the repository baseline AND after the bundle + H2, and reports sensibly
//  - postcheck-h2.sql is all true after bundle + H2 and has failing rows on the baseline
//  - the write guard refuses an unmarked database and a mismatching ref, and accepts the matching marker
// psql meta-commands (\echo) and the :'clone_ref' variable are substituted here because node-postgres is not psql.
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS ?? './harness.mjs');
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const KIT = path.join(REPO, 'supabase', 'production-release', 'rehearsal');
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const kit = (f, vars = {}) => {
  let sql = fs.readFileSync(path.join(KIT, f), 'utf8').replace(/^\\echo.*$/gm, '');
  for (const [k, v] of Object.entries(vars)) sql = sql.replaceAll(`:'${k}'`, `'${v}'`);
  return sql;
};
async function build(db, { withRelease }) {
  for (const f of migrationFiles().filter((x) => x < '20261218')) {
    try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* baseline drift tolerated as in the rehearsals */ }
  }
  if (withRelease) {
    await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221030000_organization_self_service.sql'), 'utf8'));
  }
}
const lastRows = (results) => (Array.isArray(results) ? results : [results]).filter((r) => r && r.rows);

// ── baseline database (what a Production clone looks like BEFORE the release) ──
const before = await newDb();
await build(before, { withRelease: false });
let res = await before.exec(kit('clone-preflight.sql'));
const flat = lastRows(res).flatMap((r) => r.rows);
ok('clone-preflight.sql runs on the baseline and returns result sets', lastRows(res).length >= 8, `sets=${lastRows(res).length}`);
const markers = flat.filter((r) => r.step && r.marker);
ok('baseline: the later release objects are reported as not present', markers.some((r) => r.step === 'S14' && r.present === false) && markers.some((r) => r.step === 'H2' && r.present === false));
ok('baseline: the hard requirements are visible (vector may be false on the harness, tables are listed)', flat.some((r) => r.kind === 'table' && r.name === 'profiles'));
ok('the read-only session is reported', flat.some((r) => r.read_only_session === 'on'));
ok('section 10 (external jobs) runs on a database without pg_cron', flat.some((r) => r.fact === 'cron.job table'));

// ── guard: unmarked database, wrong ref, right ref ──
const guardRun = async (db, ref) => { try { await db.exec(kit('write-guard.sql', { clone_ref: ref })); return { ok: true }; } catch (e) { return { ok: false, err: String(e.message) }; } };
let g = await guardRun(before, 'cloneref123456789012');
ok('write guard refuses a database with no marker', !g.ok && /no sov_rehearsal\.clone_marker/.test(g.err), g.err);
await before.exec(kit('clone-marker.sql', { clone_ref: 'cloneref123456789012' }));
g = await guardRun(before, 'cloneref123456789012');
ok('write guard accepts the matching marker', g.ok, g.err);
g = await guardRun(before, 'otherref12345678901');
ok('write guard refuses a different ref', !g.ok && /does not match/.test(g.err), g.err);
await before.exec(kit('clone-marker.sql', { clone_ref: 'cloneref123456789012' }));
const markerRows = (await before.query('SELECT count(*)::int n FROM sov_rehearsal.clone_marker')).rows[0].n;
ok('the marker step is idempotent (still exactly one row)', markerRows === 1);
const browserCan = (await before.query(`SELECT has_schema_privilege('anon','sov_rehearsal','USAGE') OR has_schema_privilege('authenticated','sov_rehearsal','USAGE') AS x`)).rows[0].x;
ok('browser roles cannot read the marker schema', browserCan === false);
await before.close?.();

// ── released database (bundle + H2) ──
const after = await newDb();
await build(after, { withRelease: true });
res = await after.exec(kit('clone-preflight.sql'));
const flat2 = lastRows(res).flatMap((r) => r.rows);
const m2 = flat2.filter((r) => r.step && r.marker);
ok('after the release every marker is present (the preflight can tell a released database from a clean clone)', m2.length >= 14 && m2.every((r) => r.present === true), m2.filter((r) => !r.present).map((r) => r.step + ':' + r.marker).join('; '));
res = await after.exec(kit('postcheck-h2.sql'));
const checks = lastRows(res).flatMap((r) => r.rows).filter((r) => r.name !== undefined && r.ok !== undefined);
ok('postcheck-h2.sql returns its checks', checks.length >= 25, `rows=${checks.length}`);
ok('postcheck-h2.sql: every row is true after bundle + H2', checks.every((r) => r.ok === true), checks.filter((r) => !r.ok).map((r) => r.name).join('; '));

// postcheck-h2 must FAIL on a database without H2 (it would be worthless if it always said true)
const bare = await newDb();
await build(bare, { withRelease: false });
await bare.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
res = await bare.exec(kit('postcheck-h2.sql'));
const bareChecks = lastRows(res).flatMap((r) => r.rows).filter((r) => r.name !== undefined && r.ok !== undefined);
ok('postcheck-h2.sql reports failures on a database that has the bundle but not H2', bareChecks.some((r) => r.ok === false), `failing=${bareChecks.filter((r) => !r.ok).length}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
