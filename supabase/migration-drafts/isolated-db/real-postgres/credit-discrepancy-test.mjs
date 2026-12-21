// Real PostgreSQL proof for the UNRESOLVED Production credit discrepancy (two FREE accounts, 400/400/0 and 400/100/0).
// Localhost only, synthetic data, no remote database.
// Run:  SOV_REPO=<repo> node run.mjs credit-discrepancy-test.mjs   (server: embedded-postgres on 127.0.0.1:54329)
//
// Question answered: when the release bundle (S0-S14) is applied to a database that already holds accounts whose three
// credit columns disagree, does anything rewrite, "repair", grant or remove credits? Who may change them afterwards?
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const section = (t) => console.log('\n=== ' + t);
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'service_role' || role === 'anon' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160), code: e.code }; } };
const anon = (sql, p) => as('anon', null, () => tryq(sql, p));
const authed = (id, sql, p) => as('authenticated', id, () => tryq(sql, p));
const service = (sql, p) => as('service_role', null, () => tryq(sql, p));

// ── 1. the historical baseline, then the accounts exactly as observed (synthetic ids) ─────────────────────────────
for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* baseline noise */ }
}
async function mkUser(label, r, cr, cb) {
  const id = crypto.randomUUID();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, `${label}-${id.slice(0, 6)}@test.invalid`]);
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$3, credits_balance=$4, plan_type='FREE', subscription_status='active' WHERE user_id=$1`, [id, r, cr, cb]);
  return id;
}
const p1 = await mkUser('p1', 400, 400, 0);
const p2 = await mkUser('p2', 400, 100, 0);
const p3 = await mkUser('control', 100, 100, 100);
const snap = async () => (await su(`SELECT user_id::text AS u, remaining_credits r, credits_remaining c, credits_balance b FROM public.profiles WHERE user_id = ANY($1::uuid[]) ORDER BY 1`, [[p1, p2, p3]])).rows;
const key = (rows) => JSON.stringify(rows);
const txCount = async (id) => Number((await su(`SELECT count(*) n FROM public.credit_transactions WHERE user_id=$1`, [id])).rows[0].n);
const before = await snap();
const txBefore = [await txCount(p1), await txCount(p2), await txCount(p3)];

section('the release bundle S0-S14 on a database that already holds conflicting aliases');
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
const after = await snap();
ok('no balance of any of the three accounts changed (no automatic synchronisation)', key(before) === key(after), key(after));
ok('profile 2 still holds 400 / 100 / 0', JSON.stringify(after.find((x) => x.u === p2)) === JSON.stringify({ u: p2, r: 400, c: 100, b: 0 }));
ok('no history row was invented, deleted or rewritten for any of them', [await txCount(p1), await txCount(p2), await txCount(p3)].join() === txBefore.join(), txBefore.join());

section('the canonical function: remaining_credits wins, 0 is a real value, NULL falls back');
const canon = async (r, c, b) => (await su(`SELECT public.billing_canonical_monthly_credits($1::int,$2::int,$3::int) AS v`, [r, c, b])).rows[0].v;
ok('400 / 100 / 0 -> 400', (await canon(400, 100, 0)) === 400);
ok('0 / 100 / 100 -> 0 (a stored zero is not hidden by a stale alias)', (await canon(0, 100, 100)) === 0);
ok('NULL / 100 / 0 -> 100', (await canon(null, 100, 0)) === 100);
ok('NULL / NULL / 50 -> 50', (await canon(null, null, 50)) === 50);
ok('NULL / NULL / NULL -> 0', (await canon(null, null, null)) === 0);
ok('a negative stored value is never a negative balance', (await canon(-5, 100, 100)) === 0);

section('an unrelated profile update does not "repair" the aliases');
await su(`UPDATE public.profiles SET full_name = 'Synthetic Name' WHERE user_id = $1`, [p2]);
const p2row = (await snap()).find((x) => x.u === p2);
ok('profile 2 is still 400 / 100 / 0 after an update of another column', p2row.r === 400 && p2row.c === 100 && p2row.b === 0, JSON.stringify(p2row));
ok('and the history is unchanged', (await txCount(p2)) === txBefore[1]);

section('read-only reconciliation reports the gap and changes nothing');
const rec = await service(`SELECT user_id::text u, balance, ledger_sum, difference FROM public.credit_ledger_reconciliation(1000) WHERE user_id = ANY($1::uuid[]) ORDER BY 1`, [[p1, p2, p3]]);
ok('service role can run it', rec.ok, rec.err);
const recRows = rec.ok ? rec.rows : [];
ok('both conflicting accounts are listed with the exact difference to their history (400 stored vs 100 recorded)', recRows.length === 2 && recRows.every((r) => Number(r.balance) === 400 && Number(r.ledger_sum) === 100 && Number(r.difference) === 300), JSON.stringify(recRows));
ok('the consistent control account is not listed', !recRows.some((r) => r.u === p3));
ok('running it changed no balance and wrote no row', key(await snap()) === key(after) && (await txCount(p2)) === txBefore[1]);
ok('ordinary users cannot run it', (await authed(p2, `SELECT * FROM public.credit_ledger_reconciliation(10)`)).ok === false);
ok('anonymous callers cannot run it', (await anon(`SELECT * FROM public.credit_ledger_reconciliation(10)`)).ok === false);

section('nobody but the service role can grant or adjust credits');
const grant = await authed(p2, `SELECT public.apply_credit_change($1::uuid, 300, 'purchase', 'test', 'x', 'self grant')`, [p2]);
ok('a signed-in user cannot grant themselves credits through the RPC', grant.ok === false, grant.err);
ok('a signed-in user cannot call the administrative adjustment', (await authed(p2, `SELECT public.credit_admin_adjust($1::uuid, 300, 'self', $1::uuid)`, [p2])).ok === false);
ok('an anonymous caller cannot either', (await anon(`SELECT public.credit_admin_adjust($1::uuid, 300, 'x', $1::uuid)`, [p2])).ok === false);
const direct = await authed(p2, `UPDATE public.profiles SET remaining_credits = 9999, credits_remaining = 9999, credits_balance = 9999 WHERE user_id = $1`, [p2]);
const afterDirect = (await snap()).find((x) => x.u === p2);
ok('a direct write of the credit columns from a user session changes nothing', afterDirect.r === 400 && afterDirect.c === 100 && afterDirect.b === 0, `${direct.ok ? 'accepted but reverted' : 'rejected'}: ${JSON.stringify(afterDirect)}`);

section('first real spend: all three aliases follow the canonical balance, one ledger row, no double charge');
// The free CV allowance is spent first by design; use it up so that this request is paid from the monthly balance.
await su(`UPDATE public.profiles SET free_cvs_left = 0, free_proposals_left = 0 WHERE user_id = $1`, [p2]);
const rid = 'disc-' + p2.slice(0, 8);
const r1 = await service(`SELECT public.ai_action_reserve($1::uuid, $2, 'cv', 20) AS r`, [p2, rid]);
const r2 = await service(`SELECT public.ai_action_reserve($1::uuid, $2, 'cv', 20) AS r`, [p2, rid]);
const sp = (await snap()).find((x) => x.u === p2);
ok('the first request is accepted and the retry of the same request is not charged again', r1.ok && r1.rows[0].r.status === 'reserved' && r2.ok && r2.rows[0].r.status !== 'reserved', JSON.stringify([r1.rows?.[0]?.r?.status, r2.rows?.[0]?.r?.status]));
ok('the spend came out of the canonical 400: 380 in all three columns', sp.r === 380 && sp.c === 380 && sp.b === 380, JSON.stringify(sp));
ok('exactly one -20 ledger row was added for it', Number((await su(`SELECT count(*) n FROM public.credit_transactions WHERE user_id=$1 AND amount=-20`, [p2])).rows[0].n) === 1);
ok('the other conflicting account (400/400/0) was not touched by it', JSON.stringify((await snap()).find((x) => x.u === p1)) === JSON.stringify(before.find((x) => x.u === p1)));
const rec2 = await service(`SELECT difference FROM public.credit_ledger_reconciliation(1000) WHERE user_id = $1`, [p2]);
ok('the historical gap stays visible after the spend (not silently closed): 380 stored vs 80 recorded', rec2.ok && rec2.rows.length === 1 && Number(rec2.rows[0].difference) === 300, JSON.stringify(rec2.rows));

console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
