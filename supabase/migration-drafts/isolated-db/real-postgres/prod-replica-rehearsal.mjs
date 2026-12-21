// Rehearses the Production release bundle on a LOCAL schema replica of Production (PostgreSQL 17, 127.0.0.1 only, synthetic rows).
//   SOV_REPO=<repo> SOV_REPLICA=<dir written by prod-replica-extract.mjs> node run.mjs prod-replica-rehearsal.mjs <bundle.sql>
// 1. replica fidelity: the read-only schema check run on the replica must reproduce the numbers seen in Production
// 2. apply the bundle exactly as it would be sent (single script), then the schema check again and the post-check
// 3. credit balances of the two synthetic accounts must be untouched; re-apply must be idempotent
import { newDb } from './harness.mjs';
import { buildReplica, seedSyntheticAccounts } from './prod-replica-load.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const DIR = process.env.SOV_REPLICA;
const REL = path.join(REPO, 'supabase', 'production-release');
const bundleFile = process.argv[3] ? path.resolve(process.argv[3]) : path.join(REL, 'production-bundle.sql');
const CHECK = fs.readFileSync(path.join(REL, 'production-schema-check.sql'), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? '  -> ' + d : '')); };

const db = await newDb();
const log = await buildReplica(db, DIR);
console.log(`replica: ${log.tables} tables, ${log.constraints} constraints, ${log.indexes} indexes, ${log.functions} functions, ${log.triggers} triggers, ${log.policies} policies`);
for (const s of log.skipped) console.log('  (replica note) ' + s);
const ids = await seedSyntheticAccounts(db);

async function check() {
  await db.exec('BEGIN READ ONLY');
  try { return (await db.query(CHECK)).rows; } finally { await db.exec('ROLLBACK'); }
}
const verdict = (rows) => rows.find((r) => r.section === '00 VERDICT');
const step = (rows, id) => rows.find((r) => r.section === `02 STEP ${id}`);

let rows = await check();
const v0 = verdict(rows);
if (process.env.SOV_DUMP) fs.writeFileSync(process.env.SOV_DUMP, JSON.stringify({ rows }));
console.log('replica check : ' + v0.detail);
console.log('               ' + v0.status);
ok('replica fidelity: same verdict class as Production (baseline gap)', /BASELINE GAP/.test(v0.status), v0.status);
const nums = (d) => Object.fromEntries([...d.matchAll(/([a-z/ ]+)=(\d+)/g)].map((m) => [m[1].trim(), Number(m[2])]));
const n0 = nums(v0.detail);
if (process.env.SOV_PROD_CHECK) {
  // JSON written by `supabase db query --remote=<prod> --read-only --output-format json -f production-schema-check.sql` BEFORE the migration (same check version)
  const prodRows = JSON.parse(fs.readFileSync(process.env.SOV_PROD_CHECK, 'utf8').replace(/^\uFEFF/, '')).rows;
  const np = nums(prodRows.find((r) => r.section === '00 VERDICT').detail);
  ok('replica fidelity: checked and missing counts equal Production (search_talent_pool vector signature aside)', np['checked objects'] === n0['checked objects'] && Math.abs(np.missing - n0.missing) <= 2, JSON.stringify(np) + ' vs ' + JSON.stringify(n0));
  const key = (rs) => rs.filter((r) => r.section.startsWith('03')).map((r) => r.section + '|' + r.item + '|' + r.status).filter((s) => !/search_talent_pool/.test(s)).sort().join('\n');
  ok('replica fidelity: every missing / different object is identical to Production (search_talent_pool aside)', key(prodRows) === key(rows));
} else ok('replica fidelity: checked objects counted', n0['checked objects'] > 0, String(n0['checked objects']));
console.log('step statuses before: ' + rows.filter((r) => r.section.startsWith('02 STEP')).map((r) => r.section.slice(8) + '=' + r.status).join(' '));
const before = (await db.query(`SELECT user_id, remaining_credits, credits_remaining, credits_balance FROM public.profiles ORDER BY credits_remaining DESC`)).rows;
const txBefore = (await db.query(`SELECT count(*)::int n FROM public.credit_transactions`)).rows[0].n;

const bundle = fs.readFileSync(bundleFile, 'utf8');
let applied = false;
try { await db.exec(bundle); applied = true; ok('bundle applies on the Production replica', true); }
catch (e) { ok('bundle applies on the Production replica', false, String(e.message).slice(0, 400) + (e.where ? ' | ' + String(e.where).slice(0, 200) : '')); }

if (applied) {
  rows = await check();
  const v1 = verdict(rows);
  console.log('after bundle  : ' + v1.detail + '\n               ' + v1.status);
  console.log('step statuses after : ' + rows.filter((r) => r.section.startsWith('02 STEP')).map((r) => r.section.slice(8) + '=' + r.status).join(' '));
  const notOk = rows.filter((r) => r.section.startsWith('03 NOT OK') && !/\(H2\)/.test(r.section));
  for (const r of notOk.slice(0, 30)) console.log(`  NOT OK ${r.section}: ${r.item} | ${r.status} | ${r.detail}`);
  ok('after the bundle: nothing is INCOMPATIBLE', notOk.filter((r) => r.status === 'INCOMPATIBLE').length === 0, notOk.length + ' rows listed');
  const after = (await db.query(`SELECT user_id, remaining_credits, credits_remaining, credits_balance FROM public.profiles ORDER BY credits_remaining DESC`)).rows;
  ok('credit columns of both synthetic accounts are exactly unchanged', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after.map((r) => [r.remaining_credits, r.credits_remaining, r.credits_balance])));
  const txAfter = (await db.query(`SELECT count(*)::int n FROM public.credit_transactions`)).rows[0].n;
  ok('no credit_transactions row was created or removed by the migration', txBefore === txAfter, `${txBefore} -> ${txAfter}`);
  try { await db.exec(bundle); ok('bundle re-applies cleanly (idempotent)', true); } catch (e) { ok('bundle re-applies cleanly (idempotent)', false, String(e.message).slice(0, 300)); }
  const hist = (await db.query(`SELECT count(*)::int n FROM supabase_migrations.schema_migrations`)).rows[0].n;
  ok('the migration history table was not written by the bundle', hist === 15, String(hist));
}
if (applied) {
  // ── behaviour on the replica after the bundle (what the released application depends on) ──
  const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
  async function as(role, sub, fn) {
    await db.exec('RESET ROLE');
    await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify(role === 'service_role' || role === 'anon' ? { role } : { role, sub })]);
    await db.exec(`SET ROLE ${role}`);
    try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
  }
  const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 140) }; } };
  const anon = (s, p) => as('anon', null, () => tryq(s, p));
  const authed = (id, s, p) => as('authenticated', id, () => tryq(s, p));
  const service = (s, p) => as('service_role', null, () => tryq(s, p));
  const [u1, u2] = ids;

  // allowed leftovers: baseline objects that no release code path uses (AppSumo is disabled; organization_members.organization_id replaced org_id)
  const ALLOWED = new Set(['column appsumo_codes.redeemed_by_user_id', 'column appsumo_codes.user_id', 'column organization_members.invited_email', 'column organization_members.org_id', 'fn_priv redeem_appsumo_code(code_input text, user_id_input uuid)']);
  const unexpected = rows.filter((r) => r.section.startsWith('03 NOT OK') && !/\(H2\)/.test(r.section) && r.status !== 'DIFFERENT' && !ALLOWED.has(r.item));
  ok('after the bundle only the documented, unused legacy baseline objects are missing', unexpected.length === 0, unexpected.map((r) => r.item).join('; '));

  // post-check shipped with the release
  const strip = (f) => fs.readFileSync(path.join(REL, f), 'utf8').split(/\r?\n/).filter((l) => !l.startsWith('\\')).join('\n');
  try {
    const res = await db.exec(strip('postcheck.sql'));
    const prow = res.flatMap((r) => r.rows ?? []).filter((r) => 'ok' in r);
    const bad = prow.filter((r) => r.ok !== true).map((r) => r.name);
    ok(`postcheck.sql on the replica: ${prow.length} checks, all true`, prow.length > 15 && bad.length === 0, bad.join('; '));
  } catch (e) { ok('postcheck.sql runs on the replica', false, String(e.message).slice(0, 200)); }

  // authorization: nobody can mint credits
  for (const fn of ['apply_credit_change', 'grant_single_pass', 'consume_credit', 'deduct_monthly_credit']) {
    const x = (await su(`SELECT bool_or(has_function_privilege('anon', p.oid,'EXECUTE')) a FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=$1`, [fn])).rows[0].a;
    ok(`anon cannot execute ${fn}`, x === false);
  }
  const grant = await authed(u1, `SELECT public.apply_credit_change($1::uuid, 100000, 'bonus', 'x', 'x', 'self grant')`, [u1]);
  const afterGrant = (await su(`SELECT remaining_credits r FROM public.profiles WHERE user_id=$1`, [u1])).rows[0].r;
  ok('a signed-in user cannot grant themselves credits through apply_credit_change', afterGrant === 400, grant.ok ? 'call returned, balance ' + afterGrant : grant.err);
  const upd = await authed(u1, `UPDATE public.profiles SET remaining_credits = 99999, plan_type = 'B2B_ENTERPRISE' WHERE user_id = $1`, [u1]);
  const row = (await su(`SELECT remaining_credits r, plan_type p FROM public.profiles WHERE user_id=$1`, [u1])).rows[0];
  ok('a signed-in user cannot write credit or plan columns of their own profile', row.r === 400 && row.p === 'FREE', upd.ok ? 'update returned; row ' + JSON.stringify(row) : upd.err);

  // reconciliation is service-role only and read-only, and sees the discrepancy
  const recAnon = await anon(`SELECT * FROM public.credit_ledger_reconciliation(50)`);
  const recUser = await authed(u1, `SELECT * FROM public.credit_ledger_reconciliation(50)`);
  const recSvc = await service(`SELECT * FROM public.credit_ledger_reconciliation(50)`);
  ok('credit_ledger_reconciliation is denied to anon and to signed-in users', !recAnon.ok && !recUser.ok);
  ok('credit_ledger_reconciliation (service role) lists the two accounts and rewrites nothing', recSvc.ok && recSvc.rows.length === 2, recSvc.ok ? recSvc.rows.length + ' rows' : recSvc.err);
  const stillSame = (await su(`SELECT remaining_credits r, credits_remaining c FROM public.profiles ORDER BY c DESC`)).rows;
  ok('balances are still 400/400 and 400/100 after reconciliation', JSON.stringify(stillSame) === JSON.stringify([{ r: 400, c: 400 }, { r: 400, c: 100 }]));

  // a new signup: spendable 100 and exactly one welcome-bonus ledger row
  const nid = crypto.randomUUID();
  await db.exec('SET session_replication_role = origin');
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [nid, `newuser-${nid.slice(0, 6)}@example.invalid`]);
  const np = (await su(`SELECT remaining_credits r, credits_remaining c, credits_balance b FROM public.profiles WHERE user_id=$1`, [nid])).rows[0];
  const nb = Number((await su(`SELECT count(*) n FROM public.credit_transactions WHERE user_id=$1`, [nid])).rows[0].n);
  ok('a new signup gets 100 spendable credits in all three columns and one ledger row', np && np.r === 100 && np.c === 100 && np.b === 100 && nb === 1, JSON.stringify(np) + ' rows=' + nb);

  // the three tables Production lacked: owner-only
  const mem = await authed(u1, `INSERT INTO public.sovereign_memory (user_id, company_name) VALUES ($1,'Synthetic') RETURNING id`, [u1]);
  const evOwn = await authed(u1, `INSERT INTO public.workflow_events (user_id, event_type) VALUES ($1,'t') RETURNING id`, [u1]);
  const evOther = await authed(u1, `INSERT INTO public.workflow_events (user_id, event_type) VALUES ($1,'t')`, [u2]);
  const evAnon = await anon(`INSERT INTO public.workflow_events (user_id, event_type) VALUES (NULL,'t')`);
  const memOther = await authed(u2, `SELECT id FROM public.sovereign_memory`);
  const memAnon = await anon(`SELECT id FROM public.sovereign_memory`);
  ok('owner can write own sovereign_memory and workflow_events', mem.ok && evOwn.ok, mem.err || evOwn.err || '');
  ok('another user cannot write events for someone else, and anon cannot insert', !evOther.ok && !evAnon.ok);
  ok('another user and anon read nothing of the memory table', memOther.ok && memOther.rows.length === 0 && (!memAnon.ok || memAnon.rows.length === 0));
}
// ── recovery script: it must run on the migrated replica and put the ORIGINAL function bodies and privileges back ──
if (applied && process.env.SOV_RESTORE) {
  const restore = fs.readFileSync(process.env.SOV_RESTORE, 'utf8').replace(/\bvector\b(?!_)/g, 'float8[]');
  try {
    await db.exec(restore);
    ok('recovery script runs on the migrated replica', true);
    const anonCan = (await db.query(`SELECT has_function_privilege('anon', 'public.apply_credit_change(uuid,integer,text,text,text,text)'::regprocedure, 'EXECUTE') a`)).rows[0].a;
    ok('after recovery the original privileges are back (the pre-release state, anon could execute)', anonCan === true);
    const origDef = JSON.parse(fs.readFileSync(path.join(DIR, 'functions.json'), 'utf8')).find((f) => f.name === 'consume_credit');
    const nowDef = (await db.query(`SELECT pg_get_functiondef('public.consume_credit(uuid,integer,text)'::regprocedure) d`)).rows[0].d;
    ok('after recovery the original consume_credit body is back', nowDef.replace(/\s+/g, ' ').trim() === origDef.def.replace(/\s+/g, ' ').trim());
    const after2 = (await db.query(`SELECT remaining_credits r, credits_remaining c FROM public.profiles WHERE user_id = ANY($1::uuid[]) ORDER BY c DESC`, [ids])).rows;
    ok('recovery leaves the balances untouched', JSON.stringify(after2) === JSON.stringify([{ r: 400, c: 400 }, { r: 400, c: 100 }]));
  } catch (e) { ok('recovery script runs on the migrated replica', false, String(e.message).slice(0, 300)); }
}
console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
