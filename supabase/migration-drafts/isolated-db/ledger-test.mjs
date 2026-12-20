// Isolated in-memory replay of the credit-ledger draft. No remote database is involved.
import { newDb, applyAll } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const draft = path.join(REPO, 'supabase', 'migration-drafts', '20261220090000_ai_action_credit_ledger.sql');
const draftTest = path.join(REPO, 'supabase', 'migration-drafts', 'tests', '20261220090000_ai_action_credit_ledger.test.sql');

const db = await newDb();
const lapsedDraft = path.join(REPO, 'supabase', 'migration-drafts', '20261220080000_lapsed_subscription_policy.sql');
const applied = await applyAll(db, { extra: [lapsedDraft, draft] }); // the ledger depends on billing_subscription_is_lapsed()
const last = applied.at(-1);
console.log('draft applied:', last.ok ? 'OK' : 'FAILED ' + last.error);
if (!last.ok) process.exit(2);

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };

// 1. the repository's own SQL test (assertions inside a DO block, ROLLBACK at the end)
try { await db.exec(fs.readFileSync(draftTest, 'utf8')); ok('draft SQL test file (assertions)', true); }
catch (e) { ok('draft SQL test file (assertions)', false, String(e.message).slice(0, 300)); }

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 100), code: e.code }; } };
async function mkUser(fields = {}) {
  const id = uid();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']);
  const f = { remaining_credits: 0, credits_remaining: 0, credits_balance: 0, single_pass_credits: 0, free_proposals_left: 0, free_cvs_left: 0, ...fields };
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$2, credits_balance=$2, single_pass_credits=$3, free_proposals_left=$4, free_cvs_left=$5 WHERE user_id=$1`,
    [id, f.remaining_credits, f.single_pass_credits, f.free_proposals_left, f.free_cvs_left]);
  return id;
}
const prof = async (id) => (await su(`SELECT remaining_credits r, credits_remaining cr, credits_balance cb, single_pass_credits sp, free_proposals_left fp, free_cvs_left fc FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const svc = (fn) => as('service_role', null, fn);
const reserve = (u, rid, kind = 'cv', amt = 20) => svc(() => tryq(`SELECT public.ai_action_reserve($1,$2,$3,$4) AS r`, [u, rid, kind, amt]));
const settle = (u, rid, out) => svc(() => tryq(`SELECT public.ai_action_settle($1,$2,$3) AS r`, [u, rid, out]));

console.log('--- access control');
const victim = await mkUser({ remaining_credits: 100, free_cvs_left: 1 });
for (const role of ['anon', 'authenticated']) {
  const sub = role === 'authenticated' ? victim : null;
  for (const [fn, args] of [
    ['ai_action_reserve', [victim, 'req-' + uid().slice(0, 12), 'cv', 20]],
    ['ai_action_settle', [victim, 'req-xxxxxxxx1', 'refund']],
    ['ai_action_refund_stale', [15]],
  ]) {
    const ph = args.map((_, i) => '$' + (i + 1)).join(',');
    const r = await as(role, sub, () => tryq(`SELECT public.${fn}(${ph})`, args));
    ok(`${role} cannot execute ${fn}`, !r.ok && /permission denied/i.test(r.err), r.ok ? 'EXECUTED' : r.err);
  }
}
let r = await as('authenticated', victim, () => tryq(`SELECT * FROM public.ai_action_ledger`));
ok('authenticated cannot read the ledger table', !r.ok || r.rows.length === 0, r.ok ? r.rows.length + ' rows' : r.err);
r = await as('authenticated', victim, () => tryq(`INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount, status) VALUES ($1,'forged-req-0001','cv','free',1,'committed')`, [victim]));
ok('authenticated cannot write the ledger table', !r.ok, r.ok ? 'INSERTED' : r.err);
r = await as('anon', null, () => tryq(`SELECT * FROM public.ai_action_ledger`));
ok('anon cannot read the ledger table', !r.ok || r.rows.length === 0, r.ok ? r.rows.length + ' rows' : r.err);

console.log('--- spend order, amounts and accounting');
const u1 = await mkUser({ remaining_credits: 45, free_cvs_left: 1, single_pass_credits: 1 });
r = await reserve(u1, 'cv-free-00000001'); ok('free CV allowance used first, 0 credits', r.ok && r.rows[0].r.source === 'free' && (await prof(u1)).r === 45 && (await prof(u1)).fc === 0);
r = await reserve(u1, 'cv-paid-00000001'); ok('then 20 monthly credits', r.ok && r.rows[0].r.source === 'monthly' && r.rows[0].r.charged === 20 && (await prof(u1)).r === 25);
r = await reserve(u1, 'cv-paid-00000002'); ok('second 20 monthly credits', r.ok && r.rows[0].r.charged === 20 && (await prof(u1)).r === 5);
let p = await prof(u1); ok('all three balance aliases stay in sync', p.r === p.cr && p.cr === p.cb, JSON.stringify(p));
r = await reserve(u1, 'cv-pass-00000001'); ok('then exactly one single-pass credit', r.ok && r.rows[0].r.source === 'pass' && (await prof(u1)).sp === 0 && (await prof(u1)).r === 5);
r = await reserve(u1, 'cv-none-00000001'); ok('nothing left is insufficient, no ledger row', r.ok && r.rows[0].r.status === 'insufficient' && (await su(`SELECT 1 FROM public.ai_action_ledger WHERE request_id='cv-none-00000001'`)).rows.length === 0);
r = await reserve(u1, 'cv-paid-00000001'); ok('replayed request id charges nothing', r.ok && r.rows[0].r.status === 'replay' && (await prof(u1)).r === 5);
r = await settle(u1, 'cv-paid-00000002', 'refund'); ok('refund restores exactly 20', r.ok && (await prof(u1)).r === 25);
r = await settle(u1, 'cv-paid-00000002', 'refund'); ok('double refund is a no-op', r.ok && r.rows[0].r.noop === true && (await prof(u1)).r === 25);
r = await settle(u1, 'cv-paid-00000001', 'commit'); ok('commit keeps the charge', r.ok && r.rows[0].r.status === 'committed');
r = await settle(u1, 'cv-paid-00000001', 'refund'); ok('committed reservation cannot be refunded', r.ok && r.rows[0].r.noop === true && (await prof(u1)).r === 25);
r = await settle(u1, 'cv-free-00000001', 'refund'); ok('free allowance refund restores the allowance', r.ok && (await prof(u1)).fc === 1);
r = await settle(u1, 'cv-pass-00000001', 'refund'); ok('pass refund restores the pass', r.ok && (await prof(u1)).sp === 1);
r = await settle(u1, 'req-does-not-exist', 'commit'); ok('settling an unknown request is not_found', r.ok && r.rows[0].r.status === 'not_found');

console.log('--- validation');
const u2 = await mkUser({ remaining_credits: 500 });
for (const [label, args] of [['amount 0', ['v-amount-0000001', 'cv', 0]], ['amount 101', ['v-amount-0000002', 'cv', 101]], ['negative amount', ['v-amount-0000003', 'cv', -5]], ['unknown kind', ['v-kind-00000001', 'free_money', 20]], ['short request id', ['short', 'cv', 20]], ['null kind', ['v-kind-00000002', null, 20]]]) {
  r = await svc(() => tryq(`SELECT public.ai_action_reserve($1,$2,$3,$4)`, [u2, ...args]));
  ok(`reserve rejects ${label}`, !r.ok && r.code === '22023', r.ok ? 'ACCEPTED' : r.err);
}
ok('rejected reservations did not change the balance', (await prof(u2)).r === 500);
r = await svc(() => tryq(`SELECT public.ai_action_settle($1,$2,'steal')`, [u2, 'v-amount-0000009']));
ok('settle rejects an unknown outcome', !r.ok && r.code === '22023');
r = await svc(() => tryq(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [uid(), 'no-profile-0000001']));
ok('no profile returns no_profile', r.ok && r.rows[0].r.status === 'no_profile');

console.log('--- isolation between users');
const a = await mkUser({ remaining_credits: 40 }), b = await mkUser({ remaining_credits: 40 });
await reserve(a, 'iso-same-request-1'); r = await reserve(b, 'iso-same-request-1');
ok('the same request id for another user is a separate reservation', r.ok && r.rows[0].r.status === 'reserved' && (await prof(b)).r === 20 && (await prof(a)).r === 20);
r = await settle(b, 'iso-same-request-1', 'refund'); ok("settling one user's id never touches the other", r.ok && (await prof(b)).r === 40 && (await prof(a)).r === 20);

console.log('--- stale reservations');
const s = await mkUser({ remaining_credits: 60 });
await reserve(s, 'stale-old-0000001'); await reserve(s, 'stale-new-0000001');
await su(`UPDATE public.ai_action_ledger SET created_at = now() - interval '30 minutes' WHERE request_id = 'stale-old-0000001'`);
r = await svc(() => tryq(`SELECT public.ai_action_refund_stale(15) AS n`));
ok('stale refund refunds only old reservations', r.ok && Number(r.rows[0].n) === 1 && (await prof(s)).r === 40, r.ok ? 'n=' + r.rows[0].n + ' balance ' + (await prof(s)).r : r.err);
r = await svc(() => tryq(`SELECT public.ai_action_refund_stale(1)`)); ok('stale refund rejects an age under 5 minutes', !r.ok && r.code === '22023');
const st = (await su(`SELECT request_id, status FROM public.ai_action_ledger WHERE user_id=$1 ORDER BY request_id`, [s])).rows;
ok('ledger statuses are right (old refunded, new still reserved)', st.find((x) => x.request_id === 'stale-old-0000001').status === 'refunded' && st.find((x) => x.request_id === 'stale-new-0000001').status === 'reserved');

console.log('--- end-user JWT inside the function body (defence in depth)');
await su(`GRANT EXECUTE ON FUNCTION public.ai_action_reserve(uuid,text,text,integer) TO authenticated`);
r = await as('authenticated', a, () => tryq(`SELECT public.ai_action_reserve($1,'enduser-0000001','cv',20)`, [a]));
ok('function body refuses an end user even if EXECUTE were granted', !r.ok && r.code === '42501', r.ok ? 'ALLOWED' : r.err);
await su(`REVOKE EXECUTE ON FUNCTION public.ai_action_reserve(uuid,text,text,integer) FROM authenticated`);

console.log(`\nLEDGER: ${pass} passed, ${fail} failed`);
