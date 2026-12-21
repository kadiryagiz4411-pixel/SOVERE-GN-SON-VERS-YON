// Behavioural test of supabase/production-release/affiliate-retirement/affiliate-program-retirement.sql (not applied) and its rollback. Isolated in-memory PGlite only.
// Baseline = repo migrations older than 20261218, then production-bundle.sql (S0-S13). The scenario is run BEFORE the draft
// (to prove the test can see the old behaviour), the draft is applied twice (re-run safety), the scenario is run again, then
// the rollback restores the old behaviour. Run from a scratch directory (see README.md).
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS ?? './harness.mjs');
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
const draftDir = path.join(REPO, 'supabase', 'production-release', 'affiliate-retirement');
const draft = fs.readFileSync(path.join(draftDir, 'affiliate-program-retirement.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(draftDir, 'affiliate-program-retirement-rollback.sql'), 'utf8');

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160) }; } };
async function signup(email, referredBy) {
  const id = uid();
  const meta = JSON.stringify(referredBy ? { full_name: 'T', referred_by: referredBy } : { full_name: 'T' });
  const r = await tryq(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data) VALUES ($1,'authenticated','authenticated',$2,now(),$3::jsonb)`, [id, email, meta]);
  return { id, ok: r.ok, err: r.err };
}
const prof = async (id) => (await su(`SELECT * FROM public.profiles WHERE user_id=$1`, [id])).rows[0];

// ── historical data that must survive ─────────────────────────────────────────────
const partnerUser = (await signup('partner@test.invalid')).id;
const other = (await signup('other@test.invalid')).id;
const partnerId = uid();
await su(`INSERT INTO public.affiliate_partners (id, user_id, code, lifetime_commission_usd, total_paid_referrals) VALUES ($1,$2,'PARTNER1',12.50,2)`, [partnerId, partnerUser]);
await su(`INSERT INTO public.affiliate_commissions (partner_id, source_event, ls_invoice_id, invoice_usd, commission_usd, status) VALUES ($1,'subscription_payment_success','inv_1',10,3,'accrued'), ($1,'subscription_payment_success','inv_2',10,3,'paid')`, [partnerId]);
await su(`INSERT INTO public.affiliate_clicks (code, landing_path) VALUES ('PARTNER1','/')`);
const count = async (t) => Number((await su(`SELECT count(*)::int AS n FROM public.${t}`)).rows[0].n);
const before = { partners: await count('affiliate_partners'), commissions: await count('affiliate_commissions'), clicks: await count('affiliate_clicks') };

// ── scenario: what can still create referral activity ──────────────────────────────
async function scenario(label) {
  const out = {};
  const referrer = await signup(`ref-${label}@test.invalid`);
  const rp = await prof(referrer.id);
  const code = rp?.referral_code || 'none';
  await su(`UPDATE public.profiles SET remaining_credits = 100, credits_remaining = 100, bonus_credits = 0 WHERE user_id=$1`, [referrer.id]);
  const refRowsBefore = await count('referrals');
  const signups = [];
  for (let i = 0; i < 5; i++) signups.push(await signup(`kid-${label}-${i}@test.invalid`, code));
  out.allSignupsSucceeded = signups.every((s) => s.ok);
  out.signupErrors = signups.filter((s) => !s.ok).map((s) => s.err);
  out.profilesCreated = (await Promise.all(signups.map((s) => prof(s.id)))).every(Boolean);
  out.referralRowsAdded = (await count('referrals')) - refRowsBefore;
  out.referrerBonus = Number((await prof(referrer.id))?.bonus_credits ?? 0);
  out.referredBySet = (await Promise.all(signups.map((s) => prof(s.id)))).filter((p) => p?.referred_by).length;
  // a client updating referred_by on an existing profile (the old Auth.tsx did this)
  const lateUser = await signup(`late-${label}@test.invalid`);
  await as('authenticated', lateUser.id, () => tryq(`UPDATE public.profiles SET referred_by=$1 WHERE user_id=$2`, [code, lateUser.id]));
  out.lateReferredBy = (await prof(lateUser.id))?.referred_by ?? null;
  // direct writes from a signed-in client
  const attacker = (await signup(`atk-${label}@test.invalid`)).id;
  out.clientInsertPartner = (await as('authenticated', attacker, () => tryq(`INSERT INTO public.affiliate_partners (user_id, code) VALUES ($1,$2)`, [attacker, `HACK-${label}`]))).ok;
  out.clientInsertReferral = (await as('authenticated', attacker, () => tryq(`INSERT INTO public.referrals (referrer_user_id, referred_user_id, credits_awarded) VALUES ($1,$2,0)`, [attacker, uid()]))).ok;
  out.clientEditOwnCommissionPct = (await as('authenticated', partnerUser, () => tryq(`UPDATE public.affiliate_partners SET commission_pct = 50, lifetime_commission_usd = 9999 WHERE user_id=$1`, [partnerUser]))).ok;
  await su(`UPDATE public.affiliate_partners SET commission_pct = 30, lifetime_commission_usd = 12.50 WHERE id=$1`, [partnerId]);
  out.serviceInsertCommission = (await as('service_role', null, () => tryq(`INSERT INTO public.affiliate_commissions (partner_id, source_event, ls_invoice_id, commission_usd) VALUES ($1,'x',$2,5)`, [partnerId, `new-${label}`]))).ok;
  out.serviceInsertClick = (await as('service_role', null, () => tryq(`INSERT INTO public.affiliate_clicks (code) VALUES ('PARTNER1')`))).ok;
  out.anonInsertClick = (await as('anon', null, () => tryq(`INSERT INTO public.affiliate_clicks (code) VALUES ('PARTNER1')`))).ok;
  return out;
}

const old = await scenario('old');
ok('baseline (before the draft): the old behaviour is visible to this test', old.clientInsertPartner || old.serviceInsertCommission || old.referralRowsAdded > 0 || old.referrerBonus > 0, JSON.stringify(old));

try { await db.exec(draft); ok('the draft applies', true); } catch (e) { ok('the draft applies', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(draft); ok('the draft can be applied a second time (re-run safe)', true); } catch (e) { ok('the draft can be applied a second time (re-run safe)', false, String(e.message).slice(0, 300)); }

const now = await scenario('new');
ok('normal signup still works (all five test signups succeeded, profiles created)', now.allSignupsSucceeded && now.profilesCreated, JSON.stringify(now.signupErrors));
ok('no referral row is created at signup', now.referralRowsAdded === 0);
ok('no referral credit bonus is granted after five signups', now.referrerBonus === 0);
ok('referred_by is never recorded on a new profile', now.referredBySet === 0);
ok('referred_by cannot be set later by the client', now.lateReferredBy === null);
ok('a signed-in client cannot insert an affiliate partner', now.clientInsertPartner === false);
ok('a signed-in client cannot insert a referral', now.clientInsertReferral === false);
ok('a partner cannot edit their own commission_pct or totals', now.clientEditOwnCommissionPct === false);
ok('even service_role cannot insert a new commission', now.serviceInsertCommission === false);
ok('even service_role cannot insert a new click', now.serviceInsertClick === false);
ok('anon cannot insert a click', now.anonInsertClick === false);

// historical rows
const after = { partners: await count('affiliate_partners'), commissions: await count('affiliate_commissions'), clicks: await count('affiliate_clicks') };
ok('historical partner, commission and click rows are all still there', after.partners === before.partners + 0 + (old.clientInsertPartner ? 1 : 0) && after.commissions === before.commissions + (old.serviceInsertCommission ? 1 : 0) && after.clicks >= before.clicks, JSON.stringify({ before, after }));
const ownRows = await as('authenticated', partnerUser, () => tryq(`SELECT count(*)::int AS n FROM public.affiliate_commissions`));
ok('a partner still reads their own historical commissions through RLS', ownRows.ok && ownRows.rows[0].n >= 2, JSON.stringify(ownRows.rows));
const otherRows = await as('authenticated', other, () => tryq(`SELECT count(*)::int AS n FROM public.affiliate_commissions`));
ok('another user reads none of them', otherRows.ok && otherRows.rows[0].n === 0, JSON.stringify(otherRows.rows));
const anonRows = await as('anon', null, () => tryq(`SELECT count(*)::int AS n FROM public.affiliate_commissions`));
ok('anon reads none of them', !anonRows.ok || anonRows.rows[0].n === 0, JSON.stringify(anonRows));
const svcRows = await as('service_role', null, () => tryq(`SELECT count(*)::int AS n FROM public.affiliate_commissions`));
ok('the owner / service role can still read the full ledger', svcRows.ok && svcRows.rows[0].n >= 2);
const markPaid = await as('service_role', null, () => tryq(`UPDATE public.affiliate_commissions SET status='paid' WHERE ls_invoice_id='inv_1'`));
ok('the owner can still mark an existing commission as paid', markPaid.ok);
const del = await as('authenticated', partnerUser, () => tryq(`DELETE FROM public.affiliate_commissions WHERE ls_invoice_id='inv_2'`));
ok('a client cannot delete historical commissions', !del.ok || (await count('affiliate_commissions')) >= 2);

// billing is untouched
const billingCols = (await su(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name IN ('plan_type','subscription_status','paddle_subscription_id','remaining_credits')`)).rows[0].n;
ok('profiles billing columns are intact', billingCols === 4);

// rollback
try { await db.exec(rollback); ok('the rollback applies', true); } catch (e) { ok('the rollback applies', false, String(e.message).slice(0, 300)); process.exit(2); }
const back = await scenario('back');
ok('after the rollback the old behaviour returns (client may insert a partner again)', back.clientInsertPartner === true, JSON.stringify(back));
ok('after the rollback no row was lost', (await count('affiliate_commissions')) >= before.commissions);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
