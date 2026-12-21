// Behavioural test of 20261221030000_organization_self_service.sql (draft H2). Isolated in-memory PGlite only.
// Baseline = repo migrations older than 20261218, then production-bundle.sql (S0-S13), then the H2 draft,
// then the draft a SECOND time (re-run safety). Run from a scratch directory (see README.md).
// SOV_HARNESS (a file URL) selects the PostgreSQL 17 harness; the default is the in-memory PGlite one.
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
const h2 = fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221030000_organization_self_service.sql'), 'utf8');
try { await db.exec(h2); ok('H2 applies on top of the S0-S13 bundle', true); } catch (e) { ok('H2 applies on top of the S0-S13 bundle', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(h2); ok('H2 can be applied a second time (re-run safe)', true); } catch (e) { ok('H2 can be applied a second time (re-run safe)', false, String(e.message).slice(0, 300)); }

const uid = () => crypto.randomUUID();
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 140) }; } };
async function mkUser(email, { verified = true } = {}) {
  const id = uid();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,${verified ? 'now()' : 'NULL'})`, [id, email]);
  return id;
}
const prof = async (id) => (await su(`SELECT * FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
const call = (sub, sql, p) => as('authenticated', sub, () => tryq(sql, p));

const free = await mkUser('free@test.invalid');
const biz = await mkUser('biz@test.invalid');
const paused = await mkUser('paused@test.invalid');
const invitee = await mkUser('invitee@test.invalid');
const unverified = await mkUser('unverified@test.invalid', { verified: false });
const outsider = await mkUser('outsider@test.invalid');
const keyUser = await mkUser('keyuser@test.invalid');
await su(`UPDATE public.profiles SET b2b_subscription_status='active' WHERE user_id=$1`, [biz]);
await su(`UPDATE public.profiles SET b2b_subscription_status='active', subscription_status='past_due' WHERE user_id=$1`, [paused]);

// ── creation ────────────────────────────────────────────────────────────────
let r = await call(free, `SELECT public.create_organization('Free Co') AS r`);
ok('a free user cannot create an organization (not_entitled)', r.ok && r.rows[0].r.code === 'not_entitled', JSON.stringify(r.rows?.[0]?.r));
r = await call(paused, `SELECT public.create_organization('Late Co') AS r`);
ok('a past_due account cannot create an organization', r.ok && r.rows[0].r.code === 'not_entitled');
r = await call(biz, `SELECT public.create_organization('x') AS r`);
ok('a one character name is rejected', r.ok && r.rows[0].r.code === 'invalid_name');
r = await as('anon', null, () => tryq(`SELECT public.create_organization('Anon Co')`));
ok('anon cannot call create_organization', !r.ok);
r = await call(biz, `SELECT public.create_organization('Biz Co') AS r`);
const created = r.rows?.[0]?.r;
ok('an entitled user creates an organization', r.ok && created.ok === true && !!created.organization_id && /^SOV-/.test(created.license_key), JSON.stringify(created && { ...created, license_key: '***' }));
const orgId = created?.organization_id;
const bp = await prof(biz);
ok('the creator is linked and becomes org_admin', bp.org_id === orgId && bp.org_role === 'org_admin');
let m = await su(`SELECT role FROM public.organization_members WHERE organization_id=$1 AND user_id=$2`, [orgId, biz]);
ok('the creator has an organization_members owner row (created atomically)', m.rows[0]?.role === 'owner');
const org = (await su(`SELECT used_seats, max_seats, owner_email FROM public.organizations WHERE id=$1`, [orgId])).rows[0];
ok('the new organization has 1 used seat and the creator e-mail', org.used_seats === 1 && org.owner_email === 'biz@test.invalid');
r = await call(biz, `SELECT public.create_organization('Second Co') AS r`);
ok('a second organization is refused (already_member)', r.ok && r.rows[0].r.code === 'already_member');
ok('no duplicate organization row was created', (await su(`SELECT count(*)::int n FROM public.organizations WHERE owner_email='biz@test.invalid'`)).rows[0].n === 1);

// ── summary + license key privacy ───────────────────────────────────────────
r = await call(biz, `SELECT public.get_my_organization() AS o`);
ok('an admin sees the license key', r.ok && r.rows[0].o.role === 'admin' && !!r.rows[0].o.license_key);
const licenseKey = r.rows?.[0]?.o?.license_key;

// ── license redemption keeps organization_members in sync ───────────────────
r = await call(keyUser, `SELECT public.redeem_org_license($1, $2) AS r`, [keyUser, licenseKey]);
ok('a user redeems a valid license for themselves', r.ok && r.rows[0].r === 'ok', JSON.stringify(r.rows?.[0]));
m = await su(`SELECT role FROM public.organization_members WHERE organization_id=$1 AND user_id=$2`, [orgId, keyUser]);
ok('redemption created the organization_members row (recruiter)', m.rows[0]?.role === 'recruiter');
r = await call(keyUser, `SELECT public.get_my_organization() AS o`);
ok('a member sees the organization but NOT the license key', r.ok && r.rows[0].o.role === 'member' && r.rows[0].o.license_key === null);
r = await call(keyUser, `SELECT public.redeem_org_license($1, $2) AS r`, [keyUser, licenseKey]);
ok('a second redemption is refused', r.ok && r.rows[0].r === 'already_member');
r = await call(outsider, `SELECT public.redeem_org_license($1, $2) AS r`, [keyUser, licenseKey]);
ok('redeeming on behalf of another user is refused', !r.ok);

// ── invitations ─────────────────────────────────────────────────────────────
r = await call(keyUser, `SELECT public.invite_org_member('invitee@test.invalid','recruiter') AS r`);
ok('a plain member cannot invite (forbidden)', r.ok && r.rows[0].r.code === 'forbidden');
r = await call(biz, `SELECT public.invite_org_member('not-an-email','recruiter') AS r`);
ok('an invalid e-mail is rejected', r.ok && r.rows[0].r.code === 'invalid_email');
r = await call(biz, `SELECT public.invite_org_member('invitee@test.invalid','owner') AS r`);
ok('a role outside the CHECK constraint (owner) cannot be invited', r.ok && r.rows[0].r.code === 'invalid_role');
r = await call(biz, `SELECT public.invite_org_member('invitee@test.invalid','hr_manager') AS r`);
ok('an admin stores an invitation', r.ok && r.rows[0].r.code === 'invited');
r = await call(biz, `SELECT public.invite_org_member('keyuser@test.invalid','recruiter') AS r`);
ok('inviting an existing member is refused', r.ok && r.rows[0].r.code === 'already_member');
await call(biz, `SELECT public.invite_org_member('unverified@test.invalid','recruiter') AS r`);
await call(biz, `SELECT public.invite_org_member('invitee@test.invalid','hr_manager') AS r`);
ok('re-inviting the same address does not create a second row', (await su(`SELECT count(*)::int n FROM public.organization_invites WHERE organization_id=$1 AND lower(email)='invitee@test.invalid'`, [orgId])).rows[0].n === 1);
r = await call(biz, `SELECT * FROM public.list_org_invites()`);
ok('the admin lists pending invitations', r.ok && r.rows.length === 2);
r = await call(keyUser, `SELECT * FROM public.list_org_invites()`);
ok('a member lists nothing', r.ok && r.rows.length === 0);
const directInvites = await call(keyUser, `SELECT * FROM public.organization_invites`);
ok('a member cannot read the invitations table directly', !directInvites.ok || directInvites.rows.length === 0);

r = await call(unverified, `SELECT * FROM public.get_my_org_invites()`);
ok('an unverified e-mail sees no invitations', r.ok && r.rows.length === 0);
const unvInvite = (await su(`SELECT id FROM public.organization_invites WHERE lower(email)='unverified@test.invalid'`)).rows[0].id;
r = await call(unverified, `SELECT public.accept_org_invite($1) AS r`, [unvInvite]);
ok('an unverified e-mail cannot accept', r.ok && r.rows[0].r === 'invalid_invite');
const inv = (await call(invitee, `SELECT * FROM public.get_my_org_invites()`)).rows ?? [];
ok('the invited, verified user sees exactly their invitation', inv.length === 1 && inv[0].organization_name === 'Biz Co' && inv[0].role === 'hr_manager');
r = await call(outsider, `SELECT public.accept_org_invite($1) AS r`, [inv[0].id]);
ok('another user cannot accept someone else\'s invitation', r.ok && r.rows[0].r === 'invalid_invite');
r = await call(invitee, `SELECT public.accept_org_invite($1) AS r`, [inv[0].id]);
ok('the invited user accepts', r.ok && r.rows[0].r === 'ok');
const ip = await prof(invitee);
ok('acceptance links the profile as a plain member (never admin)', ip.org_id === orgId && ip.org_role === 'user');
m = await su(`SELECT role FROM public.organization_members WHERE organization_id=$1 AND user_id=$2`, [orgId, invitee]);
ok('the invited role (hr_manager) is kept in organization_members', m.rows[0]?.role === 'hr_manager');
r = await call(invitee, `SELECT public.accept_org_invite($1) AS r`, [inv[0].id]);
ok('an invitation cannot be accepted twice', r.ok && r.rows[0].r !== 'ok');
ok('seats are counted (owner + license member + invitee = 3)', (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats === 3);

// ── job postings now work for the admin through RLS, not for others ─────────
r = await call(biz, `INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'Dev','Build things',$2) RETURNING id`, [orgId, biz]);
ok('the admin can create a job posting (needs the organization_members row)', r.ok, r.err);
r = await call(invitee, `INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'Dev2','x',$2) RETURNING id`, [orgId, invitee]);
ok('an hr_manager member can create a job posting', r.ok, r.err);
r = await call(keyUser, `INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'Dev3','x',$2) RETURNING id`, [orgId, keyUser]);
ok('a plain recruiter cannot create a job posting', !r.ok);
r = await call(outsider, `SELECT id FROM public.job_postings`);
ok('an outsider sees no job postings of the organization', r.ok && r.rows.length === 0);
r = await call(outsider, `INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'Evil','x',$2)`, [orgId, outsider]);
ok('an outsider cannot create a job posting for the organization', !r.ok);
r = await call(outsider, `SELECT public.get_my_organization() AS o`);
ok('an outsider has no organization', r.ok && r.rows[0].o === null);
r = await call(outsider, `SELECT public.revoke_org_invite($1) AS r`, [unvInvite]);
ok('an outsider cannot revoke invitations', r.ok && r.rows[0].r === false);

// ── revoke, removal and privilege escalation ────────────────────────────────
r = await call(biz, `SELECT public.revoke_org_invite($1) AS r`, [unvInvite]);
ok('the admin revokes a pending invitation', r.ok && r.rows[0].r === true);
r = await call(unverified, `SELECT public.accept_org_invite($1) AS r`, [unvInvite]);
ok('a revoked invitation cannot be accepted', r.ok && r.rows[0].r === 'invalid_invite');
r = await call(keyUser, `UPDATE public.profiles SET org_role='org_admin' WHERE user_id=$1`, [keyUser]);
ok('a member cannot make themselves admin through the profile (guard keeps the old value)', (await prof(keyUser)).org_role === 'user');
r = await call(keyUser, `UPDATE public.organization_members SET role='owner' WHERE user_id=$1`, [keyUser]);
ok('a member cannot raise their own organization_members role', (await su(`SELECT role FROM public.organization_members WHERE user_id=$1 AND organization_id=$2`, [keyUser, orgId])).rows[0].role === 'recruiter');
r = await call(biz, `SELECT public.remove_org_member($1,$2) AS r`, [biz, keyUser]);
ok('the admin removes a member', r.ok && r.rows[0].r === true, r.err);
m = await su(`SELECT 1 FROM public.organization_members WHERE organization_id=$1 AND user_id=$2`, [orgId, keyUser]);
ok('removal also deletes the organization_members row', m.rows.length === 0);
ok('removal releases the seat', (await su(`SELECT used_seats FROM public.organizations WHERE id=$1`, [orgId])).rows[0].used_seats === 2);

// ── minimal privileges ──────────────────────────────────────────────────────
for (const fn of ['create_organization(text)', 'get_my_organization()', 'invite_org_member(text,text)', 'accept_org_invite(uuid)', 'get_my_org_invites()', 'list_org_invites()', 'revoke_org_invite(uuid)', 'b2b_caller_entitled()']) {
  const x = (await su(`SELECT has_function_privilege('anon', '${fn}', 'EXECUTE') a, has_function_privilege('authenticated','${fn}','EXECUTE') u`)).rows[0];
  ok(`anon cannot execute ${fn}`, x.a === false);
}
const trg = (await su(`SELECT has_function_privilege('authenticated','public.sync_org_member_from_profile()','EXECUTE') u`)).rows[0];
ok('the sync trigger function is not callable by browser roles', trg.u === false);


// ── expiry, leaving, role changes ───────────────────────────────────────────
const late = await mkUser('late@test.invalid');
await call(biz, `SELECT public.invite_org_member('late@test.invalid','recruiter') AS r`);
const lateInv = (await su(`SELECT id FROM public.organization_invites WHERE lower(email)='late@test.invalid'`)).rows[0].id;
await su(`UPDATE public.organization_invites SET expires_at = now() - interval '1 day' WHERE id=$1`, [lateInv]);
r = await call(late, `SELECT * FROM public.get_my_org_invites()`);
ok('an expired invitation is not offered', r.ok && r.rows.length === 0);
r = await call(late, `SELECT public.accept_org_invite($1) AS r`, [lateInv]);
ok('an expired invitation cannot be accepted', r.ok && r.rows[0].r === 'invalid_invite');
r = await call(biz, `SELECT public.set_org_member_role($1,'recruiter') AS r`, [invitee]);
ok('the admin changes a member role', r.ok && r.rows[0].r === 'ok');
ok('the role change is stored', (await su(`SELECT role FROM public.organization_members WHERE user_id=$1 AND organization_id=$2`, [invitee, orgId])).rows[0].role === 'recruiter');
r = await call(invitee, `SELECT public.set_org_member_role($1,'hr_manager') AS r`, [invitee]);
ok('a member cannot change roles (forbidden)', r.ok && r.rows[0].r === 'forbidden');
r = await call(biz, `SELECT public.set_org_member_role($1,'recruiter') AS r`, [biz]);
ok('an administrator cannot be demoted through this function', r.ok && r.rows[0].r === 'not_found');
r = await call(biz, `SELECT public.set_org_member_role($1,'owner') AS r`, [invitee]);
ok('the owner role cannot be assigned', r.ok && r.rows[0].r === 'invalid_role');
r = await call(biz, `SELECT public.leave_organization() AS r`);
ok('the last administrator cannot leave', r.ok && r.rows[0].r === 'last_admin');
r = await call(invitee, `SELECT public.leave_organization() AS r`);
ok('a member can leave', r.ok && r.rows[0].r === 'ok');
const lp = await prof(invitee);
ok('leaving clears the organization link and the organization-granted plan', lp.org_id === null && lp.org_role === 'user' && String(lp.plan_type).toUpperCase() === 'FREE');
ok('leaving removes the organization_members row', (await su(`SELECT 1 FROM public.organization_members WHERE user_id=$1`, [invitee])).rows.length === 0);
r = await call(outsider, `SELECT public.leave_organization() AS r`);
ok('a user without an organization cannot "leave"', r.ok && r.rows[0].r === 'not_member');
for (const fn of ['leave_organization()', 'set_org_member_role(uuid,text)']) {
  const x = (await su(`SELECT has_function_privilege('anon', '${fn}', 'EXECUTE') a`)).rows[0];
  ok(`anon cannot execute ${fn}`, x.a === false);
}

// Column-level privacy of the license key
r = await call(biz, `SELECT license_key FROM public.organizations WHERE id=$1`, [orgId]);
ok('a direct SELECT of license_key is denied (RPC only)', !r.ok);
r = await call(biz, `SELECT id, name, max_seats FROM public.organizations WHERE id=$1`, [orgId]);
ok('other organization columns stay readable to members', r.ok && r.rows.length === 1);
r = await call(biz, `SELECT public.get_my_organization() AS o`);
ok('the admin still receives the license key through get_my_organization', r.ok && JSON.stringify(r.rows[0].o).includes('SOV-'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
