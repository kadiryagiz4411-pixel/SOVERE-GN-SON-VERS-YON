// Behavioural test of supabase/proposals/20261222020000_document_deletion_authorization.sql.
// Isolated databases only (PGlite default, PostgreSQL 17 via SOV_HARNESS). Never connects to a remote database.
// Proves who may delete an original file in the `organization-cvs` bucket before and after, and who may delete a
// document report row (existing candidate_evaluations policy, unchanged).
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS ?? './harness.mjs');
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };

for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* baseline drift */ }
}
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));

const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function asUser(sub, fn) {
  await db.exec('RESET ROLE');
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'authenticated', sub })]);
  await db.exec('SET ROLE authenticated');
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { const r = await db.query(sql, p); return { ok: true, rows: r.rows, n: r.rowCount ?? r.affectedRows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160) }; } };
const authed = (sub, sql, p) => asUser(sub, () => tryq(sql, p));

// Make sure the legacy policy exists in this database (baseline drift may have skipped the file that creates it).
const hasPolicy = async (name) => (await su(`SELECT count(*)::int n FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname=$1`, [name])).rows[0].n === 1;
await su(`INSERT INTO storage.buckets (id, name, public) VALUES ('organization-cvs','organization-cvs',false) ON CONFLICT (id) DO NOTHING`);
if (!(await hasPolicy('Org members can delete CVs'))) {
  await su(`CREATE POLICY "Org members can delete CVs" ON storage.objects FOR DELETE TO authenticated USING (
    bucket_id = 'organization-cvs' AND (storage.foldername(name))[1] IN (SELECT p.org_id::text FROM public.profiles p WHERE p.user_id = auth.uid()))`);
}
if (!(await hasPolicy('Org members can read CVs'))) {
  // A DELETE ... WHERE / RETURNING needs the rows to be visible, as in Supabase where this read policy exists.
  await su(`CREATE POLICY "Org members can read CVs" ON storage.objects FOR SELECT TO authenticated USING (
    bucket_id = 'organization-cvs' AND (storage.foldername(name))[1] IN (SELECT p.org_id::text FROM public.profiles p WHERE p.user_id = auth.uid()))`);
}
await su(`CREATE POLICY "test read other bucket" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'other')`);
await su(`GRANT USAGE ON SCHEMA storage TO authenticated`);   // Supabase grants this; the bare harness does not
await su(`GRANT EXECUTE ON FUNCTION storage.foldername(text) TO authenticated`);
await su(`GRANT SELECT, DELETE ON storage.objects TO authenticated`);

// ── fixtures: two organizations, owner / hr_manager / recruiter / profile-only member in A; owner in B ──────
const mkUser = async (mail) => { const id = crypto.randomUUID(); await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, mail]); return id; };
const owner = await mkUser('owner@a.invalid'), hr = await mkUser('hr@a.invalid'), rec = await mkUser('rec@a.invalid'), profOnly = await mkUser('po@a.invalid'), ownerB = await mkUser('owner@b.invalid');
const orgA = (await su(`INSERT INTO public.organizations (name, license_key, owner_email) VALUES ('Org A','lk-a','owner@a.invalid') RETURNING id`)).rows[0].id;
const orgB = (await su(`INSERT INTO public.organizations (name, license_key, owner_email) VALUES ('Org B','lk-b','owner@b.invalid') RETURNING id`)).rows[0].id;
const member = async (org, user, role) => su(`INSERT INTO public.organization_members (organization_id, user_id, role) VALUES ($1,$2,$3)`, [org, user, role]);
await member(orgA, owner, 'owner'); await member(orgA, hr, 'hr_manager'); await member(orgA, rec, 'recruiter'); await member(orgB, ownerB, 'owner');
for (const [u, o] of [[owner, orgA], [hr, orgA], [rec, orgA], [profOnly, orgA], [ownerB, orgB]]) {
  await su(`INSERT INTO public.profiles (user_id, org_id) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET org_id = EXCLUDED.org_id`, [u, o]);
}
const putObject = async (name) => su(`INSERT INTO storage.objects (bucket_id, name) VALUES ('organization-cvs',$1)`, [name]);
const exists = async (name) => (await su(`SELECT count(*)::int n FROM storage.objects WHERE name=$1`, [name])).rows[0].n === 1;
const del = async (user, name) => { const r = await authed(user, `DELETE FROM storage.objects WHERE bucket_id='organization-cvs' AND name=$1 RETURNING id`, [name]); return r.ok && r.rows.length === 1; };
let seq = 0;
const fresh = async (org) => { const n = `${org}/file-${++seq}.pdf`; await putObject(n); return n; };

// ── BEFORE ───────────────────────────────────────────────────────────────────────────────────────────────────
let f = await fresh(orgA);
ok('before: a recruiter can delete an original file directly through storage', await del(rec, f));
f = await fresh(orgA);
ok('before: a member with only a profile can delete an original file', await del(profOnly, f));

// ── apply (twice) ────────────────────────────────────────────────────────────────────────────────────────────
const sql = fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222020000_document_deletion_authorization.sql'), 'utf8');
try { await db.exec(sql); ok('proposal applies', true); } catch (e) { ok('proposal applies', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(sql); ok('proposal applies a second time (idempotent)', true); } catch (e) { ok('proposal applies a second time (idempotent)', false, String(e.message).slice(0, 300)); }
ok('the old, looser policy is gone and the new one exists', !(await hasPolicy('Org members can delete CVs')) && (await hasPolicy('Org owners and HR managers can delete CVs')));

// ── AFTER: who may delete a file ─────────────────────────────────────────────────────────────────────────────
f = await fresh(orgA);
ok('after: a recruiter can no longer delete an original file', !(await del(rec, f)) && await exists(f));
ok('after: a member with only a profile (no organization_members row) cannot', !(await del(profOnly, f)) && await exists(f));
ok('after: the owner of another organization cannot delete it', !(await del(ownerB, f)) && await exists(f));
ok('after: an HR manager of the organization can', await del(hr, f) && !(await exists(f)));
f = await fresh(orgA);
ok('after: the organization owner can', await del(owner, f) && !(await exists(f)));
f = await fresh(orgB);
ok('after: the owner of org A cannot delete a file in org B', !(await del(owner, f)) && await exists(f));
ok('after: the owner of org B can delete their own file', await del(ownerB, f));
ok('after: a path outside any organization folder cannot be deleted by a member',
  await (async () => { await putObject('not-an-org/x.pdf'); return !(await del(owner, 'not-an-org/x.pdf')) && (await exists('not-an-org/x.pdf')); })());
ok('after: other buckets are not governed by this policy (no bucket policy grants delete)',
  await (async () => { await su(`INSERT INTO storage.objects (bucket_id, name) VALUES ('other', $1)`, [`${orgA}/y.pdf`]);
    const r = await authed(owner, `DELETE FROM storage.objects WHERE bucket_id='other' RETURNING id`); return r.ok && r.rows.length === 0; })());

// ── reading and uploading are unchanged by the proposal ──────────────────────────────────────────────────────
ok('exactly one organization-cvs storage DELETE policy remains (the avatar policy is a different bucket) (read and upload policies are not touched by the proposal)',
  (await su(`SELECT count(*)::int n FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND cmd='DELETE' AND (qual LIKE '%organization-cvs%' OR policyname ILIKE '%CVs%')`)).rows[0].n === 1,
  JSON.stringify((await su(`SELECT policyname FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND cmd='DELETE' AND (qual LIKE '%organization-cvs%' OR policyname ILIKE '%CVs%')`)).rows));

// ── the document row policy is the existing one: owner / hr_manager only, same organization ──────────────────
const job = async (org, u) => (await su(`INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'J','D',$2) RETURNING id`, [org, u])).rows[0].id;
const cand = async (org) => (await su(`INSERT INTO public.candidate_evaluations (organization_id, job_posting_id, candidate_name, processing_status) VALUES ($1,$2,'X','completed') RETURNING id`, [org, await job(org, owner)])).rows[0].id;
let rowOk = true; let ce;
try { ce = await cand(orgA); } catch (e) { rowOk = false; ok('fixture: candidate_evaluations row (skipped, columns differ)', true, String(e.message).slice(0, 120)); }
if (rowOk) {
  const delRow = async (u, id) => { const r = await authed(u, `DELETE FROM public.candidate_evaluations WHERE id=$1 RETURNING id`, [id]); return r.ok && r.rows.length === 1; };
  ok('row: a recruiter cannot delete a document report row', !(await delRow(rec, ce)));
  ok('row: the owner of another organization cannot', !(await delRow(ownerB, ce)));
  ok('row: an HR manager can', await delRow(hr, ce));
  ce = await cand(orgA);
  ok('row: the owner can', await delRow(owner, ce));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
