// Attack / regression checks for the B2B RPC authorization draft. Isolated in-memory PGlite only.
import { newDb, applyAll } from './harness.mjs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const withDraft = process.argv.includes('--with-draft');
const db = await newDb();
const applied = await applyAll(db, {
  extra: withDraft ? [path.join(REPO, 'supabase', 'migration-drafts', '20261220100000_b2b_rpc_caller_authorization.sql')] : [],
});
if (withDraft && !applied.at(-1).ok) { console.log('DRAFT FAILED TO APPLY:', applied.at(-1).error); process.exit(2); }

const uid = () => crypto.randomUUID();
const [adminA, memberA, adminB, memberB] = [uid(), uid(), uid(), uid()]; let outsider;
const [orgA, orgB] = [uid(), uid()];
const jobB = uid();
const evalB = uid();

async function su(sql, params) { await db.exec('RESET ROLE'); return db.query(sql, params); }
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, params) => { try { const r = await db.query(sql, params); return { ok: true, rows: r.rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 90) }; } };

async function fresh() { const id = uid(); await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@test.invalid']); return id; }
for (const [id, email] of [[adminA,'adminA'],[memberA,'memberA'],[adminB,'adminB'],[memberB,'memberB']]) {
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, email + '@test.invalid']);
}
await su(`INSERT INTO public.organizations (id, name, license_key, owner_email, max_seats, used_seats) VALUES ($1,'A','KEY-A','a@x.invalid',3,2), ($2,'B','KEY-B','b@x.invalid',3,2)`, [orgA, orgB]);
await su(`UPDATE public.profiles SET org_id=$1, org_role='org_admin' WHERE user_id=$2`, [orgA, adminA]);
await su(`UPDATE public.profiles SET org_id=$1, org_role='user' WHERE user_id=$2`, [orgA, memberA]);
await su(`UPDATE public.profiles SET org_id=$1, org_role='org_admin' WHERE user_id=$2`, [orgB, adminB]);
await su(`UPDATE public.profiles SET org_id=$1, org_role='user' WHERE user_id=$2`, [orgB, memberB]);
await su(`INSERT INTO public.job_postings (id, organization_id, title, description, created_by) VALUES ($1,$2,'J','D',$3)`, [jobB, orgB, adminB]);
const vec = '[' + Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0)).join(',') + ']';
await su(`INSERT INTO public.candidate_evaluations (id, job_posting_id, organization_id, candidate_name, candidate_email, processing_status, match_score_percentage, embedding, ai_analysis) VALUES ($1,$2,$3,'Secret Candidate','secret@x.invalid','completed',80,$4,'{"hiring_verdict":"HIRE"}')`, [evalB, jobB, orgB, vec]);
await su(`SELECT public.add_b2b_credits($1, 100, 'purchase', 'seed', 'seed')`, [orgB]);

const results = [];
const check = (name, blocked, detail = '') => { results.push({ name, blocked }); console.log((blocked ? 'BLOCKED ' : 'EXPLOIT ') + name + (detail ? '  -> ' + detail : '')); };
const bal = async () => (await su(`SELECT credits_balance FROM public.b2b_credit_ledger WHERE organization_id=$1`, [orgB])).rows[0].credits_balance;

console.log('--- attacks that must be blocked');
let before = await bal();
let r = await as('anon', null, () => tryq(`SELECT public.add_b2b_credits($1, 1000000, 'bonus', 'x', 'x')`, [orgB]));
check('anon add_b2b_credits(orgB, 1000000)', (await bal()) === before, r.ok ? 'balance now ' + (await bal()) : r.err);
before = await bal();
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.add_b2b_credits($1, 500, 'bonus', 'x', 'x')`, [orgB]));
check('authenticated add_b2b_credits(orgB, 500)', (await bal()) === before, r.ok ? 'balance now ' + (await bal()) : r.err);
before = await bal();
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.consume_b2b_credit($1, 60, 'x', 'drain')`, [orgB]));
check('authenticated consume_b2b_credit(orgB, 60) drains an org', (await bal()) === before, r.ok ? 'balance now ' + (await bal()) : r.err);
before = await bal();
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.consume_b2b_credit($1, -900, 'x', 'mint')`, [orgB]));
check('authenticated consume_b2b_credit(orgB, -900) mints credits', (await bal()) === before, r.ok ? 'balance now ' + (await bal()) : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.grant_org_admin($1, $2)`, [outsider, orgB]));
let p = (await su(`SELECT org_id, org_role FROM public.profiles WHERE user_id=$1`, [outsider])).rows[0];
check('authenticated grant_org_admin(self, orgB)', p.org_id !== orgB && p.org_role !== 'org_admin', r.ok ? JSON.stringify(p) : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT * FROM public.get_org_members($1)`, [adminB]));
check('spoofed get_org_members(adminB)', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows (emails: ' + r.rows.map(x => x.email).join(',') + ')' : r.err);
r = await as('anon', null, () => tryq(`SELECT * FROM public.get_org_members($1)`, [adminB]));
check('anon get_org_members(adminB)', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows' : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.remove_org_member($1, $2)`, [adminB, memberB]));
p = (await su(`SELECT org_id FROM public.profiles WHERE user_id=$1`, [memberB])).rows[0];
check('spoofed remove_org_member(adminB, memberB)', p.org_id === orgB, r.ok ? JSON.stringify(r.rows[0]) + ' org_id=' + p.org_id : r.err);
r = await as('authenticated', adminA, () => tryq(`SELECT * FROM public.get_candidates_ranked($1, $2)`, [jobB, adminB]));
check('spoofed get_candidates_ranked(jobB, adminB)', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows incl ' + r.rows[0]?.candidate_email : r.err);
r = await as('authenticated', adminA, () => tryq(`SELECT * FROM public.search_talent_pool($1, $2::vector, 0.1, 20, 0, NULL)`, [orgB, vec]));
check('cross-org search_talent_pool(orgB) by org A admin', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows incl ' + r.rows[0]?.candidate_email : r.err);
r = await as('anon', null, () => tryq(`SELECT * FROM public.search_talent_pool($1, $2::vector, 0.1, 20, 0, NULL)`, [orgB, vec]));
check('anon search_talent_pool(orgB)', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows' : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.redeem_org_license($1, 'KEY-B')`, [memberB]));
check('spoofed redeem_org_license(victim, KEY-B)', !(r.ok && r.rows[0]?.redeem_org_license === 'ok') && !(r.ok && r.rows[0]?.redeem_org_license === 'already_member'), r.ok ? JSON.stringify(r.rows[0]) : r.err);
r = await as('anon', null, () => tryq(`SELECT public.purge_expired_job_cache()`));
check('anon purge_expired_job_cache()', !r.ok, r.ok ? 'executed' : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.purge_expired_job_cache()`));
check('authenticated purge_expired_job_cache()', !r.ok, r.ok ? 'executed' : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.can_claim_trial($1)`, [memberB]));
check('can_claim_trial(other user) leaks nothing', !(r.ok && r.rows[0]?.can_claim_trial === true), r.ok ? JSON.stringify(r.rows[0]) : r.err);
r = await as('anon', null, () => tryq(`SELECT public.redeem_appsumo_code('X', $1)`, [outsider]));
check('anon legacy redeem_appsumo_code(code, userId)', !r.ok, r.ok ? JSON.stringify(r.rows[0]) : r.err);

console.log('--- direct table writes by an end user');
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`UPDATE public.profiles SET org_id=$1, org_role='org_admin', plan_type='B2B_ENTERPRISE', subscription_plan='elite', b2b_subscription_status='active' WHERE user_id=$2 RETURNING org_id, org_role, plan_type, subscription_plan`, [orgB, outsider]));
p = (await su(`SELECT org_id, org_role, plan_type, subscription_plan FROM public.profiles WHERE user_id=$1`, [outsider])).rows[0];
check('own-profile UPDATE of org/plan/role columns', p.org_id !== orgB && p.org_role !== 'org_admin' && p.subscription_plan !== 'elite', JSON.stringify(p));
before = await bal(); outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`UPDATE public.b2b_credit_ledger SET credits_balance = 999999 WHERE organization_id=$1`, [orgB]));
check('direct UPDATE b2b_credit_ledger', (await bal()) === before, r.ok ? 'balance ' + (await bal()) : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`INSERT INTO public.b2b_credit_ledger (organization_id, credits_balance) VALUES ($1, 5)`, [uid()]));
check('direct INSERT b2b_credit_ledger', !r.ok, r.ok ? 'inserted' : r.err);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT id FROM public.candidate_evaluations`));
check('direct SELECT candidate_evaluations by outsider', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows' : r.err);
r = await as('authenticated', adminA, () => tryq(`SELECT id FROM public.candidate_evaluations WHERE organization_id=$1`, [orgB]));
check('direct SELECT candidate_evaluations of other org', !(r.ok && r.rows.length > 0), r.ok ? r.rows.length + ' rows' : r.err);

console.log('--- legitimate use must keep working');
let ok = 0, total = 0;
const must = (name, cond, detail = '') => { total++; if (cond) ok++; console.log((cond ? 'WORKS   ' : 'BROKEN  ') + name + (detail ? '  -> ' + detail : '')); results.push({ name: 'legit: ' + name, blocked: cond }); };
r = await as('authenticated', adminA, () => tryq(`SELECT * FROM public.get_org_members($1)`, [adminA]));
must('org admin lists own members', r.ok && r.rows.length === 2, r.ok ? r.rows.length + ' rows' : r.err);
r = await as('authenticated', adminB, () => tryq(`SELECT * FROM public.get_candidates_ranked($1, $2)`, [jobB, adminB]));
must('org member reads own org candidates', r.ok && r.rows.length === 1, r.ok ? r.rows.length + ' rows' : r.err);
r = await as('authenticated', memberB, () => tryq(`SELECT * FROM public.search_talent_pool($1, $2::vector, 0.1, 20, 0, NULL)`, [orgB, vec]));
must('org member searches own talent pool', r.ok && r.rows.length === 1, r.ok ? r.rows.length + ' rows' : r.err);
r = await as('service_role', null, () => tryq(`SELECT * FROM public.search_talent_pool($1, $2::vector, 0.1, 20, 0, NULL)`, [orgB, vec]));
must('service role searches talent pool', r.ok && r.rows.length === 1, r.ok ? r.rows.length + ' rows' : r.err);
before = await bal();
r = await as('service_role', null, () => tryq(`SELECT public.add_b2b_credits($1, 25, 'purchase', 'ref', 'ok')`, [orgB]));
must('service role add_b2b_credits', r.ok && (await bal()) === before + 25, r.ok ? 'balance ' + (await bal()) : r.err);
r = await as('service_role', null, () => tryq(`SELECT public.consume_b2b_credit($1, 5, 'ev', 'ok')`, [orgB]));
must('service role consume_b2b_credit', r.ok && r.rows[0]?.consume_b2b_credit === true && (await bal()) === before + 20, r.ok ? 'balance ' + (await bal()) : r.err);
r = await as('service_role', null, () => tryq(`SELECT public.consume_b2b_credit($1, 99999, 'ev', 'too much')`, [orgB]));
must('service role consume beyond balance returns false', r.ok && r.rows[0]?.consume_b2b_credit === false);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.redeem_org_license($1, 'KEY-B')`, [outsider]));
p = (await su(`SELECT org_id, plan_type, subscription_plan FROM public.profiles WHERE user_id=$1`, [outsider])).rows[0];
must('user redeems own org license', r.ok && r.rows[0]?.redeem_org_license === 'ok' && p.org_id === orgB, r.ok ? JSON.stringify(r.rows[0]) + ' ' + JSON.stringify(p) : r.err);
const seats = (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgB])).rows[0].used_seats;
must('seat counted once', seats === 3, 'used_seats=' + seats);
r = await as('authenticated', outsider, () => tryq(`SELECT public.redeem_org_license($1, 'KEY-A')`, [outsider]));
must('second redemption is refused (already a member)', r.ok && r.rows[0]?.redeem_org_license === 'already_member');
r = await as('authenticated', adminB, () => tryq(`SELECT public.remove_org_member($1, $2)`, [adminB, outsider]));
p = (await su(`SELECT org_id, subscription_plan FROM public.profiles WHERE user_id=$1`, [outsider])).rows[0];
must('org admin removes own member', r.ok && r.rows[0]?.remove_org_member === true && p.org_id === null, r.ok ? JSON.stringify(r.rows[0]) + ' ' + JSON.stringify(p) : r.err);
r = await as('authenticated', adminB, () => tryq(`SELECT public.remove_org_member($1, $2)`, [adminB, outsider]));
const seats2 = (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgB])).rows[0].used_seats;
must('removing a non-member releases no seat', r.ok && r.rows[0]?.remove_org_member === false && seats2 === 2, 'used_seats=' + seats2);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.can_claim_trial($1)`, [outsider]));
must('user can_claim_trial(self)', r.ok && r.rows[0]?.can_claim_trial === true);
r = await as('anon', null, () => tryq(`SELECT public.get_trial_claims_count()`));
must('anon get_trial_claims_count (landing page counter)', r.ok);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.expire_stale_b2b_trials()`));
must('authenticated expire_stale_b2b_trials (client call)', r.ok);
outsider = await fresh(); r = await as('authenticated', outsider, () => tryq(`SELECT public.start_b2b_cardless_trial()`));
must('start_b2b_cardless_trial unchanged', r.ok && r.rows[0]?.start_b2b_cardless_trial?.ok === true, r.ok ? JSON.stringify(r.rows[0]).slice(0, 80) : r.err);

const exploits = results.filter((x) => !x.blocked);
console.log(`\nSUMMARY (${withDraft ? 'WITH draft' : 'BASELINE, no draft'}): ${exploits.length} failing of ${results.length} checks`);
process.exit(0);


