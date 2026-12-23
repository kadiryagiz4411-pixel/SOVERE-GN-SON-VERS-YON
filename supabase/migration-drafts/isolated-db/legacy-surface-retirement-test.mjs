// Behavioural test of 20261222000000_retire_legacy_candidate_decision_surface.sql (draft S15).
// Proves, on an isolated database built from the production bundle, that after the draft:
//   - no browser role can call the ranked-candidates function or the vector search,
//   - nobody can record an approve / reject decision through a share link,
//   - a share link still shows the documents and their evidence reports, in upload order, and nothing else
//     (no stored score, rank, recommendation, decision or source text),
//   - historical rows are untouched.
// Works with both harnesses (PGlite default, PostgreSQL 17 via SOV_HARNESS). Isolated databases only; no remote database.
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
async function as(role, sub, fn) {
  await db.exec('RESET ROLE');
  const claims = JSON.stringify(role === 'anon' ? { role: 'anon' } : role === 'service_role' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { const r = await db.query(sql, p); return { ok: true, rows: r.rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 200), code: e.code }; } };
const anon = (sql, p) => as('anon', null, () => tryq(sql, p));
const authed = (sub, sql, p) => as('authenticated', sub, () => tryq(sql, p));
const svc = (sql, p) => as('service_role', null, () => tryq(sql, p));

// ── fixtures: one owner, one shared batch with a legacy score row and a legacy decision ─────────────────────
const owner = crypto.randomUUID();
await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [owner, 'owner@t.invalid']);
const batch = (await su(`INSERT INTO public.batch_uploads (user_id, file_name, file_type) VALUES ($1,'cvs.pdf','pdf') RETURNING id`, [owner])).rows[0].id;
const report = { schema_version: 'x', requirements: [], notice: 'document report' };
const mk = async (name, raw) => (await su(`INSERT INTO public.batch_candidates (batch_id, full_name, email, raw_data) VALUES ($1,$2,$3,$4::jsonb) RETURNING id`, [batch, name, `${name.toLowerCase()}@c.invalid`, JSON.stringify(raw)])).rows[0].id;
const c1 = await mk('Alpha', { rawContent: 'SECRET SOURCE TEXT ALPHA', evidence_report: report, hiring_verdict: 'HIRE' });
const c2 = await mk('Beta', { rawContent: 'SECRET SOURCE TEXT BETA' });
await su(`INSERT INTO public.batch_evaluations (candidate_id, batch_id, overall_score, rank_position, recommendation) VALUES ($1,$2,95,1,'Top Pick'), ($3,$2,12,2,'Not Recommended')`, [c1, batch, c2]);
const share = (await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'legacy-code-1','pw-1','Shared') RETURNING id`, [batch, owner])).rows[0].id;
await su(`INSERT INTO public.client_decisions (share_id, candidate_id, status) VALUES ($1,$2,'APPROVED')`, [share, c1]);
const before = {
  evals: (await su(`SELECT count(*)::int n FROM public.batch_evaluations`)).rows[0].n,
  decisions: (await su(`SELECT count(*)::int n FROM public.client_decisions`)).rows[0].n,
  cands: (await su(`SELECT count(*)::int n FROM public.batch_candidates`)).rows[0].n,
};

// ── BEFORE: the legacy surface is reachable (documents why the draft exists) ─────────────────────────────────
let r = await anon(`SELECT public.get_share_portal('legacy-code-1','pw-1') AS r`);
ok('before: a share visitor receives stored scores, ranks and recommendations',
  r.ok && r.rows[0].r.evaluations.length === 2 && r.rows[0].r.evaluations.some((e) => e.recommendation === 'Top Pick'));
r = await anon(`SELECT public.submit_client_decision('legacy-code-1','pw-1',$1,'REJECTED','no') AS r`, [c2]);
ok('before: an anonymous visitor can record a REJECTED decision about a person', r.ok && r.rows[0].r === true);
await su(`DELETE FROM public.client_decisions WHERE candidate_id = $1`, [c2]);
const execBefore = (await su(`SELECT has_function_privilege('authenticated', 'public.get_candidates_ranked(uuid,uuid)', 'EXECUTE') AS e`)).rows[0].e;
ok('before: an authenticated session may execute the ranked-candidates function', execBefore === true);

// ── apply the draft (twice: it must be re-runnable) ──────────────────────────────────────────────────────────
const sql = fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222000000_retire_legacy_candidate_decision_surface.sql'), 'utf8');
try { await db.exec(sql); ok('S15 applies on the production bundle', true); } catch (e) { ok('S15 applies on the production bundle', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(sql); ok('S15 applies a second time', true); } catch (e) { ok('S15 applies a second time', false, String(e.message).slice(0, 300)); }

// ── AFTER ────────────────────────────────────────────────────────────────────────────────────────────────────
for (const sig of ['public.get_candidates_ranked(uuid,uuid)']) {
  for (const role of ['anon', 'authenticated']) {
    const e = (await su(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS e`, [role, sig])).rows[0].e;
    ok(`${role} cannot execute ${sig}`, e === false);
  }
  const e = (await su(`SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS e`, [sig])).rows[0].e;
  ok(`service_role keeps execute on ${sig}`, e === true);
}
const search = (await su(`SELECT p.oid::regprocedure::text AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='search_talent_pool'`)).rows;
ok('search_talent_pool exists (history is not dropped)', search.length >= 1);
for (const { sig } of search) {
  const a = (await su(`SELECT has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS e`, [sig])).rows[0].e;
  const n = (await su(`SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS e`, [sig])).rows[0].e;
  ok(`no browser role can execute ${sig}`, a === false && n === false);
}
r = await authed(owner, `SELECT * FROM public.get_candidates_ranked($1, $2)`, [batch, owner]);
ok('an authenticated caller is refused by the ranked-candidates function', !r.ok && /permission denied/i.test(r.err), r.err);

r = await anon(`SELECT public.submit_client_decision('legacy-code-1','pw-1',$1,'REJECTED','no') AS r`, [c2]);
ok('an anonymous visitor can no longer record a decision', !r.ok, r.err);
r = await authed(owner, `SELECT public.submit_client_decision('legacy-code-1','pw-1',$1,'APPROVED','x') AS r`, [c2]);
ok('an authenticated caller can no longer record a decision', !r.ok, r.err);
r = await svc(`SELECT public.submit_client_decision('legacy-code-1','pw-1',$1,'APPROVED','x') AS r`, [c2]);
ok('even service_role gets the DECISIONS_RETIRED refusal, nothing is written', !r.ok && /DECISIONS_RETIRED/.test(r.err), r.err);
ok('no decision row was added', (await su(`SELECT count(*)::int n FROM public.client_decisions`)).rows[0].n === before.decisions);

r = await anon(`SELECT public.get_share_decisions('legacy-code-1','pw-1') AS r`);
ok('the decisions list is closed to browsers', !r.ok, r.err);
r = await svc(`SELECT public.get_share_decisions('legacy-code-1','pw-1') AS r`);
ok('and returns nothing even to the service role', r.ok && Array.isArray(r.rows[0].r) && r.rows[0].r.length === 0);

r = await anon(`SELECT public.get_share_portal('legacy-code-1', NULL) AS r`);
ok('portal without passcode is still locked', r.ok && r.rows[0].r.locked === true && !('candidates' in r.rows[0].r));
r = await anon(`SELECT public.get_share_portal('legacy-code-1','wrong') AS r`);
ok('portal with a wrong passcode is still locked', r.ok && r.rows[0].r.locked === true);
r = await anon(`SELECT public.get_share_portal('nope-nope','x') AS r`);
ok('portal for an unknown code is still null', r.ok && r.rows[0].r === null);

r = await anon(`SELECT public.get_share_portal('legacy-code-1','pw-1') AS r`);
const p = r.rows[0]?.r;
ok('portal with the right passcode still works', r.ok && p && p.locked === false && p.candidates.length === 2);
ok('it returns no stored scores, ranks or recommendations', Array.isArray(p?.evaluations) && p.evaluations.length === 0);
ok('it returns no recorded decisions', Array.isArray(p?.decisions) && p.decisions.length === 0);
const text = JSON.stringify(p);
ok('no stored source text, legacy verdict, score or recommendation appears anywhere in the payload',
  !/SECRET SOURCE TEXT|hiring_verdict|HIRE|overall_score|rank_position|Top Pick|Not Recommended|"rawContent"/.test(text), text.slice(0, 200));
const alpha = p?.candidates.find((c) => c.full_name === 'Alpha');
const beta = p?.candidates.find((c) => c.full_name === 'Beta');
ok('the evidence report is still delivered, and it is the only thing left in raw_data',
  Object.keys(alpha?.raw_data ?? {}).join(',') === 'evidence_report'
  && alpha.raw_data.evidence_report.notice === report.notice
  && alpha.raw_data.evidence_report.schema_version === report.schema_version);
ok('a document without a report gets an empty raw_data', beta && Object.keys(beta.raw_data).length === 0);
ok('documents come in upload order, not by any stored score', p?.candidates.map((c) => c.full_name).join(',') === 'Alpha,Beta');
// order must not follow the legacy score: swap the scores and compare
await su(`UPDATE public.batch_evaluations SET overall_score = CASE WHEN candidate_id = $1 THEN 1 ELSE 99 END`, [c1]);
r = await anon(`SELECT public.get_share_portal('legacy-code-1','pw-1') AS r`);
ok('changing the stored scores does not change the order', r.rows[0].r.candidates.map((c) => c.full_name).join(',') === 'Alpha,Beta');

// ── history is untouched ─────────────────────────────────────────────────────────────────────────────────────
const after = {
  evals: (await su(`SELECT count(*)::int n FROM public.batch_evaluations`)).rows[0].n,
  decisions: (await su(`SELECT count(*)::int n FROM public.client_decisions`)).rows[0].n,
  cands: (await su(`SELECT count(*)::int n FROM public.batch_candidates`)).rows[0].n,
};
ok('historical rows are untouched', JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before, after }));
const raw = (await su(`SELECT raw_data FROM public.batch_candidates WHERE id=$1`, [c1])).rows[0].raw_data;
ok('stored raw_data is not rewritten', raw.rawContent === 'SECRET SOURCE TEXT ALPHA' && raw.hiring_verdict === 'HIRE');

console.log(`\n${pass} passed, ${fail} failed`);
if (db.close) await db.close();
process.exitCode = fail ? 1 : 0;
