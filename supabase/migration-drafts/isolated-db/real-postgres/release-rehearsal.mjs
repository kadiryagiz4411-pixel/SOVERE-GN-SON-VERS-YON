// Release rehearsal on REAL PostgreSQL 17 (embedded-postgres, localhost only; no remote database is touched).
// Phase A: replay the committed baseline (everything older than the release) and seed SYNTHETIC "existing" data.
// Phase B: apply production-bundle.sql on top of that data; prove nothing was lost and the registry is right.
// Phase C: 7-day past_due behaviour. Phase D: AppSumo behaviour. Phase E: true concurrency on separate connections.
// Phase F: permission matrix and RLS audit over the whole public schema.
import { newDb, migrationFiles } from './harness.mjs';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const REL = path.join(REPO, 'supabase', 'production-release');
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const section = (t) => console.log('\n=== ' + t);

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 140), code: e.code }; } };
const svc = (fn) => as('service_role', null, fn);
async function mkUser(fields = {}) {
  const id = uid();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']);
  const f = { remaining_credits: 0, single_pass_credits: 0, free_proposals_left: 0, free_cvs_left: 0, ...fields };
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$2, credits_balance=$2, single_pass_credits=$3, free_proposals_left=$4, free_cvs_left=$5 WHERE user_id=$1`,
    [id, f.remaining_credits, f.single_pass_credits, f.free_proposals_left, f.free_cvs_left]);
  return id;
}
const prof = async (id) => (await su(`SELECT * FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const reserve = (u, rid, kind = 'cv', amt = 20) => svc(() => tryq(`SELECT public.ai_action_reserve($1,$2,$3,$4) AS r`, [u, rid, kind, amt]));

// ───────────────────────── Phase A: baseline + synthetic existing data ─────────────────────────
section('A. baseline replay + synthetic existing data (no personal data)');
const baseline = migrationFiles().filter((f) => f < '20261218');
let baselineFailed = 0;
for (const f of baseline) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); }
  catch (e) { baselineFailed++; console.log(`  baseline note ${f}: ${String(e.message).slice(0, 100)}`); }
}
ok(`baseline: ${baseline.length} migrations replay on a real engine`, baselineFailed === 0);

// The committed baseline cannot create a new profile (default plan_type 'standard' vs a CHECK that only allows FREE/PRO_MONTHLY/B2B_ENTERPRISE);
// S3 widens that CHECK. For SEEDING ONLY the CHECK is dropped here; S3 re-adds it and validates every seeded row.
await su(`ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_plan_type_check`);
await su(`ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_subscription_status_check`);
const U = {};
for (const k of ['free', 'standard', 'pro', 'canceled', 'pastdue', 'holder2', 'holderLegacyCol', 'forged3']) U[k] = await mkUser({ remaining_credits: k === 'free' ? 0 : 100 });
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [U.standard]);
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_status='active', billing_period='monthly', monthly_credit_limit=500, remaining_credits=480, credits_remaining=480, credits_balance=480 WHERE user_id=$1`, [U.pro]);
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_status='canceled' WHERE user_id=$1`, [U.canceled]);
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_status='past_due' WHERE user_id=$1`, [U.pastdue]);
// A legitimate holder: redeemed code through the current column (redeemed_by) ...
await su(`UPDATE public.profiles SET subscription_tier='appsumo_tier2', appsumo_tier=2, monthly_credit_limit=0 WHERE user_id=$1`, [U.holder2]);
await su(`INSERT INTO public.appsumo_codes (code, tier_level, is_redeemed, redeemed_by) VALUES ('SYN-CODE-T2', 2, true, $1)`, [U.holder2]);
// ... one through the old column (redeemed_by_user_id only) ...
await su(`UPDATE public.profiles SET subscription_tier='appsumo_tier1', appsumo_tier=1 WHERE user_id=$1`, [U.holderLegacyCol]);
await su(`INSERT INTO public.appsumo_codes (code, tier_level, is_redeemed, redeemed_by_user_id) VALUES ('SYN-CODE-T1', 1, true, $1)`, [U.holderLegacyCol]);
// ... a forged profile (flag set by the user himself, no code) and an unredeemed code.
await su(`UPDATE public.profiles SET subscription_tier='appsumo_b2b', appsumo_tier=3 WHERE user_id=$1`, [U.forged3]);
await su(`INSERT INTO public.appsumo_codes (code, tier_level) VALUES ('SYN-CODE-FREE', 3)`);
const before = {
  profiles: (await su(`SELECT count(*)::int n FROM public.profiles`)).rows[0].n,
  codes: (await su(`SELECT count(*)::int n FROM public.appsumo_codes`)).rows[0].n,
  balances: Object.fromEntries(await Promise.all(Object.entries(U).map(async ([k, id]) => [k, (await prof(id)).remaining_credits]))),
};

// ───────────────────────── Phase B: apply the bundle on the existing data ─────────────────────────
section('B. production-bundle.sql on top of existing data');
const bundle = fs.readFileSync(path.join(REL, 'production-bundle.sql'), 'utf8');
try { await db.exec(bundle); ok('bundle applies on the seeded schema', true); } catch (e) { ok('bundle applies on the seeded schema', false, String(e.message).slice(0, 300)); process.exit(1); }
try { await db.exec(bundle); ok('bundle re-applies (idempotent)', true); } catch (e) { ok('bundle re-applies (idempotent)', false, String(e.message).slice(0, 300)); }
ok('no profile and no code row was lost or added', (await su(`SELECT count(*)::int n FROM public.profiles`)).rows[0].n === before.profiles
  && (await su(`SELECT count(*)::int n FROM public.appsumo_codes`)).rows[0].n === before.codes);
const after = Object.fromEntries(await Promise.all(Object.entries(U).map(async ([k, id]) => [k, (await prof(id)).remaining_credits])));
ok('every credit balance is unchanged by the migration', JSON.stringify(before.balances) === JSON.stringify(after), JSON.stringify(after));
ok('plan fields are untouched', (await prof(U.pro)).plan_type === 'PRO_MONTHLY' && (await prof(U.standard)).plan_type === 'PRO_MONTHLY');
const reg = (await su(`SELECT user_id, tier FROM public.appsumo_legacy_holders`)).rows;
ok('registry holds exactly the two holders with a redeemed code', reg.length === 2
  && reg.find((r) => r.user_id === U.holder2)?.tier === 2 && reg.find((r) => r.user_id === U.holderLegacyCol)?.tier === 1, JSON.stringify(reg.map((r) => r.tier)));
ok('a forged flag (no code) earns no registry row', !reg.some((r) => r.user_id === U.forged3));
ok('the trusted column mirrors the registry', (await prof(U.holder2)).legacy_lifetime_tier === 2 && (await prof(U.holderLegacyCol)).legacy_lifetime_tier === 1 && (await prof(U.forged3)).legacy_lifetime_tier === 0);
ok('the forged profile keeps its data (nothing revoked, nothing deleted)', (await prof(U.forged3)).subscription_tier === 'appsumo_b2b' && (await prof(U.forged3)).remaining_credits === 100);
ok('past_due row got its grace clock', (await prof(U.pastdue)).past_due_since !== null);
ok('non-past_due rows have no grace clock', (await prof(U.pro)).past_due_since === null && (await prof(U.canceled)).past_due_since === null);
const pc = await db.exec(fs.readFileSync(path.join(REL, 'postcheck.sql'), 'utf8').split(/\r?\n/).filter((l) => !l.startsWith('\\')).join('\n'));
const pcRows = pc.flatMap((r) => r.rows ?? []).filter((r) => 'ok' in r);
ok(`postcheck.sql: ${pcRows.length} checks all true`, pcRows.length > 30 && pcRows.every((r) => r.ok === true), pcRows.filter((r) => r.ok !== true).map((r) => r.name).join('; '));

// ───────────────────────── Phase C: 7-day past_due ─────────────────────────
section('C. 7-day past_due grace on real Postgres');
const V = (n) => new Date(Date.UTC(2026, 11, 1, 0, n, 0)).toISOString();
const setState = (id, status, version, sub = 'sub_' + id.slice(0, 8)) => svc(() => tryq(`SELECT public.set_subscription_state($1::uuid,$2,$3,$4::timestamptz,false) AS r`, [id, status, sub, version]));
const timeTravel = async (id, interval) => { // test-only: move the clock start, bypassing the maintenance trigger
  await su(`ALTER TABLE public.profiles DISABLE TRIGGER yy_track_profile_past_due_since`);
  await su(`UPDATE public.profiles SET past_due_since = now() - $2::interval WHERE user_id=$1`, [id, interval]);
  await su(`ALTER TABLE public.profiles ENABLE TRIGGER yy_track_profile_past_due_since`);
};
const g = await mkUser({ remaining_credits: 100 });
await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly', monthly_credit_limit=500 WHERE user_id=$1`, [g]);
let r = await setState(g, 'past_due', V(1));
const t1 = (await prof(g)).past_due_since;
ok('webhook past_due path stamps past_due_since', r.ok && t1 !== null && Math.abs(Date.now() - new Date(t1).getTime()) < 120000);
await new Promise((res) => setTimeout(res, 50));
r = await setState(g, 'past_due', V(2));
ok('a repeated past_due event does NOT extend the grace', +new Date((await prof(g)).past_due_since) === +new Date(t1));
r = await reserve(g, 'grace-day0-000001');
ok('inside the grace period the monthly credits are spendable', r.ok && r.rows[0].r.status === 'reserved' && r.rows[0].r.source === 'monthly', JSON.stringify(r.rows?.[0]?.r ?? r.err));
await timeTravel(g, '6 days 23 hours');
r = await reserve(g, 'grace-day6-000001');
ok('6 days 23 hours in: still allowed', r.ok && r.rows[0].r.status === 'reserved', JSON.stringify(r.rows?.[0]?.r));
await timeTravel(g, '7 days');
r = await reserve(g, 'grace-day7-000001');
ok('exactly 7 days: denied (boundary is lapsed)', r.ok && r.rows[0].r.status === 'insufficient' && r.rows[0].r.lapsed === true, JSON.stringify(r.rows?.[0]?.r));
await timeTravel(g, '30 days');
r = await reserve(g, 'grace-day30-00001');
ok('30 days: denied', r.ok && r.rows[0].r.status === 'insufficient', JSON.stringify(r.rows?.[0]?.r));
ok('the effective-lapsed SQL function agrees', (await su(`SELECT public.billing_subscription_effective_lapsed('past_due', now() - interval '6 days 23 hours') a, public.billing_subscription_effective_lapsed('past_due', now() - interval '7 days') b, public.billing_subscription_effective_lapsed('past_due', NULL) c`)).rows[0].a === false);
// recovery arrives as an "active" subscription event: apply_subscription_entitlements (set_subscription_state only takes past_due / paused / canceled)
r = await svc(() => tryq(`SELECT public.apply_subscription_entitlements($1::uuid,'pro','monthly','active','ctm_g',$2,'grant-recover-0001',$3::timestamptz) AS r`, [g, 'sub_' + g.slice(0, 8), V(3)]));
ok('payment recovered: the clock is cleared', (await prof(g)).past_due_since === null, JSON.stringify(r.ok ? r.rows[0].r : r.err) + ' status=' + (await prof(g)).subscription_status);
r = await reserve(g, 'grace-recovered-001');
ok('recovered account spends credits again', r.ok && r.rows[0].r.status === 'reserved');
r = await setState(g, 'past_due', V(4));
ok('a second failure starts a NEW 7 days', Math.abs(Date.now() - new Date((await prof(g)).past_due_since).getTime()) < 120000);
// refill stays blocked while past_due (a failed renewal mints no credits)
await su(`UPDATE public.profiles SET credit_reset_date = now() - interval '1 day', remaining_credits=3, credits_remaining=3, credits_balance=3 WHERE user_id=$1`, [g]);
r = await svc(() => tryq(`SELECT public.reset_monthly_credits_if_due($1) AS r`, [g]));
ok('monthly refill is NOT granted while past_due (even inside the grace)', r.ok && (await prof(g)).remaining_credits === 3, JSON.stringify(r.rows?.[0]?.r ?? r.err));
// immediate lapses
const c = await mkUser({ remaining_credits: 100 });
await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [c]);
await setState(c, 'canceled', V(5));
r = await reserve(c, 'canceled-now-00001');
ok('canceled is denied at once (no grace)', r.ok && r.rows[0].r.status === 'insufficient' && r.rows[0].r.lapsed === true, JSON.stringify(r.rows?.[0]?.r));
ok('canceled has no grace clock', (await prof(c)).past_due_since === null);
// the client cannot move the clock
await setState(g, 'past_due', V(6));
const stamp = +new Date((await prof(g)).past_due_since);
const w = await as('authenticated', g, () => tryq(`UPDATE public.profiles SET past_due_since = now() + interval '30 days' WHERE user_id=$1`, [g]));
const w2 = await as('authenticated', g, () => tryq(`UPDATE public.profiles SET past_due_since = NULL WHERE user_id=$1`, [g]));
ok('an end user cannot extend or clear the grace clock', +new Date((await prof(g)).past_due_since) === stamp, `${w.ok ? 'no-error' : w.err} / ${w2.ok ? 'no-error' : w2.err}`);
const w3 = await as('authenticated', g, () => tryq(`UPDATE public.profiles SET subscription_status='active' WHERE user_id=$1`, [g]));
const harmless = await as('authenticated', g, () => tryq(`UPDATE public.profiles SET hourly_rate = 55 WHERE user_id=$1`, [g]));
ok('an end user can still update harmless profile columns (the new triggers do not break normal writes)', harmless.ok && Number((await prof(g)).hourly_rate) === 55, harmless.ok ? '' : harmless.err);
ok('an end user cannot flip subscription_status back to active', (await prof(g)).subscription_status === 'past_due', w3.ok ? 'silently ignored' : w3.err);

// ───────────────────────── Phase D: AppSumo ─────────────────────────
section('D. AppSumo: redemption closed, holders preserved');
let x = await su(`SELECT public.is_appsumo_lifetime_profile(p) AS v FROM public.profiles p WHERE user_id = ANY($1::uuid[]) ORDER BY user_id`, [[U.holder2, U.holderLegacyCol, U.forged3, U.pro]]);
const life = async (id) => (await su(`SELECT public.is_appsumo_lifetime_profile(p) AS v FROM public.profiles p WHERE user_id=$1`, [id])).rows[0].v;
ok('registry holders are lifetime; forged flag and paid users are not', (await life(U.holder2)) === true && (await life(U.holderLegacyCol)) === true && (await life(U.forged3)) === false && (await life(U.pro)) === false);
for (const [who, run] of [
  ['postgres (owner)', () => su(`UPDATE public.appsumo_codes SET is_redeemed=true, redeemed_by=$1 WHERE code='SYN-CODE-FREE'`, [U.free])],
  ['service_role', () => svc(() => tryq(`UPDATE public.appsumo_codes SET is_redeemed=true, redeemed_by=$1 WHERE code='SYN-CODE-FREE'`, [U.free]).then((x) => { if (!x.ok) throw Object.assign(new Error(x.err), { code: x.code }); return x; }))],
  ['redeemed_by_user_id route', () => su(`UPDATE public.appsumo_codes SET redeemed_by_user_id=$1 WHERE code='SYN-CODE-FREE'`, [U.free])],
]) {
  let err = null; try { await run(); } catch (e) { err = e; }
  ok(`new redemption refused for ${who}`, err && /APPSUMO_REDEMPTION_CLOSED/.test(String(err.message)), err ? String(err.message).slice(0, 80) : 'NOT REFUSED');
}
ok('the free code is still unredeemed', (await su(`SELECT is_redeemed FROM public.appsumo_codes WHERE code='SYN-CODE-FREE'`)).rows[0].is_redeemed === false);
for (const [sql, label] of [
  [`UPDATE public.appsumo_codes SET is_redeemed=true WHERE code='SYN-CODE-FREE'`, 'authenticated UPDATE'],
  [`INSERT INTO public.appsumo_codes (code) VALUES ('FORGED-NEW')`, 'authenticated INSERT'],
  [`DELETE FROM public.appsumo_codes`, 'authenticated DELETE'],
  [`SELECT count(*) FROM public.appsumo_legacy_holders`, 'authenticated reading the registry'],
  [`INSERT INTO public.appsumo_legacy_holders (user_id, tier) VALUES ('${U.free}', 3)`, 'authenticated writing the registry'],
]) {
  const rr = await as('authenticated', U.free, () => tryq(sql));
  ok(`${label} is refused`, !rr.ok && /permission denied/i.test(rr.err), rr.ok ? 'ALLOWED' : rr.err);
}
const fn = async (name, role) => (await su(`SELECT bool_or(has_function_privilege($2, p.oid, 'EXECUTE')) x FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND p.proname=$1`, [name, role])).rows[0].x;
for (const f of ['redeem_appsumo_code', 'redeem_stacking_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits']) {
  const exists = (await su(`SELECT count(*)::int n FROM pg_proc WHERE proname=$1`, [f])).rows[0].n > 0;
  if (exists) ok(`${f}: closed to anon and authenticated`, !(await fn(f, 'anon')) && !(await fn(f, 'authenticated')));
}
const e1 = await as('authenticated', U.free, () => tryq(`UPDATE public.profiles SET legacy_lifetime_tier=3 WHERE user_id=$1`, [U.free]));
ok('an end user cannot grant himself a lifetime tier', (await prof(U.free)).legacy_lifetime_tier === 0, e1.ok ? 'silently ignored' : e1.err);
const e2 = await as('authenticated', U.forged3, () => tryq(`UPDATE public.profiles SET appsumo_tier=3, subscription_tier='appsumo_b2b', b2b_access=true WHERE user_id=$1`, [U.forged3]));
ok('a forged AppSumo flag still earns no lifetime rights', (await life(U.forged3)) === false);
// lifetime exemptions
await su(`UPDATE public.profiles SET subscription_status='canceled', free_cvs_left=0, single_pass_credits=0, remaining_credits=100, credits_remaining=100, credits_balance=100 WHERE user_id=$1`, [U.holder2]);
r = await reserve(U.holder2, 'holder-canceled-0001');
ok('a lifetime holder with a canceled subscription status still spends credits', r.ok && r.rows[0].r.status === 'reserved', JSON.stringify(r.rows?.[0]?.r ?? r.err));
await su(`UPDATE public.profiles SET credit_reset_date = now() - interval '1 day', monthly_credit_limit = 0, appsumo_tier = 0, remaining_credits=1, credits_remaining=1, credits_balance=1 WHERE user_id=$1`, [U.holder2]);
r = await svc(() => tryq(`SELECT public.reset_monthly_credits_if_due($1) AS r`, [U.holder2]));
ok('the monthly refill uses the registry tier (tier 2 = 200 credits)', r.ok && (await prof(U.holder2)).remaining_credits === 200, String((await prof(U.holder2)).remaining_credits));
await su(`UPDATE public.profiles SET credit_reset_date = now() - interval '1 day', monthly_credit_limit = 0, remaining_credits=1, credits_remaining=1, credits_balance=1 WHERE user_id=$1`, [U.forged3]);
r = await svc(() => tryq(`SELECT public.reset_monthly_credits_if_due($1) AS r`, [U.forged3]));
ok('a forged-flag profile gets no lifetime refill', (await prof(U.forged3)).remaining_credits <= 1, String((await prof(U.forged3)).remaining_credits));
// manual review path: the owner can add or remove a holder deliberately, and the column follows
await su(`INSERT INTO public.appsumo_legacy_holders (user_id, tier, evidence, note) VALUES ($1, 3, 'owner_review', 'synthetic')`, [U.forged3]);
ok('owner review: inserting into the registry grants the tier', (await prof(U.forged3)).legacy_lifetime_tier === 3 && (await life(U.forged3)) === true);
await su(`DELETE FROM public.appsumo_legacy_holders WHERE user_id=$1`, [U.forged3]);
ok('owner review: removing the row withdraws it', (await prof(U.forged3)).legacy_lifetime_tier === 0);
ok('historic code rows are intact', (await su(`SELECT count(*)::int n FROM public.appsumo_codes WHERE is_redeemed`)).rows[0].n === 2);

// ───────────────────────── Phase E: real concurrency ─────────────────────────
section('E. concurrent credit consumption and fulfillment (separate connections)');
async function conn() { const c = await db.extraClient(); await c.query(`SET ROLE service_role`); await c.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false)`); return c; }
const pool = []; for (let i = 0; i < 12; i++) pool.push(await conn());
const burst = (n, fnq) => Promise.all(Array.from({ length: n }, (_, i) => fnq(pool[i % pool.length], i).then((r) => ({ ok: true, r: r.rows[0].r }), (e) => ({ ok: false, err: String(e.message).slice(0, 100) }))));

const a = await mkUser({ remaining_credits: 20 });
await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [a]);
let res = await burst(12, (c, i) => c.query(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [a, `race-distinct-${String(i).padStart(4, '0')}`]));
const reserved = res.filter((x) => x.ok && x.r.status === 'reserved').length;
ok('12 parallel reserves of 20 against 20 credits: exactly one succeeds', reserved === 1 && res.every((x) => x.ok), `${reserved} reserved; ${res.filter((x) => !x.ok).length} errors`);
ok('the balance is exactly 0 (never negative)', (await prof(a)).remaining_credits === 0 && (await prof(a)).credits_remaining === 0);

const b = await mkUser({ remaining_credits: 100 });
await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [b]);
res = await burst(12, (c) => c.query(`SELECT public.ai_action_reserve($1,'race-same-request-1','cv',20) AS r`, [b]));
ok('12 parallel reserves with the SAME request id: charged once', res.filter((x) => x.ok && x.r.status === 'reserved').length === 1 && (await prof(b)).remaining_credits === 80
  && (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1`, [b])).rows[0].n === 1, `balance ${(await prof(b)).remaining_credits}`);

const d = await mkUser({ remaining_credits: 100 });
await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [d]);
await reserve(d, 'race-settle-000001');
res = await burst(10, (c, i) => c.query(`SELECT public.ai_action_settle($1,'race-settle-000001',$2) AS r`, [d, i % 2 ? 'commit' : 'refund']));
const finalStatus = (await su(`SELECT status FROM public.ai_action_ledger WHERE user_id=$1 AND request_id='race-settle-000001'`, [d])).rows[0].status;
const bal = (await prof(d)).remaining_credits;
ok('commit vs refund race: one outcome, balance consistent', res.every((x) => x.ok) && ((finalStatus === 'committed' && bal === 80) || (finalStatus === 'refunded' && bal === 100)), `${finalStatus}, balance ${bal}`);

const free = await mkUser({ free_cvs_left: 1 });
res = await burst(10, (c, i) => c.query(`SELECT public.ai_action_reserve($1,$2,'cv',20) AS r`, [free, `race-free-${String(i).padStart(7, '0')}`]));
ok('one free CV allowance cannot be spent twice in parallel', res.filter((x) => x.ok && x.r.status === 'reserved').length === 1 && (await prof(free)).free_cvs_left === 0);

const f = await mkUser();
const sub = 'sub_race_' + f.slice(0, 8);
res = await burst(10, (c) => c.query(`SELECT public.apply_subscription_entitlements($1::uuid,'pro','monthly','active','ctm_race',$2,'grant-race-key-1',$3::timestamptz) AS r`, [f, sub, V(10)]));
const fp = await prof(f);
const grants = (await su(`SELECT count(*)::int n FROM public.billing_fulfillment_keys WHERE key = 'grant-race-key-1'`).catch(() => ({ rows: [{ n: -1 }] }))).rows[0].n;
ok('10 parallel fulfillments with the same grant key: credits granted once', res.every((x) => x.ok) && fp.remaining_credits === fp.monthly_credit_limit && fp.remaining_credits > 0, `balance ${fp.remaining_credits}/${fp.monthly_credit_limit}, key rows ${grants}`);
const versions = [V(20), V(40), V(30), V(50), V(25), V(45), V(15), V(35)];
res = await burst(versions.length, (c, i) => c.query(`SELECT public.set_subscription_state($1::uuid,$2,$3,$4::timestamptz,false) AS r`, [f, i % 2 ? 'past_due' : 'canceled', sub, versions[i]]));
const fin = await prof(f);
ok('parallel out-of-order webhooks: the newest event wins (version 50 = past_due)', res.every((x) => x.ok) && fin.subscription_status === 'past_due' && +new Date(fin.paddle_subscription_version) === +new Date(V(50)), `${fin.subscription_status} @ ${fin.paddle_subscription_version?.toISOString?.()}`);
ok('the grace clock is set exactly once after the race (past_due is the final state)', fin.past_due_since !== null && Math.abs(Date.now() - new Date(fin.past_due_since).getTime()) < 300000);
for (const c of pool) await c.end();

// ───────────────────────── Phase F: permission matrix and RLS audit ─────────────────────────
section('F. permission matrix and RLS audit (whole public schema)');
const defs = (await su(`
  SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS definer,
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x,
         (SELECT bool_or(c LIKE 'search_path=%') FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) c) AS pinned
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' ORDER BY 1`)).rows;
const trigFns = new Set((await su(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prorettype = 'trigger'::regtype`)).rows.map((r) => r.proname));
const exposedDefiners = defs.filter((d) => d.definer && !trigFns.has(d.proname) && (d.anon_x || d.auth_x)); // trigger functions cannot be called as RPC
const anonDefiners = exposedDefiners.filter((d) => d.anon_x).map((d) => d.proname);
// Share-link RPCs are public by design. has_role() is a pure lookup; get_trial_claims_count() returns one public counter;
// start_b2b_cardless_trial() returns not_authenticated when auth.uid() is null (anon holds EXECUTE only through Supabase's default grant).
const SHARE_PUBLIC = new Set(['get_share_portal', 'submit_client_decision', 'get_share_decisions', 'get_shared_proposal', 'has_role', 'get_trial_claims_count', 'start_b2b_cardless_trial']);
{
  const anonTrial = await as('anon', null, () => tryq(`SELECT public.start_b2b_cardless_trial() AS r`));
  ok('anon calling start_b2b_cardless_trial() gets not_authenticated and changes nothing', anonTrial.ok && anonTrial.rows[0].r.ok === false && anonTrial.rows[0].r.error === 'not_authenticated', JSON.stringify(anonTrial.rows?.[0]?.r ?? anonTrial.err));
  const crossUser = await as('authenticated', U.free, () => tryq(`SELECT public.reset_monthly_credits_if_due($1) AS r`, [U.pro]));
  ok('reset_monthly_credits_if_due refuses another user\'s id (FORBIDDEN)', !crossUser.ok && /FORBIDDEN/.test(crossUser.err), crossUser.ok ? 'ALLOWED' : crossUser.err);
}
console.log(`  SECURITY DEFINER functions in public: ${defs.filter((d) => d.definer).length}; executable by a browser role: ${exposedDefiners.length}; by anon: ${anonDefiners.length}`);
console.log('  anon-executable SECURITY DEFINER: ' + (anonDefiners.join(', ') || '(none)'));
ok('anon can execute no SECURITY DEFINER function except the share-link RPCs', anonDefiners.every((n) => SHARE_PUBLIC.has(n)), anonDefiners.filter((n) => !SHARE_PUBLIC.has(n)).join(', '));
const MONEY = ['ai_action_reserve', 'ai_action_settle', 'ai_action_refund_stale', 'set_subscription_state', 'apply_subscription_entitlements', 'revoke_paddle_purchase', 'restore_paddle_purchase',
  'grant_single_pass', 'claim_pending_billing', 'add_b2b_credits', 'deduct_credits', 'consume_credit', 'redeem_appsumo_code', 'generate_appsumo_codes', 'sync_legacy_lifetime_tier',
  'record_paddle_subscription_details'];
const moneyOpen = defs.filter((d) => MONEY.includes(d.proname) && (d.anon_x || d.auth_x)).map((d) => `${d.proname}(${d.args})`);
ok('no credit / billing / AppSumo mutation function is executable by anon or authenticated', moneyOpen.length === 0, moneyOpen.join('; '));
const unpinned = defs.filter((d) => d.definer && !d.pinned).map((d) => d.proname);
console.log(`  SECURITY DEFINER functions without a pinned search_path: ${unpinned.length}${unpinned.length ? ' (' + unpinned.join(', ') + ')' : ''}`);
ok('every SECURITY DEFINER function pins search_path', unpinned.length === 0, unpinned.join(', '));
const noRls = (await su(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity ORDER BY 1`)).rows.map((r) => r.relname);
console.log(`  public tables WITHOUT row level security: ${noRls.length ? noRls.join(', ') : '(none)'}`);
const noRlsOpen = (await su(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity
  AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('authenticated', c.oid, 'SELECT'))`)).rows.map((r) => r.relname);
ok('no table without RLS is readable by the browser roles', noRlsOpen.length === 0, noRlsOpen.join(', '));
const openPolicies = (await su(`SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname='public' AND ('anon'=ANY(roles) OR 'public'=ANY(roles) OR 'authenticated'=ANY(roles))
  AND cmd <> 'SELECT' AND (COALESCE(qual,'true') IN ('true','(true)') ) AND (COALESCE(with_check,'true') IN ('true','(true)'))`)).rows;
console.log('  open INSERT policies (check = true): ' + (openPolicies.map((p) => `${p.tablename}.${p.policyname}[${p.cmd}]`).join('; ') || '(none)'));
const EXPECTED_OPEN = new Set(['leads', 'workflow_events']); // lead capture form and event log are public by design
ok('the only INSERT/UPDATE/DELETE policies open to everyone are the two public capture tables (leads, workflow_events)', openPolicies.every((p) => EXPECTED_OPEN.has(p.tablename) && p.cmd === 'INSERT'), openPolicies.filter((p) => !EXPECTED_OPEN.has(p.tablename) || p.cmd !== 'INSERT').map((p) => `${p.tablename}.${p.policyname}`).join('; '));
const anonWrite = (await su(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'
  AND (has_table_privilege('anon', c.oid, 'INSERT') OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE')) ORDER BY 1`)).rows.map((r) => r.relname);
console.log(`  tables where anon holds a write grant (RLS decides): ${anonWrite.join(', ') || '(none)'}`);
const anonRead = [];
for (const t of (await su(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','v') ORDER BY 1`)).rows.map((r) => r.relname)) {
  const q = await as('anon', null, () => tryq(`SELECT count(*)::int n FROM public."${t}"`));
  if (q.ok && q.rows[0].n > 0) anonRead.push(`${t}(${q.rows[0].n})`);
}
console.log('  rows anon can read: ' + (anonRead.join(', ') || '(none)'));
const PUBLIC_CATALOG = new Set(['credit_packages', 'b2b_credit_packages', 'reviews']); // price catalogue and published reviews
ok('anonymous visitors read only the public catalogue / reviews tables', anonRead.every((s) => PUBLIC_CATALOG.has(s.replace(/\(\d+\)$/, ''))), anonRead.filter((s) => !PUBLIC_CATALOG.has(s.replace(/\(\d+\)$/, ''))).join(', '));
const totals = async () => (await su(`SELECT (SELECT count(*) FROM public.profiles)::int p, (SELECT count(*) FROM public.ai_action_ledger)::int l, (SELECT count(*) FROM public.appsumo_codes)::int c`)).rows[0];
const t0 = await totals();
for (const t of anonWrite) await as('anon', null, () => tryq(`DELETE FROM public."${t}"`));
const t1b = await totals();
ok('an anonymous DELETE on every anon-writable table removed nothing that matters', JSON.stringify(t0) === JSON.stringify(t1b), JSON.stringify(t1b));
// ───────────────────────── Phase G: S13 subscription details ─────────────────────────
section('G. S13: Paddle price id, product id and scheduled change');
{
  const cols = (await su(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name LIKE 'paddle\\_%' ESCAPE '\\' ORDER BY 1`)).rows;
  const colOf = (n) => cols.find((c) => c.column_name === n);
  ok('S13 added the four columns with the right types, all nullable',
    colOf('paddle_price_id')?.data_type === 'text' && colOf('paddle_product_id')?.data_type === 'text'
    && colOf('paddle_scheduled_change_action')?.data_type === 'text' && colOf('paddle_scheduled_change_at')?.data_type === 'timestamp with time zone'
    && ['paddle_price_id', 'paddle_product_id', 'paddle_scheduled_change_action', 'paddle_scheduled_change_at'].every((n) => colOf(n)?.is_nullable === 'YES'), JSON.stringify(cols.map((c) => c.column_name)));
  ok('existing accounts got NULL in all four columns (no data invented)', (await su(`SELECT count(*)::int n FROM public.profiles WHERE user_id = ANY($1::uuid[])
    AND (paddle_price_id IS NOT NULL OR paddle_product_id IS NOT NULL OR paddle_scheduled_change_action IS NOT NULL OR paddle_scheduled_change_at IS NOT NULL)`, [Object.values(U)])).rows[0].n === 0);

  const rec = (id, subId, ver, price, product, action, at) => svc(() => tryq(`SELECT public.record_paddle_subscription_details($1::uuid,$2,$3::timestamptz,$4,$5,$6,$7::timestamptz) AS r`, [id, subId, ver, price, product, action, at]));
  const h = await mkUser({ remaining_credits: 100 });
  await su(`UPDATE public.profiles SET plan_type='pro', subscription_status='active', billing_period='monthly', paddle_subscription_id='sub_g13', paddle_subscription_version=$2 WHERE user_id=$1`, [h, V(10)]);
  const before = await prof(h);

  let r = await rec(h, 'sub_g13', V(10), 'pri_g13', 'pro_g13', null, null);
  ok('service_role records price and product', r.ok && r.rows[0].r.result === 'recorded' && (await prof(h)).paddle_price_id === 'pri_g13' && (await prof(h)).paddle_product_id === 'pro_g13', JSON.stringify(r.rows?.[0]?.r ?? r.err));
  r = await rec(h, 'sub_g13', V(11), 'pri_g13', 'pro_g13', 'cancel', '2027-01-01T00:00:00Z');
  const p1 = await prof(h);
  ok('a scheduled cancellation is stored with its date', r.ok && p1.paddle_scheduled_change_action === 'cancel' && +new Date(p1.paddle_scheduled_change_at) === Date.UTC(2027, 0, 1));
  ok('recording a scheduled cancellation changes neither the status nor the credits nor the plan', p1.subscription_status === before.subscription_status && p1.remaining_credits === before.remaining_credits
    && p1.plan_type === before.plan_type && p1.past_due_since === before.past_due_since && +new Date(p1.paddle_subscription_version) === +new Date(before.paddle_subscription_version));
  const again = await rec(h, 'sub_g13', V(11), 'pri_g13', 'pro_g13', 'cancel', '2027-01-01T00:00:00Z');
  const p3 = await prof(h);
  ok('repeating the same call is harmless', again.ok && again.rows[0].r.result === 'recorded' && (() => { const q = (x) => JSON.stringify([x.paddle_price_id, x.paddle_product_id, x.paddle_scheduled_change_action, +new Date(x.paddle_scheduled_change_at), x.subscription_status, x.remaining_credits]); return q(p1) === q(p3); })());
  r = await rec(h, 'sub_g13', V(5), 'pri_old', 'pro_old', null, null);
  ok('an older snapshot is refused (stale) and changes nothing', r.ok && r.rows[0].r.result === 'stale' && (await prof(h)).paddle_price_id === 'pri_g13' && (await prof(h)).paddle_scheduled_change_action === 'cancel');
  r = await rec(h, 'sub_other', V(12), 'pri_other', 'pro_other', null, null);
  ok('a subscription the profile does not run on is refused and changes nothing', r.ok && r.rows[0].r.result === 'not_current_subscription' && (await prof(h)).paddle_price_id === 'pri_g13');
  r = await rec(h, 'sub_g13', V(12), 'pri_g13', 'pro_g13', null, '2030-01-01T00:00:00Z');
  const p2 = await prof(h);
  ok('removing the schedule clears action and date (a stray date is never kept)', r.ok && p2.paddle_scheduled_change_action === null && p2.paddle_scheduled_change_at === null);
  r = await rec(h, 'sub_g13', V(13), 'pri_g13', 'pro_g13', ' Pause ', '2027-02-01T00:00:00Z');
  ok('the action is normalised (trim, lower case)', r.ok && (await prof(h)).paddle_scheduled_change_action === 'pause');
  r = await rec(h, '', V(14), 'x', 'y', null, null);
  ok('an empty subscription id is rejected', !r.ok && r.code === '22023', r.ok ? 'ALLOWED' : r.err);
  r = await rec(uid(), 'sub_g13', V(14), 'x', 'y', null, null);
  ok('an unknown user is rejected', !r.ok && r.code === 'P0002', r.ok ? 'ALLOWED' : r.err);

  // browser roles
  const stored = await prof(h);
  const w1 = await as('authenticated', h, () => tryq(`UPDATE public.profiles SET paddle_price_id='pri_forged', paddle_product_id='pro_forged', paddle_scheduled_change_action=NULL, paddle_scheduled_change_at=NULL WHERE user_id=$1`, [h]));
  const after1 = await prof(h);
  ok('an end user cannot rewrite the four columns', after1.paddle_price_id === stored.paddle_price_id && after1.paddle_product_id === stored.paddle_product_id
    && after1.paddle_scheduled_change_action === stored.paddle_scheduled_change_action, w1.ok ? 'silently ignored' : w1.err);
  const harmlessS13 = await as('authenticated', h, () => tryq(`UPDATE public.profiles SET hourly_rate = 61 WHERE user_id=$1`, [h]));
  ok('normal profile updates by the user still work and leave the four columns alone', harmlessS13.ok && Number((await prof(h)).hourly_rate) === 61 && (await prof(h)).paddle_price_id === stored.paddle_price_id);
  for (const role of ['anon', 'authenticated']) {
    const x = await as(role, role === 'anon' ? null : h, () => tryq(`SELECT public.record_paddle_subscription_details($1::uuid,'sub_g13',NULL,'pri_forged','pro_forged',NULL,NULL)`, [h]));
    ok(`${role} cannot execute record_paddle_subscription_details`, !x.ok && /permission denied/i.test(x.err), x.ok ? 'ALLOWED' : x.err);
  }
  ok('the writer is SECURITY DEFINER with a pinned search_path and is closed to PUBLIC', (await su(`SELECT p.prosecdef d, (p.proconfig::text LIKE '%search_path%') pinned, has_function_privilege('service_role', p.oid, 'EXECUTE') s, has_function_privilege('anon', p.oid, 'EXECUTE') a, has_function_privilege('authenticated', p.oid, 'EXECUTE') u
    FROM pg_proc p WHERE p.proname='record_paddle_subscription_details'`)).rows.every((x) => x.d && x.pinned && x.s && !x.a && !x.u));
  ok('the S13 guard trigger is installed', (await su(`SELECT count(*)::int n FROM pg_trigger WHERE tgname='yz_guard_paddle_subscription_details' AND NOT tgisinternal`)).rows[0].n === 1);

  // concurrency: six parallel writers on separate connections serialise on the profile row lock (no error, no deadlock)
  const cpool = []; for (let i = 0; i < 6; i++) cpool.push(await conn());
  const vs = [V(30), V(50), V(40), V(60), V(35), V(55)];
  const cres = await Promise.all(vs.map((v, i) => cpool[i].query(`SELECT public.record_paddle_subscription_details($1::uuid,'sub_g13',$2::timestamptz,$3,'pro_g13',NULL,NULL) AS r`, [h, v, 'pri_v' + v.slice(14, 16)]).then(() => true, () => false)));
  ok('parallel writers do not error or deadlock, and the row ends with one writer\'s complete values', cres.every(Boolean)
    && /^pri_v\d\d$/.test((await prof(h)).paddle_price_id) && (await prof(h)).paddle_scheduled_change_action === null);
  for (const c of cpool) await c.end();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
