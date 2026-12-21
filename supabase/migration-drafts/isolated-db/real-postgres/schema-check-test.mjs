// Proves production-schema-check.sql on REAL PostgreSQL 17 (embedded, 127.0.0.1 only; no remote database):
//   - it runs inside a READ ONLY transaction on every kind of schema (empty, baseline, S0-S14, S0-S14 + H2, damaged)
//   - it reports a missing function, a missing column and an incompatible column type
//   - it reports migration history and never writes anything
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'manifest.json'), 'utf8'));
const steps = [...manifest.steps, ...[].concat(manifest.held)];
const SQL = fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-schema-check.sql'), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? '  -> ' + d : '')); };

async function run(db) {
  await db.exec('BEGIN READ ONLY');
  try { return (await db.query(SQL)).rows; } finally { await db.exec('ROLLBACK'); }
}
const by = (rows, section) => rows.filter((r) => r.section === section);
const stepStatus = (rows, id) => by(rows, `02 STEP ${id}`)[0]?.status;
const verdict = (rows) => rows.find((r) => r.section === '00 VERDICT');

async function baseline(db) {
  for (const f of migrationFiles().filter((x) => x < '20261218')) {
    try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* same notes as the release rehearsal */ }
  }
}
const applySteps = async (db, upto) => { for (const s of steps) { await db.exec(fs.readFileSync(path.join(REPO, s.file), 'utf8')); if (s.id === upto) break; } };

// 1. empty database: must run, must say NO
{
  const db = await newDb();
  const rows = await run(db);
  ok('empty database: runs read-only and says NO', rows.length > 0 && /^NO/.test(verdict(rows).status), verdict(rows).status);
  ok('empty database: the S0 prerequisites are reported as ABSENT', stepStatus(rows, 'PREREQ') === 'ABSENT');
  await db.close();
}
// 2. baseline only
{
  const db = await newDb(); await baseline(db);
  const rows = await run(db);
  ok('baseline only: verdict is NO', /^NO/.test(verdict(rows).status), verdict(rows).status);
  ok('baseline only: S0 and S14 are ABSENT or PARTIAL, never PRESENT', ['S0', 'S14', 'H2'].every((s) => ['ABSENT', 'PARTIAL'].includes(stepStatus(rows, s))), ['S0', 'S14', 'H2'].map((s) => stepStatus(rows, s)).join(','));
  ok('baseline only: missing objects are listed with the step that creates them', by(rows, '03 NOT OK (S14)').length > 0 || by(rows, '03 NOT OK (S8)').length > 0);
  ok('baseline only: what the application needs is listed', rows.some((r) => r.section === '04 APPLICATION NEEDS'));
  await db.close();
}
// 3. S0-S14 applied, H2 not
{
  const db = await newDb(); await baseline(db); await applySteps(db, 'S14');
  const rows = await run(db);
  const stepsOk = steps.filter((s) => s.id !== 'H2').every((s) => stepStatus(rows, s.id) === 'PRESENT' || stepStatus(rows, s.id) === 'NO EXPECTED OBJECTS');
  ok('S0-S14 applied: every step is PRESENT', stepsOk, steps.map((s) => s.id + '=' + stepStatus(rows, s.id)).join(' '));
  ok('S0-S14 applied: H2 is ABSENT or PARTIAL', ['ABSENT', 'PARTIAL'].includes(stepStatus(rows, 'H2')), stepStatus(rows, 'H2'));
  await db.close();
}
// 4. everything applied, plus damage
{
  const db = await newDb(); await baseline(db); await applySteps(db, 'H2');
  let rows = await run(db);
  const v = verdict(rows);
  ok('everything applied: no missing, incompatible or different object', /missing=0, incompatible=0, different=0/.test(v.detail), v.detail);
  ok('everything applied: every step is PRESENT', steps.every((s) => ['PRESENT', 'NO EXPECTED OBJECTS'].includes(stepStatus(rows, s.id))), steps.map((s) => s.id + '=' + stepStatus(rows, s.id)).join(' '));
  ok('data counts are reported as numbers only', by(rows, '06 DATA (counts only)').every((r) => r.status === 'not applicable (table or column missing)' || /^\d+$/.test(r.status)));

  // history rows
  await db.exec(`CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text)`);
  await db.exec(`INSERT INTO supabase_migrations.schema_migrations VALUES ('20261218070000','billing_entitlement_security')`);
  rows = await run(db);
  ok('history: a recorded version is reported and matched to its step', /in migration history: yes/.test(by(rows, '02 STEP S1')[0].detail) && /in migration history: no/.test(by(rows, '02 STEP S2')[0].detail));

  // damage: drop a function, a column, change a column type
  await db.exec(`DROP FUNCTION public.ai_action_reserve(uuid, text, text, integer)`);
  await db.exec(`ALTER TABLE public.profiles DROP COLUMN past_due_since`);
  await db.exec(`ALTER TABLE public.profiles ALTER COLUMN paddle_price_id TYPE integer USING NULL`);
  rows = await run(db);
  const bad = by(rows, '03 NOT OK (S8)').concat(by(rows, '03 NOT OK (S7)'), by(rows, '03 NOT OK (S0)'), by(rows, '03 NOT OK (BASE)'), by(rows, '03 NOT OK (S10)'));
  ok('damage: a dropped function is MISSING', rows.some((r) => r.section.startsWith('03') && /function ai_action_reserve/.test(r.item) && r.status === 'MISSING'));
  ok('damage: a dropped column is MISSING', rows.some((r) => r.section.startsWith('03') && r.item === 'column profiles.past_due_since' && r.status === 'MISSING'));
  ok('damage: a changed column type is INCOMPATIBLE', rows.some((r) => r.section.startsWith('03') && /column profiles\.paddle_price_id/.test(r.item) && r.status === 'INCOMPATIBLE'), bad.length + ' rows');
  ok('damage: the application dependency on the dropped function is listed', rows.some((r) => r.section === '04 APPLICATION NEEDS' && /ai_action_reserve/.test(r.item)));
  ok('damage: verdict is NO', /^NO/.test(verdict(rows).status));
  await db.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
