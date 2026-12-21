// Real PostgreSQL concurrency proof for the credit ledger (S14). Localhost only; no remote database is touched.
// Run:  SOV_REPO=<repo> node run.mjs credit-ledger-concurrency-test.mjs   (server: embedded-postgres on 127.0.0.1:54329)
// Question answered: when many connections spend, refund, settle and grant at the same time, does the stored balance
// stay equal to the history, never go negative, and never charge or grant twice?
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const section = (t) => console.log('\n=== ' + t);
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };

for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* baseline noise */ }
}
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221040000_credit_ledger_completeness.sql'), 'utf8'));

async function conn() {
  const c = await db.extraClient();
  await c.query(`SET ROLE service_role`);
  await c.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false)`);
  return c;
}
const pool = []; for (let i = 0; i < 12; i++) pool.push(await conn());
const burst = (n, fnq) => Promise.all(Array.from({ length: n }, (_, i) => fnq(pool[i % pool.length], i).then((r) => ({ ok: true, r: r.rows[0].r }), (e) => ({ ok: false, err: String(e.message).slice(0, 100) }))));

async function mkUser(credits, extra = {}) {
  const id = crypto.randomUUID();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']);
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$2, credits_balance=$2, single_pass_credits=$3, free_proposals_left=0, free_cvs_left=$4,
              plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [id, credits, extra.pass ?? 0, extra.freeCv ?? 0]);
  return id;
}
const bal = async (id) => (await su(`SELECT remaining_credits r, credits_remaining c, credits_balance b, single_pass_credits p FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const ledgerSum = async (id) => Number((await su(`SELECT COALESCE(sum(amount),0) s FROM public.credit_transactions WHERE user_id=$1 AND COALESCE(unit,'credits')='credits'`, [id])).rows[0].s);
const rows = async (id, type) => (await su(`SELECT count(*)::int n FROM public.credit_transactions WHERE user_id=$1 AND transaction_type=$2`, [id, type])).rows[0].n;

section('real concurrency: spend');
const a = await mkUser(40); // pays for exactly two actions
let res = await burst(12, (c, i) => c.query(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [a, `cc-distinct-${String(i).padStart(4, '0')}`]));
const reserved = res.filter((x) => x.ok && x.r.status === 'reserved').length;
let s = await bal(a);
ok('12 parallel operations on a balance of 40: exactly two are accepted', reserved === 2 && res.every((x) => x.ok), `${reserved} reserved`);
ok('the balance is 0, never negative, all aliases equal', s.r === 0 && s.c === 0 && s.b === 0, JSON.stringify(s));
ok('the ledger recorded exactly two spend rows of -20', (await rows(a, 'ai_spend')) === 2 && (await su(`SELECT bool_and(amount=-20) t FROM public.credit_transactions WHERE user_id=$1 AND transaction_type='ai_spend'`, [a])).rows[0].t === true);
ok('history sum equals the balance after the race (signup 100 + adjustment to 40 + spends)', (await ledgerSum(a)) === s.r, `sum=${await ledgerSum(a)}`);

section('real concurrency: duplicate request id (two tabs / retry)');
const b = await mkUser(100);
res = await burst(12, (c) => c.query(`SELECT public.ai_action_reserve($1,'cc-same-request-1','cv',20) AS r`, [b]));
s = await bal(b);
ok('the same request sent 12 times is charged once', res.filter((x) => x.ok && x.r.status === 'reserved').length === 1 && s.r === 80, `balance ${s.r}`);
ok('exactly one spend row for that request', (await rows(b, 'ai_spend')) === 1);

section('real concurrency: refund and commit race');
const d = await mkUser(100);
await pool[0].query(`SELECT public.ai_action_reserve($1,'cc-settle-0000001','cv',20)`, [d]);
res = await burst(10, (c, i) => c.query(`SELECT public.ai_action_settle($1,'cc-settle-0000001',$2) AS r`, [d, i % 2 ? 'commit' : 'refund']));
s = await bal(d);
const status = (await su(`SELECT status FROM public.ai_action_ledger WHERE user_id=$1 AND request_id='cc-settle-0000001'`, [d])).rows[0].status;
ok('one outcome only; balance consistent with it', res.every((x) => x.ok) && ((status === 'committed' && s.r === 80) || (status === 'refunded' && s.r === 100)), `${status} balance ${s.r}`);
ok('at most one refund row and the sum equals the balance', (await rows(d, 'ai_refund')) <= 1 && (await ledgerSum(d)) === s.r, `sum=${await ledgerSum(d)}`);

section('real concurrency: refund is idempotent');
const e = await mkUser(100);
await pool[0].query(`SELECT public.ai_action_reserve($1,'cc-refund-000001','cv',20)`, [e]);
res = await burst(12, (c) => c.query(`SELECT public.ai_action_settle($1,'cc-refund-000001','refund') AS r`, [e]));
s = await bal(e);
ok('12 parallel refunds restore the amount once (100, not 220)', res.every((x) => x.ok) && s.r === 100 && (await rows(e, 'ai_refund')) === 1, `balance ${s.r}`);

section('real concurrency: single pass and free allowance');
const f = await mkUser(0, { pass: 1 });
res = await burst(10, (c, i) => c.query(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [f, `cc-pass-${String(i).padStart(8, '0')}`]));
ok('one Single Pass cannot pay for two operations', res.filter((x) => x.ok && x.r.status === 'reserved').length === 1 && (await bal(f)).p === 0);
const g = await mkUser(0, { freeCv: 1 });
res = await burst(10, (c, i) => c.query(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [g, `cc-free-${String(i).padStart(8, '0')}`]));
ok('one free CV cannot be spent twice', res.filter((x) => x.ok && x.r.status === 'reserved').length === 1);

section('real concurrency: grants');
const h = await mkUser(0);
await su(`UPDATE public.profiles SET plan_type='FREE', subscription_status='canceled' WHERE user_id=$1`, [h]);
const sub = 'sub_cc_' + h.slice(0, 8);
const version = new Date(Date.now() - 3600_000).toISOString();
res = await burst(10, (c) => c.query(`SELECT public.apply_subscription_entitlements($1::uuid,'pro','monthly','active','ctm_cc',$2,'cc-grant-key-0001',$3::timestamptz) AS r`, [h, sub, version]));
s = await bal(h);
const prof = (await su(`SELECT monthly_credit_limit m FROM public.profiles WHERE user_id=$1`, [h])).rows[0];
ok('10 parallel deliveries of one payment grant the plan allowance once', res.every((x) => x.ok) && s.r === prof.m && prof.m > 0, `balance ${s.r}, limit ${prof.m}`);
ok('exactly one subscription_grant row and the history equals the balance', (await rows(h, 'subscription_grant')) === 1 && (await ledgerSum(h)) === s.r, `sum=${await ledgerSum(h)}`);
const k = await mkUser(0);
res = await burst(10, (c) => c.query(`SELECT public.grant_single_pass($1::uuid,'paddle','txn_cc_000001',NULL) AS r`, [k]));
ok('10 parallel deliveries of one Single Pass payment grant one pass', res.every((x) => x.ok) && (await bal(k)).p === 1 && (await rows(k, 'single_pass_purchase')) === 1);

section('reconciliation after the whole race');
const bad = (await su(`SELECT user_id FROM public.credit_ledger_reconciliation(1000) WHERE user_id = ANY($1::uuid[])`, [[a, b, d, e, f, g, h, k]])).rows;
ok('none of the accounts used above is reported as inconsistent', bad.length === 0, JSON.stringify(bad));

for (const c of pool) await c.end();
console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
