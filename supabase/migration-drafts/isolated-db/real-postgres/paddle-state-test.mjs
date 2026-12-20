// Isolated in-memory replay of the Paddle fulfillment drafts (PGlite). No remote database is involved.
// Run from a scratch directory with @electric-sql/pglite installed (see README.md).
import { newDb, applyAll } from './harness.mjs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const d = (f) => path.join(REPO, 'supabase', 'migration-drafts', f);
const DRAFTS = [
  '20261220080000_lapsed_subscription_policy.sql',
  '20261220090000_ai_action_credit_ledger.sql',
  '20261220100000_b2b_rpc_caller_authorization.sql',
  '20261220120000_paddle_state_integrity.sql',
];

const db = await newDb();
const applied = await applyAll(db, { extra: DRAFTS.map(d) });
const drafts = applied.slice(-DRAFTS.length);
console.log(drafts.map((r) => `${r.file}: ${r.ok ? 'OK' : 'FAILED ' + r.error}`).join('\n'));
if (!drafts.every((r) => r.ok)) process.exit(2);

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };

const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 140), code: e.code }; } };
const svc = (sql, p) => as('service_role', null, () => tryq(sql, p));

async function mkUser({ confirmed = true, email } = {}) {
  const id = crypto.randomUUID();
  const addr = email || `${id}@t.invalid`;
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,$3)`,
    [id, addr, confirmed ? new Date().toISOString() : null]);
  return { id, email: addr };
}
const profile = async (id) => (await su(`SELECT * FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const APPLY = `SELECT public.apply_subscription_entitlements($1::uuid,$2,$3,$4,$5,$6,$7,$8::timestamptz) AS r`;
const apply = (id, { plan = 'pro', period = 'monthly', status = 'active', customer = 'ctm_x', sub, grant, version }) =>
  svc(APPLY, [id, plan, period, status, customer, sub, grant, version]).then((x) => (x.ok ? x.rows[0].r : x));
const setState = (id, status, sub, version, agency = false) =>
  svc(`SELECT public.set_subscription_state($1::uuid,$2,$3,$4::timestamptz,$5) AS r`, [id, status, sub, version, agency]).then((x) => (x.ok ? x.rows[0].r : x));

const V = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000000Z`;
const key = (sub, start, plan = 'pro', period = 'monthly') => `sub:${sub}:${start}:${plan}:${period}`;

// ── 1. stale-state protection ────────────────────────────────────────────────
{
  const u = await mkUser(); const sub = 'sub_stale1';
  const r1 = await apply(u.id, { sub, grant: key(sub, 'p1'), version: V(10) });
  ok('first apply activates', r1.applied === true && r1.reason === 'activation', JSON.stringify(r1));
  const rNew = await setState(u.id, 'canceled', sub, V(12));
  ok('newer canceled state applies', rNew.result === 'updated', JSON.stringify(rNew));
  const rOld = await apply(u.id, { sub, grant: key(sub, 'p2'), version: V(11) });
  ok('older ACTIVE snapshot cannot overwrite newer canceled state', rOld.reason === 'stale' && rOld.applied === false, JSON.stringify(rOld));
  const row = await profile(u.id);
  ok('profile still canceled, version unchanged', row.subscription_status === 'canceled' && new Date(row.paddle_subscription_version).toISOString().startsWith('2026-12-12'));
  const rOld2 = await setState(u.id, 'past_due', sub, V(11));
  ok('older past_due cannot overwrite newer canceled', rOld2.result === 'stale', JSON.stringify(rOld2));
  const rSame = await apply(u.id, { sub, grant: key(sub, 'p3'), version: V(12) });
  ok('equal version is accepted (idempotent re-read)', rSame.applied === true, JSON.stringify(rSame));
  ok('active again after the equal-version re-read', (await profile(u.id)).subscription_status === 'active');
  const rDup = await apply(u.id, { sub, grant: key(sub, 'p3'), version: V(12) });
  ok('duplicate grant key does not change credits', rDup.reason === 'duplicate', JSON.stringify(rDup));
}

// ── 2. simultaneous deliveries (queued behind the profile row lock) ──────────
{
  const u = await mkUser(); const sub = 'sub_race1';
  await apply(u.id, { sub, grant: key(sub, 'p1'), version: V(10) });
  const [a, b] = await Promise.all([
    apply(u.id, { sub, grant: key(sub, 'p9'), version: V(15) }),
    setState(u.id, 'past_due', sub, V(14)),
  ]);
  const row = await profile(u.id);
  ok('racing newer-active and older-past_due: newer wins, older reported stale',
    row.subscription_status === 'active' && (b.result === 'stale' || b.result === 'updated'), `${JSON.stringify(a)} ${JSON.stringify(b)} final=${row.subscription_status}`);
  const [c, e] = await Promise.all([
    setState(u.id, 'canceled', sub, V(20)),
    apply(u.id, { sub, grant: key(sub, 'p10'), version: V(19) }),
  ]);
  const row2 = await profile(u.id);
  ok('racing newer-canceled and older-active: canceled always wins', row2.subscription_status === 'canceled', `${JSON.stringify(c)} ${JSON.stringify(e)} final=${row2.subscription_status}`);
}

// ── 3. state changes only for the current subscription ───────────────────────
{
  const u = await mkUser();
  await apply(u.id, { sub: 'sub_new', grant: key('sub_new', 'p1'), version: V(10) });
  const r = await setState(u.id, 'canceled', 'sub_old', V(11));
  ok('late canceled event for a different (older) subscription is ignored', r.result === 'not_current_subscription' && (await profile(u.id)).subscription_status === 'active', JSON.stringify(r));
  const u2 = await mkUser();
  const r2 = await setState(u2.id, 'canceled', 'sub_never', V(11));
  ok('state for a subscription that never granted anything is ignored', r2.result === 'not_current_subscription', JSON.stringify(r2));
  // A paid profile that never stored its subscription id (older fulfillment) is not left entitled.
  const u3 = await mkUser();
  await su(`UPDATE public.profiles SET plan_type='pro', subscription_plan='pro', subscription_status='active', paddle_subscription_id=NULL WHERE user_id=$1`, [u3.id]);
  const r3 = await setState(u3.id, 'canceled', 'sub_legacy', V(11));
  const p3 = await profile(u3.id);
  ok('a paid profile without a stored subscription id adopts it and the cancellation applies',
    r3.result === 'updated' && p3.subscription_status === 'canceled' && p3.paddle_subscription_id === 'sub_legacy', JSON.stringify(r3));
}

// ── 4. app pause vs Paddle pause ─────────────────────────────────────────────
{
  const u = await mkUser(); const sub = 'sub_pause1';
  await apply(u.id, { sub, grant: key(sub, 'p1'), version: V(10) });
  const sp = await setState(u.id, 'paused', sub, V(11));
  let row = await profile(u.id);
  console.log('DEBUG', JSON.stringify(sp), row.subscription_status, row.is_account_paused, row.paddle_subscription_status, row.paddle_subscription_id);
  ok('Paddle pause sets paused without an app pause', row.subscription_status === 'paused' && row.app_paused === false && row.paddle_subscription_status === 'paused');
  const resumed = await apply(u.id, { sub, grant: key(sub, 'p1'), version: V(12) });
  row = await profile(u.id);
  ok('legitimate Paddle resume restores access', row.subscription_status === 'active' && resumed.applied === true && resumed.paused === false, JSON.stringify(resumed));

  const a = await mkUser(); const subA = 'sub_pause2';
  await apply(a.id, { sub: subA, grant: key(subA, 'p1'), version: V(10) });
  await su(`UPDATE public.profiles SET subscription_status='paused', is_account_paused=true, app_paused=true WHERE user_id=$1`, [a.id]);
  const keep = await apply(a.id, { sub: subA, grant: key(subA, 'p2'), version: V(11) });
  row = await profile(a.id);
  ok('an app pause survives a Paddle active re-read', row.subscription_status === 'paused' && keep.paused === true && keep.reason === 'duplicate', JSON.stringify(keep));

  const b = await mkUser(); const subB = 'sub_pause3';
  await apply(b.id, { sub: subB, grant: key(subB, 'p1'), version: V(10) });
  await su(`UPDATE public.profiles SET subscription_status='paused' WHERE user_id=$1`, [b.id]); // legacy app pause, no flag
  await setState(b.id, 'paused', subB, V(11));
  row = await profile(b.id);
  ok('a Paddle pause arriving on top of an app pause remembers the app pause', row.app_paused === true);
  await apply(b.id, { sub: subB, grant: key(subB, 'p1'), version: V(12) });
  row = await profile(b.id);
  ok('Paddle resume does not lift the app pause underneath', row.subscription_status === 'paused');

  // end user cannot unpause a Paddle hold
  const c = await mkUser(); const subC = 'sub_pause4';
  await apply(c.id, { sub: subC, grant: key(subC, 'p1'), version: V(10) });
  await setState(c.id, 'paused', subC, V(11));
  const hack = await as('authenticated', c.id, () => tryq(`UPDATE public.profiles SET subscription_status='active' WHERE user_id=$1`, [c.id]));
  ok('end user cannot lift a Paddle pause', (await profile(c.id)).subscription_status === 'paused', hack.ok ? 'update ran but reverted' : hack.err);
  const d2 = await mkUser(); const subD = 'sub_pause5';
  await apply(d2.id, { sub: subD, grant: key(subD, 'p1'), version: V(10) });
  await as('authenticated', d2.id, () => tryq(`UPDATE public.profiles SET subscription_status='paused' WHERE user_id=$1`, [d2.id]));
  ok('end user can still pause their own account', (await profile(d2.id)).subscription_status === 'paused');
  await as('authenticated', d2.id, () => tryq(`UPDATE public.profiles SET subscription_status='active' WHERE user_id=$1`, [d2.id]));
  ok('end user can still unpause an app pause', (await profile(d2.id)).subscription_status === 'active');
  await as('authenticated', d2.id, () => tryq(`UPDATE public.profiles SET paddle_subscription_version=now() + interval '10 years', paddle_subscription_status='active' WHERE user_id=$1`, [d2.id]));
  const dd = await profile(d2.id);
  ok('end user cannot write the version / Paddle status columns', new Date(dd.paddle_subscription_version).getFullYear() === 2026 && dd.paddle_subscription_status === 'active');
}

// ── 5. refunds and chargebacks (subscription) ────────────────────────────────
{
  const u = await mkUser(); const sub = 'sub_refund1'; const g1 = key(sub, 'p1'); const g2 = key(sub, 'p2');
  await apply(u.id, { sub, grant: g1, version: V(10) });
  const before = await profile(u.id);
  const rev = await svc(`SELECT public.revoke_paddle_purchase('subscription','txn_1',$1,$2,true,false,$3::uuid) AS r`, [sub, g1, u.id]);
  ok('refund of the current period revokes', rev.ok && rev.rows[0].r.result === 'revoked', JSON.stringify(rev.rows?.[0]));
  let row = await profile(u.id);
  ok('subscription is canceled, credits are NOT clawed back', row.subscription_status === 'canceled' && row.remaining_credits === before.remaining_credits && row.single_pass_credits === before.single_pass_credits);
  const again = await svc(`SELECT public.revoke_paddle_purchase('subscription','txn_1',$1,$2,true,false,$3::uuid) AS r`, [sub, g1, u.id]);
  ok('a duplicate refund is a no-op', again.ok && again.rows[0].r.result === 'already_recorded' && (await profile(u.id)).subscription_status === 'canceled');
  const re = await apply(u.id, { sub, grant: g1, version: V(11) });
  ok('re-reading the refunded period grants nothing', re.reason === 'refunded' && (await profile(u.id)).subscription_status === 'canceled', JSON.stringify(re));
  const next = await apply(u.id, { sub, grant: g2, version: V(12) });
  ok('a later paid period activates normally', next.applied === true && (await profile(u.id)).subscription_status === 'active', JSON.stringify(next));
  const oldPeriod = await svc(`SELECT public.revoke_paddle_purchase('subscription','txn_old',$1,$2,false,false,$3::uuid) AS r`, [sub, key(sub, 'p0'), u.id]);
  ok('refunding an OLD period does not touch current access', oldPeriod.ok && (await profile(u.id)).subscription_status === 'active');
  const cb = await svc(`SELECT public.revoke_paddle_purchase('subscription','txn_2',$1,$2,true,false,$3::uuid) AS r`, [sub, g2, u.id]);
  ok('chargeback of the current period revokes', cb.rows?.[0]?.r?.result === 'revoked' && (await profile(u.id)).subscription_status === 'canceled');
  const rs = await svc(`SELECT public.restore_paddle_purchase($1) AS r`, [g2]);
  ok('chargeback won: marker lifted', rs.rows?.[0]?.r === true);
  const back = await apply(u.id, { sub, grant: g2, version: V(13) });
  ok('after a won chargeback the re-sync restores access', back.applied === true && (await profile(u.id)).subscription_status === 'active', JSON.stringify(back));
  const endUser = await as('authenticated', u.id, () => tryq(`SELECT public.revoke_paddle_purchase('subscription','x',$1,$2,true,false,$3::uuid)`, [sub, g2, u.id]));
  ok('revoke_paddle_purchase is not callable by an end user', !endUser.ok, endUser.err);
}

// ── 6. refunds (Single Pass) ─────────────────────────────────────────────────
{
  const u = await mkUser();
  await svc(`SELECT public.grant_single_pass($1::uuid,'paddle','txn_pass1',NULL)`, [u.id]);
  await svc(`SELECT public.grant_single_pass($1::uuid,'paddle','txn_pass2',NULL)`, [u.id]);
  ok('two passes granted', (await profile(u.id)).single_pass_credits === 2);
  const r = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_pass1',NULL,NULL,false,false,$1::uuid) AS r`, [u.id]);
  ok('refund of one pass takes back exactly one credit', r.rows?.[0]?.r?.result === 'revoked' && (await profile(u.id)).single_pass_credits === 1, JSON.stringify(r.rows?.[0]));
  const dup = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_pass1',NULL,NULL,false,false,$1::uuid) AS r`, [u.id]);
  ok('duplicate pass refund is a no-op', dup.rows?.[0]?.r?.result === 'already_recorded' && (await profile(u.id)).single_pass_credits === 1);
  await su(`UPDATE public.profiles SET single_pass_credits=0 WHERE user_id=$1`, [u.id]);
  const used = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_pass2',NULL,NULL,false,false,$1::uuid) AS r`, [u.id]);
  ok('an already-used pass is not recovered and nothing goes negative', used.rows?.[0]?.r?.result === 'already_used' && (await profile(u.id)).single_pass_credits === 0, JSON.stringify(used.rows?.[0]));
  const before = await svc(`SELECT public.revoke_paddle_purchase('single_pass','txn_pass3',NULL,NULL,false,false,NULL) AS r`);
  ok('refund before the pass was ever granted blocks the grant', before.rows?.[0]?.r?.result === 'blocked_before_grant', JSON.stringify(before.rows?.[0]));
  await svc(`SELECT public.grant_single_pass($1::uuid,'paddle','txn_pass3',NULL)`, [u.id]);
  ok('the blocked pass is never granted afterwards', (await profile(u.id)).single_pass_credits === 0);
}

// ── 7. guest purchase claim ──────────────────────────────────────────────────
{
  const guestEmail = `guest-${crypto.randomUUID()}@t.invalid`;
  await su(`INSERT INTO public.pending_upgrades (email, plan, sale_id, payment_data, processed) VALUES ($1,'pro','sub_guest1',$2::jsonb,false)`,
    [guestEmail, JSON.stringify({ provider: 'paddle', period: 'monthly', periodStart: 'p1', status: 'active', customerId: 'ctm_guest1', version: V(10) })]);
  await su(`INSERT INTO public.pending_upgrades (email, plan, sale_id, payment_data, processed) VALUES ($1,'single_pass','txn_gpass',$2::jsonb,false)`,
    [guestEmail, JSON.stringify({ provider: 'paddle', customerId: 'ctm_guest1' })]);
  const attacker = await mkUser({ confirmed: false, email: guestEmail });
  const n0 = await svc(`SELECT public.claim_pending_billing($1::uuid,$2) AS r`, [attacker.id, guestEmail]);
  ok('an UNCONFIRMED signup with the buyer address claims nothing', n0.rows?.[0]?.r === 0 && (await profile(attacker.id)).plan_type !== 'pro', JSON.stringify(n0.rows?.[0]));
  const victim = await mkUser({ confirmed: true, email: `other-${crypto.randomUUID()}@t.invalid` });
  const n1 = await svc(`SELECT public.claim_pending_billing($1::uuid,$2) AS r`, [victim.id, guestEmail]);
  ok('a confirmed account cannot claim with someone else\'s address', n1.rows?.[0]?.r === 0, JSON.stringify(n1.rows?.[0]));
  await su(`UPDATE auth.users SET email_confirmed_at = now() WHERE id=$1`, [attacker.id]);
  const n2 = await as('authenticated', attacker.id, () => tryq(`SELECT public.claim_pending_pass_grants($1::uuid,$2) AS r`, [attacker.id, 'someone.else@t.invalid']));
  const prof = await profile(attacker.id);
  ok('after confirmation the owner claims; client-supplied email is ignored', n2.ok && prof.plan_type === 'pro' && prof.paddle_customer_id === 'ctm_guest1' && prof.paddle_subscription_id === 'sub_guest1' && prof.single_pass_credits === 1, JSON.stringify({ n: n2.rows?.[0], plan: prof.plan_type, cust: prof.paddle_customer_id, sub: prof.paddle_subscription_id, pass: prof.single_pass_credits }));
  const n3 = await svc(`SELECT public.claim_pending_billing($1::uuid,NULL) AS r`, [attacker.id]);
  ok('claiming again is a no-op', n3.rows?.[0]?.r === 0 && (await profile(attacker.id)).single_pass_credits === 1);
}

// ── 8. uniqueness ────────────────────────────────────────────────────────────
{
  const a = await mkUser(); const b = await mkUser();
  await apply(a.id, { sub: 'sub_uniq', customer: 'ctm_uniq', grant: key('sub_uniq', 'p1'), version: V(10) });
  const r = await apply(b.id, { sub: 'sub_uniq', customer: 'ctm_uniq', grant: key('sub_uniq', 'p1b'), version: V(10) });
  const pb = await profile(b.id);
  ok('an id already held by another account is not stolen and does not throw', r.applied === true && pb.paddle_subscription_id === null && pb.paddle_customer_id === null, JSON.stringify(r));
  const dup = await su(`UPDATE public.profiles SET paddle_customer_id='ctm_uniq' WHERE user_id=$1`, [b.id]).then(() => 'allowed', (e) => 'blocked');
  ok('unique index blocks a duplicate Paddle customer id', dup === 'blocked');
}

// ── 9. lapsed policy in the ledger and the monthly reset ─────────────────────
{
  // Policy (owner decision 2026-12-20): canceled is lapsed at once; past_due keeps access for 7 days, then lapses.
  for (const [status, age] of [['canceled', null], ['past_due', '7 days'], ['past_due', '30 days']]) {
    const label = age ? `${status} (${age} in)` : status;
    const u = await mkUser();
    await su(`UPDATE public.profiles SET subscription_status=$2, monthly_credit_limit=500, remaining_credits=100, credits_remaining=100, credits_balance=100, single_pass_credits=1, free_proposals_left=0, free_cvs_left=0, credit_reset_date=now()+interval '5 days' WHERE user_id=$1`, [u.id, status]);
    if (age) { // test-only time travel: bypass the maintenance trigger to age the grace clock
      await su(`ALTER TABLE public.profiles DISABLE TRIGGER yy_track_profile_past_due_since`);
      await su(`UPDATE public.profiles SET past_due_since = now() - $2::interval WHERE user_id=$1`, [u.id, age]);
      await su(`ALTER TABLE public.profiles ENABLE TRIGGER yy_track_profile_past_due_since`);
    }
    const r = await svc(`SELECT public.ai_action_reserve($1::uuid,$2,'generic',20) AS r`, [u.id, `req-${crypto.randomUUID()}`]);
    ok(`${label}: monthly credits are not spendable, a Single Pass still is`, r.rows?.[0]?.r?.status === 'reserved' && r.rows[0].r.source === 'pass', JSON.stringify(r.rows?.[0]?.r));
    await su(`UPDATE public.profiles SET single_pass_credits=0 WHERE user_id=$1`, [u.id]);
    const r2 = await svc(`SELECT public.ai_action_reserve($1::uuid,$2,'generic',20) AS r`, [u.id, `req-${crypto.randomUUID()}`]);
    ok(`${label}: nothing else left reports lapsed`, r2.rows?.[0]?.r?.status === 'insufficient' && r2.rows[0].r.lapsed === true, JSON.stringify(r2.rows?.[0]?.r));
    await su(`UPDATE public.profiles SET credit_reset_date=now()-interval '1 day' WHERE user_id=$1`, [u.id]);
    const reset = await svc(`SELECT public.reset_monthly_credits_if_due($1::uuid) AS r`, [u.id]);
    ok(`${label}: monthly reset does not refill`, reset.rows?.[0]?.r === 100 && (await profile(u.id)).remaining_credits === 100, String(reset.rows?.[0]?.r));
  }
    // Inside the 7-day grace the paid entitlements are kept: monthly credits are spendable, the refill is still not minted.
  for (const age of ['0 days', '3 days', '6 days 23 hours']) {
    const g = await mkUser();
    await su(`UPDATE public.profiles SET subscription_status='past_due', monthly_credit_limit=500, remaining_credits=100, credits_remaining=100, credits_balance=100, single_pass_credits=0, free_proposals_left=0, free_cvs_left=0, credit_reset_date=now()+interval '5 days' WHERE user_id=$1`, [g.id]);
    await su(`ALTER TABLE public.profiles DISABLE TRIGGER yy_track_profile_past_due_since`);
    await su(`UPDATE public.profiles SET past_due_since = now() - $2::interval WHERE user_id=$1`, [g.id, age]);
    await su(`ALTER TABLE public.profiles ENABLE TRIGGER yy_track_profile_past_due_since`);
    const rg = await svc(`SELECT public.ai_action_reserve($1::uuid,$2,'generic',20) AS r`, [g.id, `req-${crypto.randomUUID()}`]);
    ok(`past_due (${age} in, inside the grace): monthly credits are still spendable`, rg.rows?.[0]?.r?.status === 'reserved' && rg.rows[0].r.source === 'monthly', JSON.stringify(rg.rows?.[0]?.r));
    await su(`UPDATE public.profiles SET credit_reset_date=now()-interval '1 day' WHERE user_id=$1`, [g.id]);
    const rr = await svc(`SELECT public.reset_monthly_credits_if_due($1::uuid) AS r`, [g.id]);
    ok(`past_due (${age} in): the monthly refill is still not minted`, (await profile(g.id)).remaining_credits === 80, String(rr.rows?.[0]?.r));
  }const u = await mkUser();
  await su(`UPDATE public.profiles SET subscription_status='active', monthly_credit_limit=500, remaining_credits=100, credits_remaining=100, credits_balance=100, free_proposals_left=0, credit_reset_date=now()+interval '5 days' WHERE user_id=$1`, [u.id]);
  const r = await svc(`SELECT public.ai_action_reserve($1::uuid,$2,'generic',20) AS r`, [u.id, `req-${crypto.randomUUID()}`]);
  ok('active: monthly credits are spendable', r.rows?.[0]?.r?.source === 'monthly');
  const t = await mkUser();
  await su(`UPDATE public.profiles SET subscription_status='trialing', monthly_credit_limit=500, remaining_credits=100, credits_remaining=100, credits_balance=100, free_proposals_left=0, credit_reset_date=now()+interval '5 days' WHERE user_id=$1`, [t.id]);
  const r3 = await svc(`SELECT public.ai_action_reserve($1::uuid,$2,'generic',20) AS r`, [t.id, `req-${crypto.randomUUID()}`]);
  ok('trialing: monthly credits are spendable', r3.rows?.[0]?.r?.source === 'monthly');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
