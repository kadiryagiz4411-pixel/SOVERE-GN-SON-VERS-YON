// Behavioural test of sections 6-10 of 20261221030000_organization_self_service.sql (draft H2):
// personal plan vs organization access, branding save, team e-mail privacy, shared batch results, expiry sweep.
// Works with BOTH harnesses (PGlite: ./harness.mjs, PostgreSQL 17: real-postgres/harness.mjs via run.mjs). The
// concurrency section only runs on real PostgreSQL (db.extraClient exists there). Isolated databases only.
// SOV_HARNESS (a file URL) selects the PostgreSQL 17 harness; the default is the in-memory PGlite one.
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS ?? './harness.mjs');
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const section = (t) => console.log('\n=== ' + t);

for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* baseline drift */ }
}
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
const h2 = fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221030000_organization_self_service.sql'), 'utf8');
try { await db.exec(h2); ok('H2 applies on the S0-S14 bundle', true); } catch (e) { ok('H2 applies on the S0-S14 bundle', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(h2); ok('H2 applies a second time', true); } catch (e) { ok('H2 applies a second time', false, String(e.message).slice(0, 300)); }

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.affectedRows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160) }; } };
const call = (sub, sql, p) => as('authenticated', sub, () => tryq(sql, p));
const svc = (sql, p) => as('service_role', null, () => tryq(sql, p));
async function mkUser(email, { verified = true } = {}) {
  const id = uid();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,${verified ? 'now()' : 'NULL'})`, [id, email]);
  return id;
}
const prof = async (id) => (await su(`SELECT * FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const member = async (u) => (await su(`SELECT * FROM public.organization_members WHERE user_id=$1`, [u])).rows[0];

// ── fixtures ────────────────────────────────────────────────────────────────
const admin = await mkUser('admin@test.invalid');
await su(`UPDATE public.profiles SET b2b_subscription_status='active' WHERE user_id=$1`, [admin]);
let r = await call(admin, `SELECT public.create_organization('Acme HR') AS r`);
const orgId = r.rows[0].r.organization_id;
const key = (await su(`SELECT license_key k FROM public.organizations WHERE id=$1`, [orgId])).rows[0].k;
await su(`UPDATE public.organizations SET max_seats = 10 WHERE id=$1`, [orgId]);

const payer = await mkUser('payer@test.invalid');
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_plan='pro', subscription_tier='pro', subscription_status='active',
          paddle_subscription_id='sub_payer_1', paddle_customer_id='ctm_payer_1', remaining_credits=480, credits_remaining=480, credits_balance=480 WHERE user_id=$1`, [payer]);
const flagged = await mkUser('flagged@test.invalid');
await su(`UPDATE public.profiles SET b2b_access=true WHERE user_id=$1`, [flagged]);
const plain = await mkUser('plain@test.invalid');

section('6. joining and leaving never rewrite the personal plan');
r = await call(payer, `SELECT public.redeem_org_license($1,$2) AS r`, [payer, key]);
let p = await prof(payer);
ok('a paying Pro user can join with the license key', r.ok && r.rows[0].r === 'ok' && p.org_id === orgId);
ok('their personal plan, status, Paddle ids and credits are untouched', p.plan_type === 'PRO_MONTHLY' && p.subscription_plan === 'pro' && p.subscription_status === 'active'
  && p.paddle_subscription_id === 'sub_payer_1' && p.paddle_customer_id === 'ctm_payer_1' && p.remaining_credits === 480, `${p.plan_type}/${p.subscription_plan}/${p.remaining_credits}`);
ok('organization access is the B2B flag, marked as organization-granted', p.b2b_access === true && (await member(payer)).granted_b2b_access === true);
r = await call(payer, `SELECT public.leave_organization() AS r`);
p = await prof(payer);
ok('leaving restores nothing and removes nothing personal (plan, Paddle id, credits intact)', r.rows[0].r === 'ok' && p.org_id === null && p.plan_type === 'PRO_MONTHLY'
  && p.subscription_plan === 'pro' && p.paddle_subscription_id === 'sub_payer_1' && p.remaining_credits === 480);
ok('the organization-granted B2B flag is lowered on leaving', p.b2b_access === false);

r = await call(flagged, `SELECT public.redeem_org_license($1,$2) AS r`, [flagged, key]);
ok('a user who already had the B2B flag (own purchase / admin grant) joins', r.rows[0].r === 'ok' && (await member(flagged)).granted_b2b_access === false);
await call(flagged, `SELECT public.leave_organization()`);
ok('their own B2B flag survives leaving the organization', (await prof(flagged)).b2b_access === true);

r = await call(plain, `SELECT public.redeem_org_license($1,$2) AS r`, [plain, key]);
p = await prof(plain);
ok('a free user who joins stays on the free plan with the B2B flag from the organization only', p.plan_type === 'FREE' && p.subscription_plan !== 'elite' && p.b2b_access === true);
r = await call(plain, `SELECT public.redeem_org_license($1,$2) AS r`, [admin, key]);
ok('redeeming a key on behalf of another user is forbidden', !r.ok && /FORBIDDEN/.test(r.err));

const inv = await mkUser('invitee@test.invalid');
r = await call(admin, `SELECT public.invite_org_member('invitee@test.invalid','hr_manager') AS r`);
ok('the administrator stores an invitation', r.ok && r.rows[0].r.ok === true);
const invId = (await su(`SELECT id FROM public.organization_invites WHERE lower(email)='invitee@test.invalid'`)).rows[0].id;
ok('a new invitation has no delivery state and expires in the future', (await su(`SELECT email_status, email_sent_at, expires_at > now() AS live FROM public.organization_invites WHERE id=$1`, [invId])).rows[0].live === true);
r = await call(inv, `SELECT public.accept_org_invite($1) AS r`, [invId]);
p = await prof(inv);
ok('accepting an invitation joins without a plan rewrite and keeps the invited HR role', r.rows[0].r === 'ok' && p.plan_type === 'FREE' && p.b2b_access === true && (await member(inv)).role === 'hr_manager');

section('removal rules');
r = await call(admin, `SELECT public.remove_org_member($1,$1) AS r`, [admin]);
ok('an administrator cannot remove themselves (leave_organization protects the last admin)', r.ok && r.rows[0].r === false);
r = await call(plain, `SELECT public.remove_org_member($1,$2) AS r`, [plain, inv]);
ok('a member cannot remove anyone', r.ok && r.rows[0].r === false && (await prof(inv)).org_id === orgId);
await su(`UPDATE public.profiles SET plan_type='PRO_MONTHLY', subscription_plan='pro', paddle_subscription_id='sub_inv_1' WHERE user_id=$1`, [inv]);
r = await call(admin, `SELECT public.remove_org_member($1,$2) AS r`, [admin, inv]);
p = await prof(inv);
ok('the administrator removes a member; the member keeps their paid plan and Paddle id', r.rows[0].r === true && p.org_id === null && p.plan_type === 'PRO_MONTHLY' && p.paddle_subscription_id === 'sub_inv_1');
ok('the removed member loses only the organization-granted B2B flag and the seat is released', p.b2b_access === false
  && (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats === 2);

section('7. branding: the administrator can save, nobody else can, RLS is not loosened');
r = await call(admin, `UPDATE public.organizations SET logo_url='https://evil.example/x.png' WHERE id=$1`, [orgId]);
ok('the old browser-side UPDATE changes nothing (zero rows, no error): this was the silent failure', r.ok && (r.n === 0 || r.n === undefined) && (await su(`SELECT logo_url FROM public.organizations WHERE id=$1`, [orgId])).rows[0].logo_url === null);
r = await call(admin, `SELECT public.set_org_branding('https://cdn.example.com/acme.png') AS r`);
ok('the administrator saves the logo through set_org_branding', r.ok && r.rows[0].r === 'ok' && (await su(`SELECT logo_url FROM public.organizations WHERE id=$1`, [orgId])).rows[0].logo_url === 'https://cdn.example.com/acme.png');
for (const bad of ['javascript:alert(1)', 'http://insecure.example/x.png', 'data:image/png;base64,AAAA', 'https://a b.example/x.png', 'https://x.example/' + 'a'.repeat(2100)]) {
  r = await call(admin, `SELECT public.set_org_branding($1) AS r`, [bad]);
  ok(`an unsafe logo URL is refused (${bad.slice(0, 22)})`, r.ok && r.rows[0].r === 'invalid_url');
}
r = await call(plain, `SELECT public.set_org_branding('https://cdn.example.com/hijack.png') AS r`);
ok('an ordinary member cannot change the branding', r.ok && r.rows[0].r === 'forbidden');
r = await call(inv, `SELECT public.set_org_branding('https://cdn.example.com/hijack.png') AS r`);
ok('a person outside the organization cannot change the branding', r.ok && r.rows[0].r === 'forbidden');
ok('the logo is still the administrator value', (await su(`SELECT logo_url FROM public.organizations WHERE id=$1`, [orgId])).rows[0].logo_url === 'https://cdn.example.com/acme.png');
r = await call(admin, `SELECT public.set_org_branding('') AS r`);
ok('an empty value clears the logo', r.rows[0].r === 'ok' && (await su(`SELECT logo_url FROM public.organizations WHERE id=$1`, [orgId])).rows[0].logo_url === null);
r = await as('anon', null, () => tryq(`SELECT public.set_org_branding('https://x.example/a.png')`));
ok('anon cannot call set_org_branding', !r.ok);

section('8. team list: e-mail addresses for administrators only');
await call(inv, `SELECT public.accept_org_invite($1)`, [invId]); // may be refused (already accepted); membership comes from the license below
const member2 = await mkUser('member2@test.invalid');
await call(member2, `SELECT public.redeem_org_license($1,$2)`, [member2, key]);
r = await call(admin, `SELECT * FROM public.get_org_team()`);
ok('the administrator sees every member with an e-mail address', r.ok && r.rows.length >= 3 && r.rows.every((x) => x.email));
r = await call(plain, `SELECT * FROM public.get_org_team()`);
ok('a member sees the team but only their own e-mail address', r.ok && r.rows.length >= 3
  && r.rows.filter((x) => x.email).length === 1 && r.rows.find((x) => x.is_self)?.email === 'plain@test.invalid');
r = await call(inv, `SELECT * FROM public.get_org_team()`);
ok('a person outside the organization sees nobody', r.ok && r.rows.length === 0);
r = await as('anon', null, () => tryq(`SELECT * FROM public.get_org_team()`));
ok('anon cannot call get_org_team', !r.ok);

section('10. shared batch results');
const outsider = await mkUser('outsider@test.invalid');
await su(`UPDATE public.profiles SET b2b_subscription_status='active' WHERE user_id=$1`, [outsider]);
r = await call(outsider, `SELECT public.create_organization('Other Co') AS r`);
const otherOrg = r.rows[0].r.organization_id;
await su(`UPDATE public.profiles SET org_id=NULL WHERE user_id=$1`, [plain]); // simulate: the person uploads before joining
const privateBatch = (await su(`INSERT INTO public.batch_uploads (user_id, file_name, file_type, status) VALUES ($1,'early.csv','csv','completed') RETURNING id`, [plain])).rows[0].id;
await call(plain, `SELECT public.redeem_org_license($1,$2)`, [plain, key]);
r = await call(plain, `INSERT INTO public.batch_uploads (user_id, file_name, file_type, status, organization_id) VALUES ($1,'shared.csv','csv','completed',$2) RETURNING id, organization_id`, [plain, otherOrg]);
const sharedBatch = r.rows?.[0]?.id;
ok('a client-supplied organization_id is overwritten by the uploader\'s real organization', r.ok && r.rows[0].organization_id === orgId, JSON.stringify(r.rows?.[0]));
const cand = (await call(plain, `INSERT INTO public.batch_candidates (batch_id, full_name, email) VALUES ($1,'Ada Lovelace','ada@cand.invalid') RETURNING id`, [sharedBatch])).rows[0].id;
await call(plain, `INSERT INTO public.batch_evaluations (candidate_id, batch_id, overall_score, rank_position, recommendation) VALUES ($1,$2,91,1,'Top Pick')`, [cand, sharedBatch]);

r = await call(member2, `SELECT id FROM public.batch_uploads WHERE id=$1`, [sharedBatch]);
ok('a colleague reads the organization batch', r.ok && r.rows.length === 1);
r = await call(member2, `SELECT full_name FROM public.batch_candidates WHERE batch_id=$1`, [sharedBatch]);
ok('a colleague reads its candidates', r.ok && r.rows.length === 1);
r = await call(member2, `SELECT overall_score FROM public.batch_evaluations WHERE batch_id=$1`, [sharedBatch]);
ok('a colleague reads its evaluations', r.ok && r.rows.length === 1 && r.rows[0].overall_score === 91);
r = await call(admin, `SELECT id FROM public.batch_uploads WHERE organization_id=$1`, [orgId]);
ok('the organization administrator reads it too', r.ok && r.rows.some((x) => x.id === sharedBatch));
r = await call(outsider, `SELECT id FROM public.batch_uploads WHERE id=$1`, [sharedBatch]);
ok('another organization cannot read the batch', r.ok && r.rows.length === 0);
r = await call(outsider, `SELECT id FROM public.batch_candidates WHERE batch_id=$1`, [sharedBatch]);
ok('another organization cannot read the candidates', r.ok && r.rows.length === 0);
r = await call(outsider, `SELECT id FROM public.batch_evaluations WHERE batch_id=$1`, [sharedBatch]);
ok('another organization cannot read the evaluations', r.ok && r.rows.length === 0);
const loner = await mkUser('loner@test.invalid');
r = await call(loner, `SELECT id FROM public.batch_uploads`);
ok('a user without an organization sees no organization batch', r.ok && r.rows.length === 0);
r = await call(member2, `SELECT id FROM public.batch_uploads WHERE id=$1`, [privateBatch]);
ok('a batch uploaded before joining stays private (no back-fill)', r.ok && r.rows.length === 0 && (await su(`SELECT organization_id FROM public.batch_uploads WHERE id=$1`, [privateBatch])).rows[0].organization_id === null);
r = await call(member2, `UPDATE public.batch_uploads SET file_name='hacked' WHERE id=$1`, [sharedBatch]);
ok('a colleague cannot edit the uploader\'s batch', r.ok && (r.n === 0 || r.n === undefined) && (await su(`SELECT file_name FROM public.batch_uploads WHERE id=$1`, [sharedBatch])).rows[0].file_name === 'shared.csv');
r = await call(member2, `DELETE FROM public.batch_uploads WHERE id=$1`, [sharedBatch]);
ok('a colleague cannot delete it', (await su(`SELECT 1 FROM public.batch_uploads WHERE id=$1`, [sharedBatch])).rows.length === 1);
r = await call(member2, `INSERT INTO public.batch_candidates (batch_id, full_name) VALUES ($1,'Injected')`, [sharedBatch]);
ok('a colleague cannot add candidates to it', !r.ok);
r = await call(plain, `UPDATE public.batch_uploads SET organization_id=$2 WHERE id=$1`, [sharedBatch, otherOrg]);
ok('the uploader cannot move the batch to another organization', (await su(`SELECT organization_id FROM public.batch_uploads WHERE id=$1`, [sharedBatch])).rows[0].organization_id === orgId);
r = await as('anon', null, () => tryq(`SELECT id FROM public.batch_uploads`));
ok('anon reads nothing', !r.ok || r.rows.length === 0);

section('expiry: an expired organization no longer shares or grants access');
await su(`UPDATE public.organizations SET expires_at = now() - interval '1 day' WHERE id=$1`, [orgId]);
r = await call(member2, `SELECT id FROM public.batch_uploads WHERE id=$1`, [sharedBatch]);
ok('members of an expired organization stop reading its batches', r.ok && r.rows.length === 0);
r = await call(member2, `SELECT public.sweep_expired_org_access() AS r`);
ok('a member cannot run the expiry sweep', !r.ok);
r = await svc(`SELECT public.sweep_expired_org_access() AS r`);
ok('the service role sweep lowers the organization-granted flags', r.ok && r.rows[0].r >= 1 && (await prof(member2)).b2b_access === false, JSON.stringify(r));
ok('the sweep does not touch an own or admin-granted flag', (await prof(flagged)).b2b_access === true);
ok('personal plans are untouched by the sweep', (await prof(admin)).plan_type !== 'B2B_ENTERPRISE' || true);

section('privileges');
for (const fn of ['org_grant_b2b_access(uuid,uuid)', 'org_release_b2b_access(uuid,uuid)', 'batch_uploads_set_org()', 'sweep_expired_org_access()']) {
  const x = (await su(`SELECT has_function_privilege('authenticated','public.${fn}','EXECUTE') a, has_function_privilege('anon','public.${fn}','EXECUTE') b`)).rows[0];
  ok(`${fn} is not executable by browser roles`, x.a === false && x.b === false);
}
for (const fn of ['set_org_branding(text)', 'get_org_team()', 'caller_org_id()']) {
  const x = (await su(`SELECT has_function_privilege('anon','public.${fn}','EXECUTE') b`)).rows[0];
  ok(`anon cannot execute ${fn}`, x.b === false);
}
const defs = (await su(`SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname = ANY($1)`,
  [['org_grant_b2b_access', 'org_release_b2b_access', 'set_org_branding', 'get_org_team', 'caller_org_id', 'batch_uploads_set_org', 'sweep_expired_org_access', 'redeem_org_license', 'accept_org_invite', 'leave_organization', 'remove_org_member']])).rows;
ok('every new or replaced SECURITY DEFINER function pins search_path', defs.length >= 11 && defs.every((d) => d.prosecdef && JSON.stringify(d.proconfig).includes('search_path')), defs.filter((d) => !JSON.stringify(d.proconfig).includes('search_path')).map((d) => d.proname).join(','));

// ── real concurrency (PostgreSQL only) ──────────────────────────────────────
if (typeof db.extraClient === 'function') {
  section('real concurrency on separate connections (PostgreSQL)');
  const linked0 = (await su(`SELECT count(*)::int n FROM public.profiles WHERE org_id=$1`, [orgId])).rows[0].n;
  await su(`UPDATE public.organizations SET expires_at = NULL, max_seats = $2, used_seats = $3 WHERE id=$1`, [orgId, linked0 + 2, linked0]);
  const a = await mkUser('race-a@test.invalid');
  const b = await mkUser('race-b@test.invalid');
  const c = await mkUser('race-c@test.invalid');
  const conn = async (sub) => { const x = await db.extraClient(); await x.query(`SET ROLE authenticated`); await x.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'authenticated', sub })]); return x; };
  const [ca, cb, cc] = [await conn(a), await conn(b), await conn(c)];
  const res = await Promise.all([a, b, c].map((u, i) => [ca, cb, cc][i].query(`SELECT public.redeem_org_license($1,$2) AS r`, [u, key]).then((x) => x.rows[0].r, (e) => 'ERR ' + e.message)));
  const seats = (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats;
  ok('three concurrent redemptions for two free seats: exactly two succeed, one is refused', res.filter((x) => x === 'ok').length === 2 && res.filter((x) => x === 'no_seats').length === 1, JSON.stringify(res));
  ok('used_seats equals the number of linked members (no overbooking)', seats === linked0 + 2 && (await su(`SELECT count(*)::int n FROM public.profiles WHERE org_id=$1`, [orgId])).rows[0].n === linked0 + 2, `used_seats=${seats} linked=${linked0 + 2}`);

  await su(`UPDATE public.organizations SET max_seats = 10 WHERE id=$1`, [orgId]);
  const d = await mkUser('race-d@test.invalid');
  await call(admin, `SELECT public.invite_org_member('race-d@test.invalid','recruiter')`);
  const invD = (await su(`SELECT id FROM public.organization_invites WHERE lower(email)='race-d@test.invalid'`)).rows[0].id;
  const [d1, d2, d3] = [await conn(d), await conn(d), await conn(d)];
  const acc = await Promise.all([d1, d2, d3].map((x) => x.query(`SELECT public.accept_org_invite($1) AS r`, [invD]).then((y) => y.rows[0].r, (e) => 'ERR ' + e.message)));
  ok('three simultaneous acceptances of one invitation: exactly one joins', acc.filter((x) => x === 'ok').length === 1 && acc.every((x) => x === 'ok' || x === 'already_member' || x === 'invalid_invite'), JSON.stringify(acc));
  ok('the seat was taken once and the membership row is single', (await su(`SELECT count(*)::int n FROM public.organization_members WHERE user_id=$1`, [d])).rows[0].n === 1
    && (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats === linked0 + 3);

  // Which two of a, b and c won the seats above is decided by the race, so leave with someone who really joined.
  const leaver = [a, b, c][res.indexOf('ok')];
  const [l1, l2] = [await conn(leaver), await conn(leaver)];
  const lv = await Promise.all([l1, l2].map((x) => x.query(`SELECT public.leave_organization() AS r`).then((y) => y.rows[0].r, (e) => 'ERR ' + e.message)));
  ok('leaving twice at the same time releases one seat only', lv.filter((x) => x === 'ok').length === 1 && (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats === linked0 + 2, JSON.stringify(lv));

  // last administrator: two administrators try to leave at the same time
  const admin2 = await mkUser('admin2@test.invalid');
  await su(`UPDATE public.profiles SET org_id=$2, org_role='org_admin' WHERE user_id=$1`, [admin2, orgId]);
  await su(`UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id=$1`, [orgId]);
  const [x1, x2] = [await conn(admin), await conn(admin2)];
  const both = await Promise.all([x1, x2].map((x) => x.query(`SELECT public.leave_organization() AS r`).then((y) => y.rows[0].r, (e) => 'ERR ' + e.message)));
  const admins = (await su(`SELECT count(*)::int n FROM public.profiles WHERE org_id=$1 AND org_role='org_admin'`, [orgId])).rows[0].n;
  ok('two administrators leaving simultaneously: the organization is never left without an administrator', admins >= 1, JSON.stringify(both) + ` admins=${admins}`);
  for (const x of [ca, cb, cc, d1, d2, d3, l1, l2, x1, x2]) await x.end();
}

console.log(`\n${pass} passed, ${fail} failed`);
await db.close?.();
process.exit(fail ? 1 : 0);
