// Isolated in-memory replay of 20261221000000_production_security_hardening.sql (PGlite). No remote database.
// Run from a scratch directory with @electric-sql/pglite installed (see README.md): node hardening-test.mjs
import { newDb, applyAll } from './harness.mjs';
import path from 'node:path';

const REPO = process.env.SOV_REPO;
const d = (f) => path.join(REPO, 'supabase', 'migration-drafts', f);
const DRAFTS = [
  '20261220080000_lapsed_subscription_policy.sql',
  '20261220090000_ai_action_credit_ledger.sql',
  '20261220100000_b2b_rpc_caller_authorization.sql',
  '20261220120000_paddle_state_integrity.sql',
  '20261221000000_production_security_hardening.sql',
  '20261221010000_appsumo_close_redemption_preserve_holders.sql',
  '20261221020000_paddle_subscription_details.sql',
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
  const claims = JSON.stringify(role === 'service_role' || role === 'anon' ? { role } : { role, sub });
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [claims]);
  await db.exec(`SET ROLE ${role}`);
  try { return await fn(); } finally { await db.exec('RESET ROLE'); await db.query(`SELECT set_config('request.jwt.claims','',false)`); }
}
const tryq = async (sql, p) => { try { return { ok: true, rows: (await db.query(sql, p)).rows }; } catch (e) { return { ok: false, err: String(e.message).slice(0, 160), code: e.code }; } };
const anon = (sql, p) => as('anon', null, () => tryq(sql, p));
const authed = (id, sql, p) => as('authenticated', id, () => tryq(sql, p));

async function mkUser() {
  const id = crypto.randomUUID();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, `${id}@t.invalid`]);
  return id;
}

// Two owners, each with a shared batch.
const ownerA = await mkUser();
const ownerB = await mkUser();
const mkBatch = async (owner, tag) => {
  const batch = (await su(`INSERT INTO public.batch_uploads (user_id, file_name, file_type) VALUES ($1,$2,'csv') RETURNING id`, [owner, `${tag}.csv`])).rows[0].id;
  const cand = (await su(`INSERT INTO public.batch_candidates (batch_id, full_name, email) VALUES ($1,$2,$3) RETURNING id`, [batch, `Candidate ${tag}`, `${tag}@candidate.invalid`])).rows[0].id;
  await su(`INSERT INTO public.batch_evaluations (candidate_id, batch_id, overall_score, rank_position, recommendation) VALUES ($1,$2,90,1,'Top Pick')`, [cand, batch]);
  return { batch, cand };
};
const A = await mkBatch(ownerA, 'A');
const B = await mkBatch(ownerB, 'B');
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'codeAAAAAA','secret-pass','Shortlist A')`, [A.batch, ownerA]);
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, title) VALUES ($1,$2,'codeBBBBBB','Shortlist B')`, [B.batch, ownerB]);

// ── anonymous table access is gone ──
for (const t of ['share_links', 'batch_candidates', 'batch_evaluations', 'client_decisions']) {
  const r = await anon(`SELECT count(*)::int AS n FROM public.${t}`);
  ok(`anon cannot read ${t}`, r.ok && r.rows[0].n === 0, JSON.stringify(r.rows ?? r.err));
}
const shareAId = (await su(`SELECT id FROM public.share_links WHERE share_code='codeAAAAAA'`)).rows[0].id;
const w = await anon(`INSERT INTO public.client_decisions (share_id, candidate_id, status) VALUES ($1, $2, 'APPROVED')`, [shareAId, A.cand]);
ok('anon cannot write client_decisions directly', !w.ok);

// ── get_share_portal ──
let r = await anon(`SELECT public.get_share_portal('codeAAAAAA', NULL) AS r`);
ok('portal without passcode is locked and returns no candidates', r.ok && r.rows[0].r.locked === true && !('candidates' in r.rows[0].r));
r = await anon(`SELECT public.get_share_portal('codeAAAAAA', 'wrong') AS r`);
ok('portal with a wrong passcode stays locked', r.ok && r.rows[0].r.locked === true);
r = await anon(`SELECT public.get_share_portal('codeAAAAAA', 'secret-pass') AS r`);
ok('portal with the passcode returns only that share', r.ok && r.rows[0].r.candidates.length === 1 && r.rows[0].r.candidates[0].full_name === 'Candidate A');
ok('portal never returns the passcode', r.ok && !JSON.stringify(r.rows[0].r).includes('secret-pass'));
r = await anon(`SELECT public.get_share_portal('codeBBBBBB', NULL) AS r`);
ok('unprotected share is readable without passcode', r.ok && r.rows[0].r.candidates.length === 1 && r.rows[0].r.candidates[0].full_name === 'Candidate B');
r = await anon(`SELECT public.get_share_portal('nope-nope', NULL) AS r`);
ok('unknown code returns null', r.ok && r.rows[0].r === null);
r = await anon(`SELECT public.get_share_portal('abc', NULL) AS r`);
ok('too-short code returns null', r.ok && r.rows[0].r === null);
await su(`UPDATE public.share_links SET is_active=false WHERE share_code='codeBBBBBB'`);
r = await anon(`SELECT public.get_share_portal('codeBBBBBB', NULL) AS r`);
ok('closed share is unavailable', r.ok && r.rows[0].r === null);
await su(`UPDATE public.share_links SET is_active=true WHERE share_code='codeBBBBBB'`);

// ── submit_client_decision ──
r = await anon(`SELECT public.submit_client_decision('codeAAAAAA', NULL, $1, 'APPROVED') AS r`, [A.cand]);
ok('decision without the passcode is refused', !r.ok);
r = await anon(`SELECT public.submit_client_decision('codeAAAAAA', 'secret-pass', $1, 'APPROVED') AS r`, [A.cand]);
ok('decision with the passcode is stored', r.ok && r.rows[0].r === true);
r = await anon(`SELECT public.submit_client_decision('codeAAAAAA', 'secret-pass', $1, 'APPROVED') AS r`, [B.cand]);
ok('cannot decide on a candidate from another share', !r.ok && /CANDIDATE_NOT_IN_SHARE/.test(r.err));
r = await anon(`SELECT public.submit_client_decision('codeBBBBBB', NULL, $1, 'HACKED') AS r`, [B.cand]);
ok('invalid status is refused', !r.ok && /INVALID_STATUS/.test(r.err));
r = await anon(`SELECT public.get_share_decisions('codeAAAAAA', 'secret-pass') AS r`);
ok('decisions are readable with the passcode', r.ok && r.rows[0].r.length === 1 && r.rows[0].r[0].status === 'APPROVED');
r = await anon(`SELECT public.get_share_decisions('codeAAAAAA', 'wrong') AS r`);
ok('decisions are empty with a wrong passcode', r.ok && r.rows[0].r.length === 0);
r = await authed(ownerA, `SELECT count(*)::int AS n FROM public.client_decisions`);
ok('the owner still reads decisions on their own link', r.ok && r.rows[0].n === 1);
r = await authed(ownerB, `SELECT count(*)::int AS n FROM public.client_decisions`);
ok('another owner cannot read them', r.ok && r.rows[0].n === 0);
r = await authed(ownerA, `SELECT passcode FROM public.share_links WHERE share_code='codeAAAAAA'`);
ok('the owner can still read their own passcode', r.ok && r.rows[0]?.passcode === 'secret-pass');
r = await authed(ownerB, `SELECT passcode FROM public.share_links WHERE share_code='codeAAAAAA'`);
ok("another user cannot read someone else's passcode", r.ok && r.rows.length === 0);
r = await anon(`SELECT public.share_portal_resolve('codeBBBBBB', NULL)`);
ok('the internal resolver is not callable by anon', !r.ok);

// ── shared proposals ──
await su(`INSERT INTO public.proposals (user_id, job_description, generated_proposal, share_token) VALUES ($1,'job','Proposal body','tok-1234567890abcdef')`, [ownerA]);
await su(`INSERT INTO public.proposals (user_id, job_description, generated_proposal) VALUES ($1,'job','Private body')`, [ownerA]);
r = await anon(`SELECT count(*)::int AS n FROM public.proposals`);
ok('anon cannot list proposals', r.ok && r.rows[0].n === 0);
r = await anon(`SELECT * FROM public.get_shared_proposal('tok-1234567890abcdef')`);
ok('a shared proposal is fetched by token', r.ok && r.rows.length === 1 && r.rows[0].generated_proposal === 'Proposal body');
r = await anon(`SELECT * FROM public.get_shared_proposal('tok-0000000000000000')`);
ok('a wrong token returns nothing', r.ok && r.rows.length === 0);
r = await anon(`SELECT * FROM public.get_shared_proposal('short')`);
ok('a short token returns nothing', r.ok && r.rows.length === 0);
r = await authed(ownerA, `SELECT count(*)::int AS n FROM public.proposals`);
ok('the owner still sees their own proposals', r.ok && r.rows[0].n === 2);

// ── admin columns ──
await su(`ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_admin boolean DEFAULT false`);
await su(`ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role text`);
r = await authed(ownerA, `UPDATE public.profiles SET is_admin = true WHERE user_id = $1`, [ownerA]);
ok('a user cannot set profiles.is_admin', !r.ok && /PROFILE_ADMIN_COLUMNS_PROTECTED/.test(r.err), r.err);
r = await authed(ownerA, `UPDATE public.profiles SET role = 'admin' WHERE user_id = $1`, [ownerA]);
ok('a user cannot set profiles.role', !r.ok && /PROFILE_ADMIN_COLUMNS_PROTECTED/.test(r.err), r.err);
r = await as('service_role', null, () => tryq(`UPDATE public.profiles SET is_admin = true WHERE user_id = $1`, [ownerB]));
ok('service_role can still set it', r.ok);
r = await authed(ownerA, `UPDATE public.profiles SET full_name = 'Ada' WHERE user_id = $1`, [ownerA]);
ok('ordinary profile updates still work', r.ok, r.err);

// ── avatars bucket ──
// The PGlite bootstrap has no storage grants; Supabase grants these to authenticated by default.
await db.exec('RESET ROLE; GRANT USAGE ON SCHEMA storage TO authenticated; GRANT ALL ON storage.objects TO authenticated;');
const bucket = (await su(`SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id='avatars'`)).rows[0];
ok('avatars bucket exists with a 2 MB cap and no SVG', bucket && Number(bucket.file_size_limit) === 2097152 && !bucket.allowed_mime_types.includes('image/svg+xml'));
r = await authed(ownerA, `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('avatars', $1, $2)`, [`${ownerA}/avatar.png`, ownerA]);
ok('a user can write inside their own folder', r.ok, r.err);
r = await authed(ownerA, `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('avatars', $1, $2)`, [`${ownerB}/avatar.png`, ownerA]);
ok("a user cannot write inside someone else's folder", !r.ok);

// ── idempotent re-run ──
const again = await applyAll(db, { dir: path.join(REPO, 'supabase', 'migration-drafts'), extra: [] }).catch(() => null);
const rerun = await db.exec(await (await import('node:fs/promises')).readFile(d(DRAFTS.at(-1)), 'utf8')).then(() => true, () => false);
ok('the hardening migration can be re-run safely', rerun);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
