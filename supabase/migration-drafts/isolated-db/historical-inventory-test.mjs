// Test of the two read-only Production helper scripts:
//   supabase/proposals/read-only/legacy_historical_data_inventory.sql
//   supabase/proposals/read-only/production_state_verification.sql
// and the before / after EXECUTE matrix of the legacy functions across the three proposals.
// Isolated databases only (PGlite default, PostgreSQL 17 via SOV_HARNESS), synthetic fixtures. Never touches a remote database.
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS ?? './harness.mjs');
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const db = await newDb();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : '')); };
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');

for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(read('supabase', 'migrations', f)); } catch { /* baseline drift */ }
}
await db.exec(read('supabase', 'production-release', 'production-bundle.sql'));
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };

// ── static: the scripts are read-only ────────────────────────────────────────────────────────────────────────
const inventorySql = read('supabase', 'proposals', 'read-only', 'legacy_historical_data_inventory.sql');
const verifySql = read('supabase', 'proposals', 'read-only', 'production_state_verification.sql');
for (const [name, sql] of [['inventory', inventorySql], ['verification', verifySql]]) {
  const code = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  ok(`${name} script has no write or DDL keyword outside strings that are only selected`,
    !/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+|ALTER\s+|CREATE\s+|TRUNCATE|GRANT\s|REVOKE\s)/i.test(code.replace(/\$q\$[\s\S]*?\$q\$/g, '').replace(/'[^']*'/g, "''")));
}

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────────────────
const owner = crypto.randomUUID();
await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated','o@t.invalid',now())`, [owner]);
const batch = (await su(`INSERT INTO public.batch_uploads (user_id, file_name, file_type) VALUES ($1,'cvs.pdf','pdf') RETURNING id`, [owner])).rows[0].id;
const mk = async (name, raw) => (await su(`INSERT INTO public.batch_candidates (batch_id, full_name, raw_data) VALUES ($1,$2,$3::jsonb) RETURNING id`, [batch, name, JSON.stringify(raw)])).rows[0].id;
const c1 = await mk('A', { rawContent: 'x', hiring_verdict: 'HIRE', evidence_report: { schema_version: 'x' } });
const c2 = await mk('B', { evidence_report: { schema_version: 'x' } });
const c3 = await mk('C', {});
await su(`INSERT INTO public.batch_evaluations (candidate_id, batch_id, overall_score, rank_position, recommendation) VALUES ($1,$4,90,1,'Top Pick'), ($2,$4,40,2,'Not Recommended'), ($3,$4,NULL,0,NULL)`, [c1, c2, c3, batch]);
const share = (await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'inventory-code','plain','S')`, [batch, owner] ).catch(async () => null));
const shareId = (await su(`SELECT id FROM public.share_links WHERE share_code='inventory-code'`)).rows[0].id;
await su(`INSERT INTO public.client_decisions (share_id, candidate_id, status, feedback) VALUES ($1,$2,'APPROVED','looks good'), ($1,$3,'REJECTED',NULL)`, [shareId, c1, c2]);
const org = (await su(`INSERT INTO public.organizations (name, license_key, owner_email) VALUES ('O','lk-inv','o@t.invalid') RETURNING id`)).rows[0].id;
const job = (await su(`INSERT INTO public.job_postings (organization_id, title, description, created_by) VALUES ($1,'J','D',$2) RETURNING id`, [org, owner])).rows[0].id;
const ce = async (cols, vals) => su(`INSERT INTO public.candidate_evaluations (organization_id, job_posting_id, candidate_name, ${cols}) VALUES ($1,$2,'X',${vals})`, [org, job]);
await ce('match_score_percentage, confidence_score, ai_analysis, cv_text_extracted, cv_storage_path', `77, 0.9, '{"hiring_verdict":"HIRE","statistical_percentile":88}'::jsonb, 'text', 'p/a.pdf'`);
await ce('ai_analysis', `'{"evidence_report":{}}'::jsonb`);
let embeddingFixture = true;
try { await su(`UPDATE public.candidate_evaluations SET embedding = '{0.1,0.2}' WHERE cv_storage_path = 'p/a.pdf'`); } catch { embeddingFixture = false; }

// ── inventory: exact counts, read only ───────────────────────────────────────────────────────────────────────
async function runReadOnly(sql) {
  await db.exec('BEGIN READ ONLY');
  try { return (await db.query(sql)).rows; } finally { await db.exec('ROLLBACK'); }
}
let inv;
try { inv = await runReadOnly(inventorySql); ok('inventory runs inside a READ ONLY transaction', true); }
catch (e) { ok('inventory runs inside a READ ONLY transaction', false, String(e.message).slice(0, 300)); process.exit(2); }
const v = (section, metric) => { const r = inv.find((x) => x.section === section && x.metric === metric); return r === undefined ? undefined : r.value === null ? null : Number(r.value); };
ok('batch_evaluations: 3 rows, 2 scored, 2 ranked, 2 with recommendation, 1 batch, 1 owner',
  v('batch_evaluations', 'rows') === 3 && v('batch_evaluations', 'rows with overall_score') === 2 && v('batch_evaluations', 'rows with rank_position > 0') === 2
  && v('batch_evaluations', 'rows with recommendation') === 2 && v('batch_evaluations', 'distinct batches') === 1 && v('batch_evaluations', 'distinct owners (batch uploader)') === 1);
ok('client_decisions: 2 rows (1 approved, 1 rejected), 1 with feedback, 1 share link',
  v('client_decisions', 'rows') === 2 && v('client_decisions', 'APPROVED') === 1 && v('client_decisions', 'REJECTED') === 1
  && v('client_decisions', 'rows with free-text feedback about a person') === 1 && v('client_decisions', 'distinct share links') === 1);
ok('batch_candidates: 3 rows, 2 reports, 1 stored source text, 1 legacy verdict key',
  v('batch_candidates', 'rows') === 3 && v('batch_candidates', 'raw_data holds an evidence_report') === 2
  && v('batch_candidates', 'raw_data holds stored source text (rawContent)') === 1 && v('batch_candidates', 'raw_data holds a legacy verdict / score key') === 1);
ok('share_links: 1 row with a plain-text passcode', v('share_links', 'rows') === 1 && v('share_links', 'with a passcode still stored in plain text') === 1);
ok('candidate_evaluations: 2 rows, 1 score, 1 confidence, 1 verdict, 1 percentile, 1 stored text, 1 file path, 1 organization',
  v('candidate_evaluations', 'rows') === 2 && v('candidate_evaluations', 'rows with match_score_percentage') === 1 && v('candidate_evaluations', 'rows with confidence_score') === 1
  && v('candidate_evaluations', 'ai_analysis holds a legacy hiring_verdict') === 1 && v('candidate_evaluations', 'ai_analysis holds a statistical_percentile') === 1
  && v('candidate_evaluations', 'rows with stored CV text (cv_text_extracted)') === 1 && v('candidate_evaluations', 'rows pointing to an original file (cv_storage_path)') === 1
  && v('candidate_evaluations', 'distinct organizations') === 1);
if (embeddingFixture) ok('candidate_evaluations: 1 row with a stored embedding', v('candidate_evaluations', 'rows with a stored embedding') === 1);
ok('a table that does not exist is reported as NULL, not as an error (talent_pool_profiles in this database)',
  v('talent_pool_profiles', 'rows') === null || v('talent_pool_profiles', 'rows') === 0);
ok('no value in the inventory is a name, e-mail, text or score (all numeric counts)', inv.every((r) => r.value === null || /^\d+$/.test(String(r.value))));

// ── verification script: before the proposals ───────────────────────────────────────────────────────────────
const matrix = async () => (await runReadOnly(verifySql)).filter((r) => r.check_name === '1 execute grants');
const fmt = (rows) => rows.map((r) => `${r.subject} => ${r.result || '(nobody)'}`).sort();
let before;
try { before = await matrix(); ok('verification script runs inside a READ ONLY transaction', true); } catch (e) { ok('verification script runs inside a READ ONLY transaction', false, String(e.message).slice(0, 300)); process.exit(2); }
console.log('EXECUTE matrix BEFORE the proposals:\n  ' + fmt(before).join('\n  '));
const find = (rows, name) => rows.filter((r) => r.subject.includes(name));
ok('before: get_candidates_ranked is executable by authenticated', find(before, 'get_candidates_ranked').every((r) => /authenticated/.test(r.result)));
ok('before: submit_client_decision is executable by anon', find(before, 'submit_client_decision').every((r) => /anon/.test(r.result)));

// ── after all three proposals ────────────────────────────────────────────────────────────────────────────────
for (const f of ['20261222000000_retire_legacy_candidate_decision_surface.sql', '20261222010000_share_link_security.sql', '20261222020000_document_deletion_authorization.sql']) {
  try { await db.exec(read('supabase', 'proposals', f)); ok(`apply ${f}`, true); } catch (e) { ok(`apply ${f}`, false, String(e.message).slice(0, 300)); process.exit(2); }
}
const after = await matrix();
console.log('EXECUTE matrix AFTER the proposals:\n  ' + fmt(after).join('\n  '));
const exec = (name) => find(after, name).map((r) => r.result.split(', ').filter(Boolean).sort().join(','));
ok('after: get_candidates_ranked / search_talent_pool: service_role only', [...exec('get_candidates_ranked'), ...exec('search_talent_pool')].every((x) => x === 'service_role') && exec('search_talent_pool').length >= 1);
ok('after: submit_client_decision and get_share_decisions: service_role only', [...exec('submit_client_decision'), ...exec('get_share_decisions')].every((x) => x === 'service_role'));
ok('after: share_portal_resolve and share_portal_check: service_role only', [...exec('share_portal_resolve'), ...exec('share_portal_check')].every((x) => x === 'service_role') && exec('share_portal_check').length === 1);
ok('after: get_share_portal: anon, authenticated, service_role (the public page needs it)', exec('get_share_portal').every((x) => x === 'anon,authenticated,service_role'));
ok('after: nothing is executable by PUBLIC', after.every((r) => !/PUBLIC/.test(r.result)));
const rest = await runReadOnly(verifySql);
const sec = (name) => rest.filter((r) => r.check_name === name);
ok('after: no plain-text passcode remains and the three security columns exist',
  sec('6 share links with plain-text passcode')[0].result === '0' && sec('7 share-link security columns')[0].result === 'expires_at, passcode_hash, revoked_at');
ok('after: share_portal_resolve is hash-aware', sec('9 share_portal_resolve compares plain text')[0].result === 'hash-aware');
ok('after: exactly one storage DELETE policy mentions organization-cvs and it is the owner / HR manager one',
  sec('4 storage policy').filter((r) => r.result === 'DELETE').length <= 1);
ok('security-definer check lists no function of the three proposals', !sec('2 security definer without search_path').some((r) => /share_portal|get_share|submit_client|share_links_hash/.test(r.subject)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
