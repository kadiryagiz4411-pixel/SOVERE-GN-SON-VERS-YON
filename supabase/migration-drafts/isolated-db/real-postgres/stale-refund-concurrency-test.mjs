// Real PostgreSQL concurrency proof for public.ai_action_refund_stale(older_than_minutes) (finding A2). Localhost only.
// Run:  SOV_REPO=<repo> node run.mjs stale-refund-concurrency-test.mjs   (server: embedded-postgres on 127.0.0.1:54329)
// Question answered: when many sweeps, genuine settlements and new spends run at the same time, is every abandoned
// reservation refunded exactly once, is a settled or fresh reservation never touched, and does the balance stay equal
// to the history? Synthetic users only (@test.invalid). No remote database is involved.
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

async function conn(role = 'service_role', claims = '{"role":"service_role"}') {
  const c = await db.extraClient();
  await c.query(`SET ROLE ${role}`);
  await c.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  return c;
}
const pool = []; for (let i = 0; i < 12; i++) pool.push(await conn());
const burst = (n, fnq) => Promise.all(Array.from({ length: n }, (_, i) => fnq(pool[i % pool.length], i).then((r) => ({ ok: true, r: r.rows[0].r }), (e) => ({ ok: false, err: String(e.message).slice(0, 120) }))));

async function mkUser(credits, extra = {}) {
  const id = crypto.randomUUID();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']);
  await su(`UPDATE public.profiles SET remaining_credits=$2, credits_remaining=$2, credits_balance=$2, single_pass_credits=$3, free_proposals_left=$5, free_cvs_left=$4,
              plan_type='pro', subscription_status='active', billing_period='monthly' WHERE user_id=$1`, [id, credits, extra.pass ?? 0, extra.freeCv ?? 0, extra.freeProposal ?? 0]);
  return id;
}
const bal = async (id) => (await su(`SELECT remaining_credits r, credits_remaining c, credits_balance b, single_pass_credits p, free_proposals_left fp, free_cvs_left fc FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const ledgerSum = async (id) => Number((await su(`SELECT COALESCE(sum(amount),0) s FROM public.credit_transactions WHERE user_id=$1 AND COALESCE(unit,'credits')='credits'`, [id])).rows[0].s);
const rows = async (id, type) => (await su(`SELECT count(*)::int n FROM public.credit_transactions WHERE user_id=$1 AND transaction_type=$2`, [id, type])).rows[0].n;
const status = async (id, req) => (await su(`SELECT status FROM public.ai_action_ledger WHERE user_id=$1 AND request_id=$2`, [id, req])).rows[0]?.status;
const reserve = (c, id, req, kind = 'cv', amount = 20) => c.query(`SELECT public.ai_action_reserve($1,$2,$3,$4) AS r`, [id, req, kind, amount]);
const age = (id, req, minutes) => su(`UPDATE public.ai_action_ledger SET created_at = now() - make_interval(mins => $3) WHERE user_id=$1 AND request_id=$2`, [id, req, minutes]);
const sweep = (c, minutes = 30) => c.query(`SELECT public.ai_action_refund_stale($1) AS r`, [minutes]);
// The sweep is global, so every assertion below is made per synthetic user, never on the returned count alone.
const orphanRow = (reqId, hoursAgo) => su(`INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount, status, created_at) VALUES ($1,$2,'cv','monthly',20,'reserved', now() - make_interval(hours => $3))`, [crypto.randomUUID(), reqId, hoursAgo]);

section('0. the ORIGINAL function (production bundle) has three defects for a scheduled job');
const z = await mkUser(100);
await reserve(pool[0], z, 'sr-base-count-001'); await age(z, 'sr-base-count-001', 45);
await orphanRow('sr-base-orphan-01', 6);
const baseCount = await sweep(pool[0]);
ok('defect 1: it reports 2 although only 1 reservation was refunded (orphans count as attempted)', baseCount.rows[0].r === 2 && (await bal(z)).r === 100, `returned ${baseCount.rows[0].r}`);
await su(`CREATE OR REPLACE FUNCTION public.t_poison() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id::text = current_setting('test.poison', true) THEN RAISE EXCEPTION 'poisoned row'; END IF; RETURN NEW; END $$`);
await su(`CREATE TRIGGER t_poison BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.t_poison()`);
const poison = await mkUser(100); const healthy = await mkUser(100);
await reserve(pool[0], poison, 'sr-base-poison-01'); await age(poison, 'sr-base-poison-01', 120);
await reserve(pool[0], healthy, 'sr-base-healthy-1'); await age(healthy, 'sr-base-healthy-1', 20 + 40);
for (const cl of pool) await cl.query(`SET test.poison = '${poison}'`);
const baseBlocked = await sweep(pool[0]).then(() => 'ok', (er) => String(er.message));
ok('defect 3: one failing row aborts the whole sweep (the healthy account is not refunded either)', /poisoned row/.test(baseBlocked) && (await status(healthy, 'sr-base-healthy-1')) === 'reserved', baseBlocked);
for (const cl of pool) await cl.query(`SET test.poison = ''`); // switch the failing row off while defect 2 is shown

await su(`INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount, status, created_at)
          SELECT gen_random_uuid(), 'sr-base-orphan-' || g, 'cv', 'monthly', 20, 'reserved', now() - interval '10 hours' FROM generate_series(2, 510) g`);
const starved = await mkUser(100);
await reserve(pool[0], starved, 'sr-base-starved-01'); await age(starved, 'sr-base-starved-01', 60);
await sweep(pool[0]);
ok('defect 2: 509 orphan reservations (older than the real one) use up the 500-row batch, so the real stale reservation is NOT refunded', (await status(starved, 'sr-base-starved-01')) === 'reserved' && (await bal(starved)).r === 80, JSON.stringify(await bal(starved)));
for (const cl of pool) await cl.query(`SET test.poison = '${poison}'`);

section('0b. apply the hardened function from the proposal and re-prove the same cases');
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222025000_harden_ai_action_refund_stale.sql'), 'utf8'));
const priv = (await su(`SELECT has_function_privilege('anon','public.ai_action_refund_stale(integer)','EXECUTE') an, has_function_privilege('authenticated','public.ai_action_refund_stale(integer)','EXECUTE') au, has_function_privilege('service_role','public.ai_action_refund_stale(integer)','EXECUTE') sr`)).rows[0];
ok('privileges are unchanged: service_role only', !priv.an && !priv.au && priv.sr, JSON.stringify(priv));
const hardened = await sweep(pool[1]);
ok('fix 3: the failing row is skipped and every other reservation is still refunded', (await status(healthy, 'sr-base-healthy-1')) === 'refunded' && (await bal(healthy)).r === 100 && (await status(poison, 'sr-base-poison-01')) === 'reserved' && (await bal(poison)).r === 80);
ok('fix 2: the real stale reservation that was starved by orphans is refunded in the same run', (await status(starved, 'sr-base-starved-01')) === 'refunded' && (await bal(starved)).r === 100);
ok('fix 1: the result is exactly the number of reservations refunded in this run (the starved and the healthy account: 2)', hardened.rows[0].r === 2, `returned ${hardened.rows[0].r}`);
const orphansLeft = (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE request_id LIKE 'sr-base-orphan-%' AND status='reserved'`)).rows[0].n;
ok('orphan reservations are left alone (not refunded, nothing credited anywhere)', orphansLeft === 510, `${orphansLeft}`);
const again = await sweep(pool[2]);
ok('a second run returns 0 (the poisoned row is still skipped, nothing is double-refunded)', again.rows[0].r === 0 && (await bal(healthy)).r === 100);
await su(`DROP TRIGGER t_poison ON public.profiles`);
const healed = await sweep(pool[3]);
ok('once the cause is gone the previously skipped row is refunded on the next run, count 1', healed.rows[0].r === 1 && (await status(poison, 'sr-base-poison-01')) === 'refunded' && (await bal(poison)).r === 100, `returned ${healed.rows[0].r}`);

section('0c. contract: the real return values of ai_action_settle, and the hardened count follows them');
const rtype = (await su(`SELECT pg_get_function_result('public.ai_action_settle(uuid,text,text)'::regprocedure) s, pg_get_function_result('public.ai_action_refund_stale(integer)'::regprocedure) r`)).rows[0];
ok('ai_action_settle returns jsonb and ai_action_refund_stale returns integer', rtype.s === 'jsonb' && rtype.r === 'integer', JSON.stringify(rtype));
const settle = async (u, req, outcome) => (await pool[0].query(`SELECT public.ai_action_settle($1,$2,$3) AS r`, [u, req, outcome])).rows[0].r;
const k1 = await mkUser(100);
await reserve(pool[0], k1, 'sr-contract-0001'); await reserve(pool[0], k1, 'sr-contract-0002');
// jsonb does not keep key order, so compare keys and values, not the serialized text.
const same = (x, y) => x && y && typeof x === 'object' && typeof y === 'object'
  && Object.keys(x).length === Object.keys(y).length
  && Object.keys(y).every((k) => Object.prototype.hasOwnProperty.call(x, k) && x[k] === y[k]);
const c1r = await settle(k1, 'sr-contract-0001', 'refund');
ok('refund of a reserved row -> {status: refunded} with NO noop key (the only shape the sweep counts)', same(c1r, { status: 'refunded' }), JSON.stringify(c1r));
const c1n = await settle(k1, 'sr-contract-0001', 'refund');
ok('refund of an already refunded row -> {status: refunded, noop: true} (not counted)', same(c1n, { status: 'refunded', noop: true }), JSON.stringify(c1n));
const c2c = await settle(k1, 'sr-contract-0002', 'commit');
ok('commit of a reserved row -> {status: committed}', same(c2c, { status: 'committed' }), JSON.stringify(c2c));
const c2n = await settle(k1, 'sr-contract-0002', 'refund');
ok('refund of a committed row -> {status: committed, noop: true} (not counted, nothing refunded)', same(c2n, { status: 'committed', noop: true }), JSON.stringify(c2n));
ok('unknown request -> {status: not_found}', same(await settle(k1, 'sr-contract-nope', 'refund'), { status: 'not_found' }));
ok('unknown user -> {status: no_profile}', same(await settle(crypto.randomUUID(), 'sr-contract-0001', 'refund'), { status: 'no_profile' }));
await reserve(pool[0], k1, 'sr-contract-0003'); await age(k1, 'sr-contract-0003', 60);
await age(k1, 'sr-contract-0002', 60);
const contractSweep = await sweep(pool[5]);
ok('the sweep returns exactly 1: the one reservation it really refunded (the committed and refunded rows are not selected or counted)',
  contractSweep.rows[0].r === 1 && (await status(k1, 'sr-contract-0003')) === 'refunded' && (await status(k1, 'sr-contract-0002')) === 'committed', `returned ${contractSweep.rows[0].r}`);

section('0d. each defect is caught on its own: remove ONE fix at a time from the proposal and the matching defect comes back');
const hardenedSql = fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222025000_harden_ai_action_refund_stale.sql'), 'utf8');
const noOrphanFilter = hardenedSql.replace(/\s*AND EXISTS \(SELECT 1 FROM public\.profiles p WHERE p\.user_id = l\.user_id\)/, '');
const noIsolation = hardenedSql.replace(/EXCEPTION WHEN OTHERS THEN\s*RAISE WARNING[^;]*;\s*/, '');
ok('the two mutated copies each lack exactly one fix', noOrphanFilter !== hardenedSql && /EXCEPTION WHEN OTHERS/.test(noOrphanFilter) && !/p\.user_id = l\.user_id/.test(noOrphanFilter)
  && noIsolation !== hardenedSql && !/EXCEPTION WHEN OTHERS/.test(noIsolation) && /p\.user_id = l\.user_id/.test(noIsolation));
const setPoison = async (v) => { for (const cl of pool) await cl.query(`SET test.poison = '${v}'`); };
await su(`CREATE TRIGGER t_poison BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.t_poison()`);
// The poison switch: trigger t_poison raises only when NEW.user_id equals the session setting test.poison. '' matches nobody.
const probe = await mkUser(100);
// A throw-away superuser connection with its own session setting, so the probe does not depend on table grants of the API roles.
const touch = async (u, poisonValue) => {
  const c = await db.extraClient();
  try {
    await c.query(`SET test.poison = '${poisonValue}'`);
    return await c.query(`UPDATE public.profiles SET updated_at = now() WHERE user_id = $1`, [u]).then(() => 'ok', (er) => String(er.message));
  } finally { await c.end(); }
};
const fired = await touch(probe, probe);
ok('the poison trigger fires for the chosen user (the switch is real)', /poisoned row/.test(fired), fired);
ok('and it does not fire for any other user', (await touch(await mkUser(100), probe)) === 'ok');
ok('with the switch set to the empty string nobody is affected, including the former target', (await touch(probe, '')) === 'ok');
// A: orphan filter removed, isolation kept, poison off -> only defect 2 may appear
await db.exec(noOrphanFilter);
const s2 = await mkUser(100);
await reserve(pool[0], s2, 'sr-mut-starved-01'); await age(s2, 'sr-mut-starved-01', 60);
const aRes = await sweep(pool[4]).then(() => 'ok', (er) => String(er.message));
ok('A (no orphan filter): the sweep does not fail (isolation works) but the real reservation is starved by the orphans again = defect 2 detected on its own',
  aRes === 'ok' && (await status(s2, 'sr-mut-starved-01')) === 'reserved', aRes);

// B: isolation removed, orphan filter kept, poison on -> only defect 3 may appear
await db.exec(noIsolation);
const p2 = await mkUser(100); const h2 = await mkUser(100);
await reserve(pool[0], p2, 'sr-mut-poison-001'); await age(p2, 'sr-mut-poison-001', 120);
await reserve(pool[0], h2, 'sr-mut-healthy-01'); await age(h2, 'sr-mut-healthy-01', 70);
await setPoison(p2);
const bRes = await sweep(pool[4]).then(() => 'ok', (er) => String(er.message));
ok('B (no isolation): the orphans are ignored (no starvation) but the poisoned row aborts the sweep and the healthy account is not refunded = defect 3 detected on its own',
  /poisoned row/.test(bRes) && (await status(h2, 'sr-mut-healthy-01')) === 'reserved', bRes);

// Full proposal again: both fixes together clear both
await db.exec(hardenedSql);
const full = await sweep(pool[4]);
ok('with both fixes the starved and the healthy reservations are refunded (count 2) and only the poisoned one is skipped',
  full.rows[0].r === 2 && (await status(s2, 'sr-mut-starved-01')) === 'refunded' && (await status(h2, 'sr-mut-healthy-01')) === 'refunded' && (await status(p2, 'sr-mut-poison-001')) === 'reserved', `returned ${full.rows[0].r}`);
await su(`DROP TRIGGER t_poison ON public.profiles`);
await setPoison('');
const fullHeal = await sweep(pool[4]);
ok('and after the cause is removed the skipped one is refunded (count 1)', fullHeal.rows[0].r === 1 && (await status(p2, 'sr-mut-poison-001')) === 'refunded', `returned ${fullHeal.rows[0].r}`);

section('1. a stale monthly reservation is refunded once and the history matches');
const a = await mkUser(100);
await reserve(pool[0], a, 'sr-monthly-000001');
ok('reserved: balance 80', (await bal(a)).r === 80);
await age(a, 'sr-monthly-000001', 45);
let res = await sweep(pool[1]);
ok('the sweep ran and returned a count', Number(res.rows[0].r) >= 1, `count ${res.rows[0].r}`);
ok('balance restored to 100, all aliases equal', (await bal(a)).r === 100 && (await bal(a)).c === 100 && (await bal(a)).b === 100, JSON.stringify(await bal(a)));
ok('ledger row is refunded and one refund row exists', (await status(a, 'sr-monthly-000001')) === 'refunded' && (await rows(a, 'ai_refund')) === 1);
ok('history sum equals the balance', (await ledgerSum(a)) === 100, `sum=${await ledgerSum(a)}`);

section('2. a fresh reservation is never refunded (threshold respected)');
const b = await mkUser(100);
await reserve(pool[0], b, 'sr-fresh-0000001');
await reserve(pool[0], b, 'sr-ten-min-000001');
await age(b, 'sr-ten-min-000001', 10);
await sweep(pool[2], 30);
ok('both stay reserved and the balance stays 60', (await status(b, 'sr-fresh-0000001')) === 'reserved' && (await status(b, 'sr-ten-min-000001')) === 'reserved' && (await bal(b)).r === 60, JSON.stringify(await bal(b)));
await sweep(pool[2], 5);
ok('with a 5-minute threshold the 10-minute-old one is refunded, the fresh one still is not', (await status(b, 'sr-ten-min-000001')) === 'refunded' && (await status(b, 'sr-fresh-0000001')) === 'reserved' && (await bal(b)).r === 80);

section('3. free allowance and Single Pass reservations are refunded to the right counter');
const c = await mkUser(0, { freeProposal: 1, freeCv: 1, pass: 1 });
await reserve(pool[0], c, 'sr-free-prop-0001', 'proposal');
await reserve(pool[0], c, 'sr-free-cv-000001', 'cv');
await reserve(pool[0], c, 'sr-pass-0000001', 'generic');
ok('all three allowances are spent', JSON.stringify(await bal(c)).includes('"p":0') && (await bal(c)).fp === 0 && (await bal(c)).fc === 0, JSON.stringify(await bal(c)));
for (const r of ['sr-free-prop-0001', 'sr-free-cv-000001', 'sr-pass-0000001']) await age(c, r, 60);
await sweep(pool[3]);
const sc = await bal(c);
ok('free proposal, free CV and the pass each come back exactly once', sc.fp === 1 && sc.fc === 1 && sc.p === 1 && sc.r === 0, JSON.stringify(sc));

section('4. twelve parallel sweeps refund every stale reservation exactly once');
const d = await mkUser(400);
for (let i = 0; i < 10; i++) { await reserve(pool[i % 12], d, `sr-par-${String(i).padStart(8, '0')}`); await age(d, `sr-par-${String(i).padStart(8, '0')}`, 90); }
ok('10 stale reservations hold 200 credits', (await bal(d)).r === 200);
res = await burst(12, (cl) => sweep(cl));
const sd = await bal(d);
ok('no sweep failed or deadlocked', res.every((x) => x.ok), JSON.stringify(res.filter((x) => !x.ok)));
ok('the counts returned by the 12 sweeps add up to exactly 10: every refund is counted by exactly one sweep, no-ops are not counted', res.reduce((s, x) => s + Number(x.r), 0) === 10, JSON.stringify(res.map((x) => x.r)));
ok('the balance is exactly 400 (not 600, not 200)', sd.r === 400 && sd.c === 400 && sd.b === 400, JSON.stringify(sd));
ok('exactly ten refund rows, no double refund, history equals balance', (await rows(d, 'ai_refund')) === 10 && (await ledgerSum(d)) === 400, `sum=${await ledgerSum(d)}`);

section('5. sweep versus a late genuine settlement of the same reservation');
const e = await mkUser(100);
const settleKinds = ['commit', 'refund'];
for (let round = 0; round < 6; round++) {
  const req = `sr-race-${String(round).padStart(9, '0')}`;
  await reserve(pool[0], e, req);
  await age(e, req, 60);
  const outcome = settleKinds[round % 2];
  res = await burst(10, (cl, i) => (i < 5 ? sweep(cl) : cl.query(`SELECT public.ai_action_settle($1,$2,$3) AS r`, [e, req, outcome])));
  ok(`round ${round + 1} (${outcome}): nothing failed`, res.every((x) => x.ok), JSON.stringify(res.filter((x) => !x.ok)));
}
const se = await bal(e);
const committed = (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND status='committed'`, [e])).rows[0].n;
const refunded = (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND status='refunded'`, [e])).rows[0].n;
ok('every reservation ended in exactly one final state', committed + refunded === 6 && (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND status='reserved'`, [e])).rows[0].n === 0, `${committed} committed, ${refunded} refunded`);
ok('balance equals 100 minus 20 per committed reservation (never a double refund)', se.r === 100 - 20 * committed, `balance ${se.r}, committed ${committed}`);
ok('refund rows match refunded reservations and the history equals the balance', (await rows(e, 'ai_refund')) === refunded && (await ledgerSum(e)) === se.r, `sum=${await ledgerSum(e)}`);

section('6. sweep while the same account keeps spending');
const f = await mkUser(1000);
for (let i = 0; i < 5; i++) { await reserve(pool[0], f, `sr-old-${String(i).padStart(9, '0')}`); await age(f, `sr-old-${String(i).padStart(9, '0')}`, 120); }
res = await burst(14, (cl, i) => (i % 2 === 0 ? sweep(cl) : reserve(cl, f, `sr-new-${String(i).padStart(9, '0')}`)));
const sf = await bal(f);
const newOk = (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND request_id LIKE 'sr-new-%' AND status='reserved'`, [f])).rows[0].n;
ok('no call failed', res.every((x) => x.ok), JSON.stringify(res.filter((x) => !x.ok)));
ok('old reservations were refunded and the new ones were not touched', (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND request_id LIKE 'sr-old-%' AND status='refunded'`, [f])).rows[0].n === 5 && newOk === 7, `${newOk} new reserved`);
ok('balance = 1000 - 20 x new reservations, never negative, history equals balance', sf.r === 1000 - 20 * newOk && sf.r >= 0 && (await ledgerSum(f)) === sf.r, `balance ${sf.r}`);

section('7. settled rows are never touched; a second sweep changes nothing');
const g = await mkUser(100);
await reserve(pool[0], g, 'sr-commit-00001'); await reserve(pool[0], g, 'sr-refund-00001'); await reserve(pool[0], g, 'sr-abandon-0001');
await pool[0].query(`SELECT public.ai_action_settle($1,'sr-commit-00001','commit')`, [g]);
await pool[0].query(`SELECT public.ai_action_settle($1,'sr-refund-00001','refund')`, [g]);
for (const r of ['sr-commit-00001', 'sr-refund-00001', 'sr-abandon-0001']) await age(g, r, 120);
await sweep(pool[4]);
const afterFirst = await bal(g);
ok('committed stays committed, abandoned is refunded, balance = 100 - 20 (committed)', (await status(g, 'sr-commit-00001')) === 'committed' && (await status(g, 'sr-abandon-0001')) === 'refunded' && afterFirst.r === 80, JSON.stringify(afterFirst));
await sweep(pool[5]);
ok('a second sweep changes neither balance nor rows (idempotent)', (await bal(g)).r === 80 && (await rows(g, 'ai_refund')) === 2 && (await ledgerSum(g)) === 80);

section('8. argument and privilege checks');
const bad = await burst(3, (cl, i) => sweep(cl, [4, 0, null][i]));
ok('a threshold below 5 minutes (or NULL) is rejected as INVALID_AGE', bad.every((x) => !x.ok && /INVALID_AGE/.test(x.err)), JSON.stringify(bad));
const anon = await conn('anon', '{"role":"anon"}');
const authed = await conn('authenticated', '{"role":"authenticated","sub":"' + a + '"}');
const denyAnon = await sweep(anon).then(() => 'allowed', (er) => String(er.message));
const denyAuth = await sweep(authed).then(() => 'allowed', (er) => String(er.message));
ok('anon cannot execute the function', /permission denied/i.test(denyAnon), denyAnon.slice(0, 80));
ok('authenticated cannot execute the function', /permission denied/i.test(denyAuth), denyAuth.slice(0, 80));
const asUser = await conn('service_role', '{"role":"authenticated","sub":"' + a + '"}');
const denyClaim = await sweep(asUser).then(() => 'allowed', (er) => String(er.message));
ok('even through service_role, an end-user JWT claim is refused (FORBIDDEN)', /FORBIDDEN/.test(denyClaim), denyClaim.slice(0, 80));
const postgres = await db.extraClient();
const cronStyle = await postgres.query(`SELECT public.ai_action_refund_stale(30) AS r`).then(() => 'ok', (er) => String(er.message));
ok('the scheduler role (superuser, no request claims, as pg_cron runs it) can execute it', cronStyle === 'ok', cronStyle);
await postgres.end();
for (const cl of [anon, authed, asUser]) await cl.end();

section('9. batch limit of 500 per run');
const h = await mkUser(20000);
const big = [];
for (let i = 0; i < 520; i++) big.push(`sr-big-${String(i).padStart(9, '0')}`);
for (let i = 0; i < big.length; i += 12) await Promise.all(big.slice(i, i + 12).map((r, j) => reserve(pool[j % 12], h, r)));
await su(`UPDATE public.ai_action_ledger SET created_at = now() - interval '3 hours' WHERE user_id=$1`, [h]);
ok('520 stale reservations hold 10400 credits', (await bal(h)).r === 20000 - 520 * 20, JSON.stringify(await bal(h)));
const only = async () => (await su(`SELECT count(*)::int n FROM public.ai_action_ledger WHERE user_id=$1 AND status='reserved'`, [h])).rows[0].n;
await sweep(pool[0]);
const left1 = await only();
ok('one run refunds at most 500 of the 520 stale reservations (the batch limit), so 20 are left', left1 === 20, `left after run 1: ${left1}`);
for (let i = 0; i < 4 && (await only()) > 0; i++) await sweep(pool[0]);
ok('repeated runs finish the job; every reservation is refunded', (await only()) === 0 && (await bal(h)).r === 20000 && (await ledgerSum(h)) === 20000, JSON.stringify(await bal(h)));

section('10. a reservation whose profile no longer exists does not break the sweep');
const ghost = crypto.randomUUID();
let ghostInserted = true;
try { await su(`INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount, status, created_at) VALUES ($1,'sr-ghost-000001','cv','monthly',20,'reserved', now() - interval '5 hours')`, [ghost]); }
catch (er) { ghostInserted = false; console.log('INFO ghost row not insertable: ' + String(er.message).slice(0, 100)); }
const live = await mkUser(100);
await reserve(pool[0], live, 'sr-after-ghost-01'); await age(live, 'sr-after-ghost-01', 90);
const sg = await sweep(pool[6]).then((r) => ({ ok: true, r }), (er) => ({ ok: false, err: String(er.message) }));
ok('the sweep does not fail', sg.ok, sg.err ?? '');
ok('the real account is still refunded', (await bal(live)).r === 100);
if (ghostInserted) ok('the orphan row stays reserved (nothing to refund to) and is not counted as a refund', (await status(ghost, 'sr-ghost-000001')) === 'reserved' && (await rows(ghost, 'ai_refund')) === 0);

section('11. a sweep waits for a profile lock held by an in-flight request instead of deadlocking');
const k = await mkUser(100);
await reserve(pool[0], k, 'sr-lock-0000001'); await age(k, 'sr-lock-0000001', 90);
const holder = await db.extraClient();
await holder.query('BEGIN');
await holder.query(`SELECT * FROM public.profiles WHERE user_id=$1 FOR UPDATE`, [k]);
const t0 = Date.now();
const waiting = sweep(pool[7]).then((r) => ({ ok: true, r }), (er) => ({ ok: false, err: String(er.message) }));
await new Promise((r) => setTimeout(r, 1200));
await holder.query('COMMIT'); await holder.end();
const wr = await waiting;
ok('the sweep completed after the lock was released (waited, no deadlock)', wr.ok && Date.now() - t0 >= 1000, wr.err ?? `${Date.now() - t0} ms`);
ok('and the reservation was refunded once', (await status(k, 'sr-lock-0000001')) === 'refunded' && (await bal(k)).r === 100);

section('12. reconciliation after everything');
const users = [a, b, c, d, e, f, g, h, live, k];
const incons = (await su(`SELECT user_id FROM public.credit_ledger_reconciliation(1000) WHERE user_id = ANY($1::uuid[])`, [users])).rows;
ok('none of the accounts used above is reported as inconsistent', incons.length === 0, JSON.stringify(incons));
const neg = (await su(`SELECT count(*)::int n FROM public.profiles WHERE user_id = ANY($1::uuid[]) AND (remaining_credits < 0 OR single_pass_credits < 0 OR free_cvs_left < 0 OR free_proposals_left < 0)`, [users])).rows[0].n;
ok('no balance went negative anywhere', neg === 0);

for (const cl of pool) await cl.end();
console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
