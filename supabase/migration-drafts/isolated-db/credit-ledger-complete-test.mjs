// Behavioural test of 20261221040000_credit_ledger_completeness.sql (production bundle step S14).
// Isolated in-memory PGlite only: baseline = repo migrations older than 20261218, then production-bundle.sql, then S14 a
// second time (re-run safety). Single connection, so true concurrency is covered by the real-PostgreSQL variant
// (real-postgres/credit-concurrency-test.mjs), not here. Run from a scratch directory (see README.md).
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };

for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* PGlite drift, see README */ }
}
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
const s14 = fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221040000_credit_ledger_completeness.sql'), 'utf8');
try { await db.exec(s14); ok('S14 applies on top of S0-S13', true); } catch (e) { ok('S14 applies on top of S0-S13', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(s14); ok('S14 can be applied a second time (re-run safe)', true); } catch (e) { ok('S14 can be applied a second time (re-run safe)', false, String(e.message).slice(0, 300)); }

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160), code: e.code }; } };
const svc = (sql, p) => as('service_role', null, () => tryq(sql, p));
const usr = (sub, sql, p) => as('authenticated', sub, () => tryq(sql, p));
const prof = async (id) => (await su(`SELECT remaining_credits r, credits_balance cb, single_pass_credits sp, free_proposals_left fp, free_cvs_left fc FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const rows = async (id, where = '') => (await su(`SELECT * FROM public.credit_transactions WHERE user_id=$1 ${where} ORDER BY created_at, id`, [id])).rows;
const sum = async (id) => Number((await su(`SELECT COALESCE(sum(amount),0) s FROM public.credit_transactions WHERE user_id=$1 AND unit='credits'`, [id])).rows[0].s);
async function mkUser(fields = {}) {
  const id = uid();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']);
  const f = { credits: 100, pass: 0, fp: 0, fc: 0, ...fields };
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$2, credits_balance=$2, single_pass_credits=$3, free_proposals_left=$4, free_cvs_left=$5 WHERE user_id=$1`, [id, f.credits, f.pass, f.fp, f.fc]);
  return id;
}
const reserve = (u, rid, kind = 'cv', amt = 20) => svc(`SELECT public.ai_action_reserve($1,$2,$3,$4) AS r`, [u, rid, kind, amt]);
const settle = (u, rid, out) => svc(`SELECT public.ai_action_settle($1,$2,$3) AS r`, [u, rid, out]);
const rid = () => 'req-' + uid().slice(0, 12);

// ── A. signup bonus: once, honest, idempotent ────────────────────────────────
console.log('--- signup bonus');
const fresh = uid();
await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [fresh, fresh + '@test.invalid']);
let r = await rows(fresh);
ok('a new account has exactly one ledger row: the signup bonus of 100', r.length === 1 && r[0].transaction_type === 'signup_bonus' && r[0].amount === 100 && r[0].balance_after === 100 && r[0].unit === 'credits', JSON.stringify(r.map((x) => [x.transaction_type, x.amount, x.balance_after])));
ok('the stored balance equals the ledger sum from the first row', (await prof(fresh)).r === 100 && await sum(fresh) === 100);
await su(`UPDATE public.profiles SET full_name='Someone' WHERE user_id=$1`, [fresh]);
await su(`UPDATE public.profiles SET last_seen_at = now() WHERE user_id=$1`, [fresh]).catch(() => {});
ok('logging in / editing the profile adds no ledger row', (await rows(fresh)).length === 1);
let x = await tryq(`INSERT INTO public.credit_transactions (user_id, amount, balance_after, transaction_type, description) VALUES ($1, 100, 200, 'signup_bonus', 'again')`, [fresh]);
ok('a second signup bonus for the same account is refused (replayed event / recreated profile)', !x.ok && x.code === '23505', x.err);
await su(`DELETE FROM public.profiles WHERE user_id=$1`, [fresh]);
ok('deleting the profile does not delete the history', (await rows(fresh)).length === 1);

// ── B. the ledger cannot be rewritten or forged by users ─────────────────────
console.log('--- ledger protection');
const a = await mkUser({ credits: 40 });
const b = await mkUser({ credits: 40 });
const aRow = (await rows(a))[0];
x = await tryq(`UPDATE public.credit_transactions SET amount = 999999 WHERE id=$1`, [aRow.id]);
ok('UPDATE of a ledger row raises, even for the owner role', !x.ok && /IMMUTABLE/.test(x.err), x.err);
x = await tryq(`DELETE FROM public.credit_transactions WHERE id=$1`, [aRow.id]);
ok('DELETE of a ledger row raises, even for the owner role', !x.ok && /IMMUTABLE/.test(x.err), x.err);
x = await usr(a, `INSERT INTO public.credit_transactions (user_id, amount, balance_after, transaction_type) VALUES ($1, 5000, 5000, 'bonus')`, [a]);
ok('a signed-in user cannot insert a credit grant for themselves', !x.ok, x.err);
x = await usr(a, `UPDATE public.credit_transactions SET amount = 5000 WHERE user_id=$1`, [a]);
ok('a signed-in user cannot change ledger amounts', !x.ok, x.err);
x = await usr(a, `DELETE FROM public.credit_transactions WHERE user_id=$1`, [a]);
ok('a signed-in user cannot delete their credit history', !x.ok, x.err);
x = await usr(a, `UPDATE public.profiles SET remaining_credits = 99999, credits_balance = 99999, credits_remaining = 99999 WHERE user_id=$1`, [a]);
ok('a signed-in user cannot raise their own balance (and nothing is recorded for the attempt)', (await prof(a)).r === 40 && (await rows(a, `AND amount = 99959`)).length === 0, x.err ?? 'no error, value reverted');
x = await usr(a, `SELECT user_id FROM public.credit_transactions`);
ok('a user reads only their own ledger rows', x.ok && x.rows.length > 0 && x.rows.every((row) => row.user_id === a), `rows=${x.rows?.length}`);
x = await usr(b, `SELECT count(*)::int n FROM public.credit_transactions WHERE user_id=$1`, [a]);
ok('another user cannot read this user\'s history', x.ok && x.rows[0].n === 0);
x = await as('anon', null, () => tryq(`SELECT count(*)::int n FROM public.credit_transactions`));
ok('anonymous visitors cannot read the ledger', !x.ok || x.rows[0].n === 0, x.err);
for (const [name, sql, args] of [
  ['ai_action_reserve', `SELECT public.ai_action_reserve($1,$2,'cv',20)`, [a, 'req-aaaaaaaa']],
  ['ai_action_settle', `SELECT public.ai_action_settle($1,$2,'refund')`, [a, 'req-aaaaaaaa']],
  ['credit_admin_adjust', `SELECT public.credit_admin_adjust($1, 5, 'reason long enough', $2)`, [a, b]],
]) {
  x = await usr(a, sql, args);
  ok(`a signed-in user cannot call ${name}`, !x.ok && /permission denied|FORBIDDEN/i.test(x.err), x.err);
}
x = await usr(a, `SELECT * FROM public.credit_ledger_reconciliation(10)`);
ok('a signed-in user cannot run the reconciliation report', !x.ok, x.err);
x = await usr(a, `SELECT public.credit_ledger_write($1, 50, 'credits', 'bonus', 50, NULL, NULL, 'x', NULL, '{}'::jsonb)`, [a]);
ok('the internal ledger writer is not callable by users', !x.ok, x.err);
x = await svc(`SELECT public.credit_ledger_write($1, 50, 'credits', 'bonus', 50, NULL, NULL, 'x', NULL, '{}'::jsonb)`, [a]);
ok('nor by the service role through the API', !x.ok, x.err);

// ── C. AI action: reserve = spend row, commit keeps it, refund reverses once ──
console.log('--- AI action lifecycle');
const u1 = await mkUser({ credits: 40 });
const before1 = (await rows(u1)).length;
const k1 = rid();
r = await reserve(u1, k1);
ok('reserve charges 20 monthly credits', r.ok && r.rows[0].r.status === 'reserved' && r.rows[0].r.source === 'monthly' && (await prof(u1)).r === 20, JSON.stringify(r.rows?.[0]?.r));
let spend = await rows(u1, `AND transaction_type='ai_spend'`);
ok('exactly one ai_spend row: -20, balance after 20, request id referenced', spend.length === 1 && spend[0].amount === -20 && spend[0].balance_after === 20 && spend[0].reference_id === k1 && spend[0].unit === 'credits');
r = await reserve(u1, k1);
ok('a duplicate request id is a replay: no second charge, no second row', r.ok && r.rows[0].r.status === 'replay' && (await prof(u1)).r === 20 && (await rows(u1, `AND transaction_type='ai_spend'`)).length === 1);
r = await settle(u1, k1, 'commit');
ok('commit keeps the spend and adds no row', r.ok && r.rows[0].r.status === 'committed' && (await rows(u1)).length === before1 + 1);
r = await settle(u1, k1, 'refund');
ok('a refund after a completed operation is refused (no refund row, balance unchanged)', r.ok && r.rows[0].r.noop === true && (await prof(u1)).r === 20 && (await rows(u1, `AND transaction_type='ai_refund'`)).length === 0);
const k2 = rid();
await reserve(u1, k2);
ok('a second operation takes the balance to 0', (await prof(u1)).r === 0);
r = await settle(u1, k2, 'refund');
ok('a failed operation is refunded exactly what was taken', r.ok && r.rows[0].r.status === 'refunded' && (await prof(u1)).r === 20);
const refunds = await rows(u1, `AND transaction_type='ai_refund'`);
ok('the refund row is +20 with the balance after it', refunds.length === 1 && refunds[0].amount === 20 && refunds[0].balance_after === 20);
r = await settle(u1, k2, 'refund');
ok('a second refund for the same operation does nothing (no double refund)', r.ok && r.rows[0].r.noop === true && (await prof(u1)).r === 20 && (await rows(u1, `AND transaction_type='ai_refund'`)).length === 1);
ok('stored balance = ledger sum after spend, commit, refund, replay', await sum(u1) === (await prof(u1)).r, `sum=${await sum(u1)} balance=${(await prof(u1)).r}`);

// ── D. exhaustion and boundaries ─────────────────────────────────────────────
console.log('--- exhaustion');
const exact = await mkUser({ credits: 20 });
r = await reserve(exact, rid());
ok('balance exactly equal to the cost: the operation is allowed and ends at 0', r.ok && r.rows[0].r.status === 'reserved' && (await prof(exact)).r === 0);
r = await reserve(exact, rid());
ok('then the next operation is rejected', r.ok && r.rows[0].r.status === 'insufficient' && (await prof(exact)).r === 0);
const short = await mkUser({ credits: 19 });
const shortBefore = (await rows(short)).length;
r = await reserve(short, rid());
ok('one credit below the cost: rejected, nothing deducted, no ledger row, no AI reservation', r.ok && r.rows[0].r.status === 'insufficient' && (await prof(short)).r === 19 && (await rows(short)).length === shortBefore
  && Number((await su(`SELECT count(*) n FROM public.ai_action_ledger WHERE user_id=$1`, [short])).rows[0].n) === 0);
const zero = await mkUser({ credits: 0 });
r = await reserve(zero, rid());
ok('a zero balance cannot start a paid operation', r.ok && r.rows[0].r.status === 'insufficient' && (await prof(zero)).r === 0);
const neg = await mkUser({ credits: 10 });
await su(`ALTER TABLE public.profiles DISABLE TRIGGER trg_sync_profile_credit_aliases`);
await su(`UPDATE public.profiles SET remaining_credits=-5, credits_remaining=-5, credits_balance=-5 WHERE user_id=$1`, [neg]);
await su(`ALTER TABLE public.profiles ENABLE TRIGGER trg_sync_profile_credit_aliases`);
r = await reserve(neg, rid());
ok('a corrupted negative legacy balance is treated as 0 and cannot start an operation', r.ok && r.rows[0].r.status === 'insufficient' && r.rows[0].r.remaining === 0);
const twice = await mkUser({ credits: 20 });
const [t1, t2] = [rid(), rid()];
const [ra, rb] = [await reserve(twice, t1), await reserve(twice, t2)];
const statuses = [ra.rows[0].r.status, rb.rows[0].r.status].sort();
ok('two operations on a balance that pays for one: exactly one is reserved (sequential on PGlite; true concurrency in the real-Postgres test)', statuses[0] === 'insufficient' && statuses[1] === 'reserved' && (await prof(twice)).r === 0);
for (const bad of [0, 101, -5]) {
  x = await reserve(zero, rid(), 'cv', bad);
  ok(`an invalid amount (${bad}) is rejected`, !x.ok && /INVALID_AI_RESERVATION/.test(x.err));
}
console.log('--- pass and free allowance are ledgered in their own units');
const passU = await mkUser({ credits: 0, pass: 1 });
const kp = rid();
r = await reserve(passU, kp);
const passRows = await rows(passU, `AND unit='pass'`);
ok('with no credits a Single Pass pays: pass -1, balance after 0, unit pass', r.rows[0].r.source === 'pass' && passRows.some((p) => p.transaction_type === 'ai_spend' && p.amount === -1 && p.balance_after === 0));
await settle(passU, kp, 'refund');
ok('refunding a pass-paid operation gives the pass back and records it', (await prof(passU)).sp === 1 && (await rows(passU, `AND unit='pass' AND transaction_type='ai_refund'`)).length === 1);
ok('pass rows never touch the credits sum', await sum(passU) === (await prof(passU)).r);
const freeU = await mkUser({ credits: 0, fc: 1 });
r = await reserve(freeU, rid(), 'cv');
ok('the free CV allowance is spent first and ledgered as free_cv', r.rows[0].r.source === 'free' && (await rows(freeU, `AND unit='free_cv' AND transaction_type='ai_spend'`)).length === 1);

// ── E. subscription and Single Pass grants ───────────────────────────────────
console.log('--- grants');
const limit = Number((await su(`SELECT public.billing_plan_credit_limit('standard') l`)).rows[0].l);
const sub = await mkUser({ credits: 100 });
const apply = (u, key, period = 'monthly', status = 'active') => svc(`SELECT public.apply_subscription_entitlements($1,'standard',$2,$3,'ctm_t1','sub_t1',$4,NULL) AS r`, [u, period, status, key]);
r = await apply(sub, 'sub_t1:period1');
ok('a verified subscription payment grants the plan credits once (activation)', r.ok && r.rows[0].r.applied === true && (await prof(sub)).r === limit, JSON.stringify(r.rows?.[0]?.r));
let grants = await rows(sub, `AND transaction_type='subscription_grant'`);
ok('the grant is in the history: +delta, balance after = plan credits', grants.length === 1 && grants[0].amount === limit - 100 && grants[0].balance_after === limit);
r = await apply(sub, 'sub_t1:period1');
ok('a duplicate webhook delivery (same grant key) grants nothing and adds no row', r.ok && r.rows[0].r.reason === 'duplicate' && (await prof(sub)).r === limit && (await rows(sub, `AND transaction_type='subscription_grant'`)).length === 1);
await reserve(sub, rid());
r = await apply(sub, 'sub_t1:period2');
ok('a monthly renewal refills to the plan limit (one new row: the 20 that were spent)', r.ok && (await prof(sub)).r === limit && (await rows(sub, `AND transaction_type='subscription_grant'`)).length === 2);
await reserve(sub, rid());
r = await apply(sub, 'sub_t1:year1', 'yearly');
ok('an annual payment does not mint twelve monthly grants: balance unchanged, no new row', r.ok && (await prof(sub)).r === limit - 20 && (await rows(sub, `AND transaction_type='subscription_grant'`)).length === 2, JSON.stringify(r.rows?.[0]?.r));
r = await apply(sub, 'sub_t1:period3', 'monthly', 'canceled');
ok('a canceled / unpaid status can never carry a grant', !r.ok && /INVALID_SUBSCRIPTION_STATUS/.test(r.err));
x = await usr(sub, `SELECT public.apply_subscription_entitlements($1,'standard','monthly','active',NULL,NULL,'k-browser',NULL)`, [sub]);
ok('a browser (signed-in user) cannot trigger a grant: the checkout redirect grants nothing', !x.ok && /permission denied|FORBIDDEN/i.test(x.err), x.err);
await su(`UPDATE public.profiles SET credit_reset_date = now() - interval '1 day' WHERE user_id=$1`, [sub]);
const beforeReset = await prof(sub);
await svc(`SELECT public.reset_monthly_credits_if_due($1)`, [sub]);
const afterReset = await prof(sub);
const resetRows = await rows(sub, `AND transaction_type='monthly_grant'`);
const expectedRefill = Math.min(beforeReset.r + limit, limit * 2); // annual billing carries unused credits up to 2x (reset_monthly_credits_if_due)
ok('the due refill is recorded as monthly_grant with the exact delta (annual: carry-over capped at 2x)', afterReset.r === expectedRefill && resetRows.length === 1 && resetRows[0].amount === expectedRefill - beforeReset.r && resetRows[0].balance_after === expectedRefill, `before=${beforeReset.r} after=${afterReset.r}`);
ok('the credits balance still equals the ledger sum after grants, spends and refills', await sum(sub) === (await prof(sub)).r, `sum=${await sum(sub)} balance=${(await prof(sub)).r}`);

const buyer = await mkUser({ credits: 0 });
r = await svc(`SELECT public.grant_single_pass($1,'paddle','txn_sp_1') AS r`, [buyer]);
let pr = await rows(buyer, `AND unit='pass'`);
ok('a verified Single Pass purchase creates exactly one grant row (+1 pass, balance after 1)', r.ok && (await prof(buyer)).sp === 1 && pr.length === 1 && pr[0].transaction_type === 'single_pass_purchase' && pr[0].amount === 1 && pr[0].balance_after === 1);
await svc(`SELECT public.grant_single_pass($1,'paddle','txn_sp_1') AS r`, [buyer]);
ok('the same Paddle transaction delivered again grants nothing more', (await prof(buyer)).sp === 1 && (await rows(buyer, `AND unit='pass'`)).length === 1);
x = await usr(buyer, `SELECT public.grant_single_pass($1,'paddle','txn_forged')`, [buyer]);
ok('a signed-in user cannot grant themselves a pass', !x.ok && /permission denied|FORBIDDEN/i.test(x.err), x.err);
r = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_sp_1',NULL,NULL,false,false,$1) AS r`, [buyer]);
ok('a refund of an unused pass takes it back and records purchase_refund', r.rows[0].r.result === 'revoked' && (await prof(buyer)).sp === 0 && (await rows(buyer, `AND transaction_type='purchase_refund'`)).length === 1);
await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_sp_1',NULL,NULL,false,false,$1) AS r`, [buyer]);
ok('a repeated refund event changes nothing', (await rows(buyer, `AND transaction_type='purchase_refund'`)).length === 1 && (await prof(buyer)).sp === 0);
await svc(`SELECT public.grant_single_pass($1,'paddle','txn_sp_2')`, [buyer]);
await reserve(buyer, rid());
r = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_sp_2',NULL,NULL,false,false,$1) AS r`, [buyer]);
ok('a refund of an already used pass recovers nothing and touches no other credits', r.rows[0].r.result === 'already_used' && (await prof(buyer)).r === 0);

// ── F. authorised manual correction ──────────────────────────────────────────
console.log('--- manual adjustment');
const admin = await mkUser({ credits: 0 });
await su(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin') ON CONFLICT DO NOTHING`, [admin]);
const target = await mkUser({ credits: 30 });
x = await svc(`SELECT public.credit_admin_adjust($1, 50, 'support credit for failed export 123', $2)`, [target, a]);
ok('an actor without the admin role cannot adjust', !x.ok && /ACTOR_NOT_AUTHORIZED/.test(x.err), x.err);
x = await svc(`SELECT public.credit_admin_adjust($1, 50, 'short', $2)`, [target, admin]);
ok('an adjustment needs a real reason', !x.ok && /ADJUSTMENT_REASON_REQUIRED/.test(x.err), x.err);
x = await svc(`SELECT public.credit_admin_adjust($1, -500, 'remove credits granted by mistake', $2)`, [target, admin]);
ok('an adjustment cannot make the balance negative', !x.ok && /NEGATIVE/.test(x.err) && (await prof(target)).r === 30, x.err);
x = await svc(`SELECT public.credit_admin_adjust($1, 50, 'support credit for failed export 123', $2) AS r`, [target, admin]);
const adj = await rows(target, `AND transaction_type='admin_adjustment'`);
ok('an authorised adjustment is applied once and leaves a permanent row naming the actor and the reason', x.ok && (await prof(target)).r === 80 && adj.length === 1 && adj[0].amount === 50 && adj[0].balance_after === 80 && adj[0].metadata.actor === admin && /failed export/.test(adj[0].description));
ok('the ledger still equals the balance after the adjustment (single row, no double count)', await sum(target) === 80);

// ── G. reconciliation reports gaps instead of hiding them ────────────────────
console.log('--- reconciliation');
const legacy = await mkUser({ credits: 60 });
await su(`ALTER TABLE public.profiles DISABLE TRIGGER zzz_profiles_credit_ledger`);
await su(`UPDATE public.profiles SET remaining_credits=67, credits_remaining=67, credits_balance=67 WHERE user_id=$1`, [legacy]);
await su(`ALTER TABLE public.profiles ENABLE TRIGGER zzz_profiles_credit_ledger`);
x = await svc(`SELECT * FROM public.credit_ledger_reconciliation(1000)`);
const gap = x.ok ? x.rows.find((g) => g.user_id === legacy) : null;
ok('an account whose balance moved without a ledger row is listed with the exact difference (nothing auto-corrected)', Boolean(gap) && Number(gap.difference) === 7 && (await prof(legacy)).r === 67, JSON.stringify(gap));
ok('accounts that reconcile are not listed', x.ok && !x.rows.some((g) => g.user_id === u1 || g.user_id === sub || g.user_id === target));
await su(`UPDATE public.profiles SET remaining_credits=70, credits_remaining=70, credits_balance=70 WHERE user_id=$1`, [legacy]);
const unattributed = await rows(legacy, `AND transaction_type='balance_change' AND amount=3`);
ok('an unnamed service write is still recorded (balance_change, source unattributed)', unattributed.length === 1 && unattributed[0].metadata.source === 'unattributed');

// ── H. shape ─────────────────────────────────────────────────────────────────
const trig = (await su(`SELECT count(*)::int n FROM pg_trigger WHERE tgname IN ('zzz_profiles_credit_ledger','ai_action_credit_rows_ins','ai_action_credit_rows_upd','credit_transactions_no_rewrite') AND NOT tgisinternal`)).rows[0].n;
ok('S14 installed each trigger exactly once even though it ran twice', trig === 4, String(trig));
const cfg = (await su(`SELECT proname, proconfig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('ai_action_reserve','ai_action_settle','apply_credit_change','reset_monthly_credits_if_due','apply_subscription_entitlements','grant_single_pass','revoke_paddle_purchase')`)).rows;
ok('the reason setting is attached to the money-moving functions', cfg.length >= 7 && cfg.every((c) => (c.proconfig || []).some((s) => s.startsWith('application_name=sovereign:'))), JSON.stringify(cfg.filter((c) => !(c.proconfig || []).some((s) => s.startsWith('application_name=sovereign:'))).map((c) => c.proname)));
const defs = (await su(`SELECT proname, prosecdef, proconfig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('credit_ledger_write','profiles_credit_ledger','ai_action_credit_rows','credit_admin_adjust','credit_ledger_reconciliation')`)).rows;
ok('every new SECURITY DEFINER function pins search_path', defs.length === 5 && defs.every((d) => d.prosecdef && (d.proconfig || []).some((s) => s.startsWith('search_path='))));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
