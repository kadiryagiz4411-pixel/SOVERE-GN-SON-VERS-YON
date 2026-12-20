// Isolated in-memory test of the GENERATED Production bundle (PGlite). No remote database.
// Baseline = repo migrations older than 20261218 (the part of the schema every project already has),
// then supabase/production-release/production-bundle.sql, then the bundle a SECOND time (re-run safety),
// then the held bundle. Run from a scratch directory (see README.md): node bundle-test.mjs
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const REL = path.join(REPO, 'supabase', 'production-release');
const db = await newDb();

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };

const baseline = migrationFiles().filter((f) => f < '20261218');
let baselineFailed = 0;
for (const f of baseline) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); }
  catch (e) { baselineFailed++; console.log(`  (baseline replay note) ${f}: ${String(e.message).slice(0, 90)}`); }
}
console.log(`baseline: ${baseline.length} migrations, ${baselineFailed} PGlite replay notes (environment drift, e.g. pg_net)`);

const bundle = fs.readFileSync(path.join(REL, 'production-bundle.sql'), 'utf8');
const held = fs.readFileSync(path.join(REL, 'production-bundle-held-for-owner.sql'), 'utf8');

async function run(label, sql) {
  try { await db.exec(sql); ok(label, true); return true; }
  catch (e) { ok(label, false, String(e.message).slice(0, 300)); return false; }
}

const first = await run('bundle applies on the baseline', bundle);
if (first) await run('bundle re-applies cleanly (idempotent)', bundle);
await run('held bundle applies after the main bundle', held);

const q = async (sql, p) => (await db.query(sql, p)).rows;
const fnExists = async (name) => (await q(`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND p.proname=$1`, [name]))[0].n > 0;
for (const f of [
  'billing_request_is_end_user', 'apply_subscription_entitlements', 'claim_pending_billing', 'set_subscription_state',
  'revoke_paddle_purchase', 'restore_paddle_purchase', 'ai_action_reserve', 'ai_action_settle', 'ai_action_refund_stale',
  'billing_subscription_is_lapsed', 'b2b_caller_in_org', 'get_share_portal', 'submit_client_decision', 'get_share_decisions', 'get_shared_proposal',
]) ok(`function ${f} exists`, await fnExists(f));

const anonExec = async (name) => (await q(`SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) AS x FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND p.proname=$1`, [name]))[0].x;
for (const f of ['ai_action_reserve', 'ai_action_settle', 'add_b2b_credits', 'grant_single_pass', 'revoke_paddle_purchase', 'apply_subscription_entitlements', 'redeem_appsumo_code']) {
  if (await fnExists(f)) ok(`anon cannot execute ${f}`, (await anonExec(f)) === false);
}
for (const f of ['get_share_portal', 'submit_client_decision', 'get_shared_proposal']) ok(`anon can execute ${f} (public share link)`, (await anonExec(f)) === true);

// ── the read-only preflight / postcheck SQL must run and the postcheck must be all-true after the bundle ──
const strip = (f) => fs.readFileSync(path.join(REL, f), 'utf8').split(/\r?\n/).filter((l) => !l.startsWith('\\')).join('\n');
await db.exec('CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text, name text);');
try { await db.exec(strip('preflight.sql')); ok('preflight.sql runs (read-only)', true); }
catch (e) { ok('preflight.sql runs (read-only)', false, String(e.message).slice(0, 300)); }
try {
  const results = await db.exec(strip('postcheck.sql'));
  const rows = results.flatMap((r) => r.rows ?? []).filter((r) => 'ok' in r);
  const bad = rows.filter((r) => r.ok !== true).map((r) => r.name);
  ok(`postcheck.sql: ${rows.length} checks all true`, rows.length > 15 && bad.length === 0, bad.join('; '));
} catch (e) { ok('postcheck.sql runs', false, String(e.message).slice(0, 300)); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
