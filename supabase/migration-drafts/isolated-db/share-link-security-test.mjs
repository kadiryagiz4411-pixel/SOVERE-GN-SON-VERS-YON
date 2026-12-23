// Behavioural test of supabase/proposals/20261222010000_share_link_security.sql.
// Isolated databases only (PGlite default, PostgreSQL 17 via SOV_HARNESS). Never connects to a remote database.
// Order applied: baseline migrations < 20261218, production bundle, retirement proposal, share-link-security proposal.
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
const setClient = (ip) => db.query(`SELECT set_config('request.headers', $1, false)`, [JSON.stringify({ 'x-forwarded-for': ip })]);
const portal = async (code, pw) => (await anon(`SELECT public.get_share_portal($1,$2) AS r`, [code, pw ?? null]));

// ── fixtures ────────────────────────────────────────────────────────────────────────────────────────────────
const owner = crypto.randomUUID();
const other = crypto.randomUUID();
for (const [id, mail] of [[owner, 'owner@t.invalid'], [other, 'other@t.invalid']]) {
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, mail]);
}
const batch = (await su(`INSERT INTO public.batch_uploads (user_id, file_name, file_type) VALUES ($1,'cvs.pdf','pdf') RETURNING id`, [owner])).rows[0].id;
const report = { schema_version: 'x', requirements: [], notice: 'document report' };
const mk = async (name, raw, at) => (await su(`INSERT INTO public.batch_candidates (batch_id, full_name, email, raw_data, created_at) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id`, [batch, name, `${name.toLowerCase()}@c.invalid`, JSON.stringify(raw), at])).rows[0].id;
const c1 = await mk('Alpha', { rawContent: 'SECRET SOURCE TEXT', evidence_report: report }, '2026-01-01T00:00:00Z');
const c2 = await mk('Beta', {}, '2026-01-02T00:00:00Z');
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'legacy-plain-1','legacy-pw','Legacy plain') `, [batch, owner]);
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, title) VALUES ($1,$2,'legacy-open-01','Legacy open')`, [batch, owner]);

// ── BEFORE: documents the weaknesses ─────────────────────────────────────────────────────────────────────────
ok('before: the passcode is stored in plain text',
  (await su(`SELECT passcode FROM public.share_links WHERE share_code='legacy-plain-1'`)).rows[0].passcode === 'legacy-pw');
let wrong = 0;
for (let i = 0; i < 30; i++) { const r = await portal('legacy-plain-1', 'guess-' + i); if (r.ok && r.rows[0].r?.locked === true) wrong++; }
ok('before: 30 wrong guesses in a row are all answered, none is throttled', wrong === 30);
const lockedBefore = (await portal('legacy-plain-1')).rows[0].r;
ok('before: a locked link reveals its title', lockedBefore.locked === true && lockedBefore.title === 'Legacy plain');

// ── apply: retirement proposal then share-link security (twice) ──────────────────────────────────────────────
const retire = fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222000000_retire_legacy_candidate_decision_surface.sql'), 'utf8');
const sql = fs.readFileSync(path.join(REPO, 'supabase', 'proposals', '20261222010000_share_link_security.sql'), 'utf8');
await db.exec(retire);
try { await db.exec(sql); ok('share-link security applies after the retirement proposal', true); } catch (e) { ok('share-link security applies after the retirement proposal', false, String(e.message).slice(0, 300)); process.exit(2); }
try { await db.exec(sql); ok('it applies a second time (idempotent)', true); } catch (e) { ok('it applies a second time (idempotent)', false, String(e.message).slice(0, 300)); }
await su(`DELETE FROM public.share_access_attempts`);

// ── legacy compatibility and the one-way backfill ────────────────────────────────────────────────────────────
ok('the backfill (section 6) hashed the legacy passcode and blanked the plain-text column', (await su(
  `SELECT passcode IS NULL AS blank, passcode_hash LIKE '$2%' AS bcrypt FROM public.share_links WHERE share_code='legacy-plain-1'`)).rows[0].blank === true);
ok('the stored value is a bcrypt hash', (await su(`SELECT passcode_hash LIKE '$2%' AS b FROM public.share_links WHERE share_code='legacy-plain-1'`)).rows[0].b === true);
await setClient('10.0.0.1');
let r = await portal('legacy-plain-1', 'legacy-pw');
ok('existing link: the same passcode still opens it', r.ok && r.rows[0].r.locked === false && r.rows[0].r.candidates.length === 2);
r = await portal('legacy-open-01');
ok('existing link without a passcode still opens', r.ok && r.rows[0].r.locked === false);

// ── payload minimisation ─────────────────────────────────────────────────────────────────────────────────────
const open = r.rows[0].r;
const text = JSON.stringify(open);
ok('payload has no share id, batch id or owner id', !('share_id' in open) && !('batch_id' in open) && !text.includes(owner) && !text.includes(batch));
ok('payload carries no database row ids (documents are numbered)', !text.includes(c1) && !text.includes(c2) && open.candidates[0].id === '1' && open.candidates[1].id === '2');
ok('payload keeps upload order and the evidence report', open.candidates[0].full_name === 'Alpha' && open.candidates[0].raw_data.evidence_report?.notice === 'document report');
ok('payload carries no source text, scores or decisions', !text.includes('SECRET SOURCE TEXT') && open.evaluations.length === 0 && open.decisions.length === 0);

// ── locked and unknown answers do not leak ───────────────────────────────────────────────────────────────────
await setClient('10.0.0.2');
const locked = (await portal('legacy-plain-1')).rows[0].r;
ok('a locked link no longer reveals its title', locked.locked === true && !('title' in locked) && Object.keys(locked).length === 1);
const bad = (await portal('legacy-plain-1', 'nope')).rows[0].r;
ok('a wrong passcode gives the same answer as no passcode', JSON.stringify(bad) === JSON.stringify(locked));
ok('an unknown code gives NULL', (await portal('does-not-exist-1')).rows[0].r === null);
ok('a malformed (too short) code gives NULL', (await portal('abc')).rows[0].r === null);

// ── new link: passcode hashed on insert, clients cannot plant a hash ─────────────────────────────────────────
const ins = await authed(owner, `INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title, is_active, passcode_hash) VALUES ($1,$2,'fresh-code-0001','s3cret-pass','Fresh',true,'planted') RETURNING passcode, passcode_hash`, [batch, owner]);
ok('owner creates a link with a passcode', ins.ok);
ok('plain text is not stored; a client-supplied hash is replaced', ins.ok && ins.rows[0].passcode === null && ins.rows[0].passcode_hash.startsWith('$2') && ins.rows[0].passcode_hash !== 'planted');
await setClient('10.0.0.3');
ok('the right passcode opens the new link', (await portal('fresh-code-0001', 's3cret-pass')).rows[0].r.locked === false);
ok('the wrong passcode does not', (await portal('fresh-code-0001', 's3cret-pasS')).rows[0].r.locked === true);
const upd = await authed(owner, `UPDATE public.share_links SET title = 'Renamed', passcode_hash = 'planted2' WHERE share_code = 'fresh-code-0001' RETURNING passcode_hash`);
ok('an owner update of other columns keeps the hash and ignores a planted one', upd.ok && upd.rows[0].passcode_hash.startsWith('$2') && upd.rows[0].passcode_hash !== 'planted2');
ok('the original passcode still works after that update', (await portal('fresh-code-0001', 's3cret-pass')).rows[0].r.locked === false);
await authed(owner, `UPDATE public.share_links SET passcode = 'changed-pass' WHERE share_code = 'fresh-code-0001'`);
ok('the owner can change the passcode', (await portal('fresh-code-0001', 'changed-pass')).rows[0].r.locked === false && (await portal('fresh-code-0001', 's3cret-pass')).rows[0].r.locked === true);
await authed(owner, `UPDATE public.share_links SET passcode = '' WHERE share_code = 'fresh-code-0001'`);
ok('the owner can remove the passcode (empty string)', (await portal('fresh-code-0001')).rows[0].r.locked === false);
ok('another user cannot update or read the owner\'s link row', (await authed(other, `UPDATE public.share_links SET title='x' WHERE share_code='fresh-code-0001' RETURNING id`)).rows?.length === 0
  && (await authed(other, `SELECT id FROM public.share_links WHERE share_code='fresh-code-0001'`)).rows.length === 0);

// ── expiry and revocation ────────────────────────────────────────────────────────────────────────────────────
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, title, expires_at) VALUES ($1,$2,'expired-code-01','Old', now() - interval '1 minute'), ($1,$2,'future-code-001','Soon', now() + interval '1 hour')`, [batch, owner]);
await setClient('10.0.0.4');
ok('an expired link is unavailable', (await portal('expired-code-01')).rows[0].r === null);
ok('a link that has not expired opens', (await portal('future-code-001')).rows[0].r.locked === false);
await authed(owner, `UPDATE public.share_links SET is_active = false WHERE share_code = 'future-code-001'`);
ok('closing a link stamps revoked_at and makes it unavailable',
  (await su(`SELECT revoked_at IS NOT NULL AS r FROM public.share_links WHERE share_code='future-code-001'`)).rows[0].r === true
  && (await portal('future-code-001')).rows[0].r === null);
await authed(owner, `UPDATE public.share_links SET is_active = true WHERE share_code = 'future-code-001'`);
ok('reopening clears revoked_at and the link opens again',
  (await su(`SELECT revoked_at IS NULL AS r FROM public.share_links WHERE share_code='future-code-001'`)).rows[0].r === true
  && (await portal('future-code-001')).rows[0].r.locked === false);
await authed(owner, `UPDATE public.share_links SET revoked_at = NULL, is_active = false WHERE share_code = 'future-code-001'`);

// ── a plain-text passcode that was never backfilled still works (compatibility window) ───────────────────────
await su(`ALTER TABLE public.share_links DISABLE TRIGGER aa_share_links_hash_passcode`);
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'unmigrated-0001','plain-pw','Unmigrated')`, [batch, owner]);
await su(`ALTER TABLE public.share_links ENABLE TRIGGER aa_share_links_hash_passcode`);
await setClient('10.5.5.5');
ok('a not-yet-hashed passcode still opens with the right value and not with a wrong one',
  (await portal('unmigrated-0001', 'plain-pw')).rows[0].r.locked === false && (await portal('unmigrated-0001', 'x')).rows[0].r.locked === true);
await su(`UPDATE public.share_links SET passcode = passcode WHERE passcode IS NOT NULL AND passcode <> ''`);
ok('running the backfill again hashes it and the passcode still works',
  (await su(`SELECT passcode IS NULL AND passcode_hash IS NOT NULL AS h FROM public.share_links WHERE share_code='unmigrated-0001'`)).rows[0].h === true
  && (await portal('unmigrated-0001', 'plain-pw')).rows[0].r.locked === false);

// ── brute-force protection ───────────────────────────────────────────────────────────────────────────────────
await su(`DELETE FROM public.share_access_attempts`);
await setClient('10.9.9.9');
const answers = [];
for (let i = 0; i < 7; i++) answers.push((await portal('legacy-plain-1', 'guess-' + i)).rows[0].r);
ok('the first 5 wrong passcodes are answered as locked', answers.slice(0, 5).every((a) => a.locked === true && !a.throttled));
ok('from the 6th attempt the caller is throttled', answers[5].throttled === true && answers[6].throttled === true);
const rightWhileThrottled = (await portal('legacy-plain-1', 'legacy-pw')).rows[0].r;
ok('the right passcode is also refused while throttled (no oracle)', rightWhileThrottled.locked === true && rightWhileThrottled.throttled === true);
await setClient('10.8.8.8');
ok('a different client is not affected by that throttle', (await portal('legacy-plain-1', 'legacy-pw')).rows[0].r.locked === false);
const log = (await su(`SELECT code_digest, client_digest FROM public.share_access_attempts`)).rows;
ok('attempts are logged as digests only (no code, address or passcode)', log.length >= 5 && log.every((x) => /^[0-9a-f]{64}$/.test(x.code_digest) && /^[0-9a-f]{64}$/.test(x.client_digest)));
await su(`DELETE FROM public.share_access_attempts`);
await setClient('10.7.7.7');
let t = 0; for (let i = 0; i < 25; i++) { const x = (await portal('no-such-code-' + i)).rows[0].r; if (x && x.throttled) t++; }
ok('probing many unknown codes from one client is throttled after 20', t >= 4, `throttled answers: ${t}`);
await su(`DELETE FROM public.share_access_attempts`);
for (let i = 0; i < 50; i++) await su(`INSERT INTO public.share_access_attempts (code_digest, client_digest) VALUES (encode(extensions.digest('legacy-plain-1','sha256'),'hex'), encode(extensions.digest('c'||$1::text,'sha256'),'hex'))`, [i]);
await setClient('10.6.6.6');
ok('50 failures from many clients against one code throttle that code for everyone', (await portal('legacy-plain-1', 'legacy-pw')).rows[0].r.throttled === true);
await su(`DELETE FROM public.share_access_attempts`);

// ── payload minimisation of personal fields (review R5) ──────────────────────────────────────────────────────
await setClient('10.4.4.4');
const minimal = (await portal('legacy-open-01')).rows[0].r;
const keysOf = Object.keys(minimal.candidates[0]).sort().join(',');
ok('each shared document carries only id, n, name, title, summary, skills and the evidence report (no e-mail, photo, location, education, work history)',
  keysOf === 'full_name,id,n,raw_data,skills,summary,title', keysOf);
ok('the e-mail address stored on the row does not appear in the payload', !JSON.stringify(minimal).includes('@c.invalid'));

// ── post-apply checks of section 7 (review R8) ───────────────────────────────────────────────────────────────
const post = (await su(`SELECT pg_get_functiondef(p.oid) LIKE '%''evaluations'', ''[]''::jsonb%' AS no_decisions_surface,
       pg_get_functiondef(p.oid) LIKE '%share_portal_check%' AS throttled,
       pg_get_functiondef(p.oid) NOT LIKE '%bc.email%' AND pg_get_functiondef(p.oid) NOT LIKE '%photo_url%' AS minimised
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_share_portal'`)).rows[0];
ok('post-apply check 7a returns true / true / true', post.no_decisions_surface === true && post.throttled === true && post.minimised === true, JSON.stringify(post));
const reorder = await su(retire).then(() => 'ran', (e) => String(e.message));
ok('running the retirement proposal AFTER the share-link proposal is refused (order guard), so it cannot undo the throttle', /ORDER:/.test(reorder), reorder.slice(0, 120));
const stillThrottled = (await su(`SELECT pg_get_functiondef('public.get_share_portal(text,text)'::regprocedure) LIKE '%share_portal_check%' AS t`)).rows[0].t;
ok('and get_share_portal is still the throttled version afterwards', stillThrottled === true);

// ── retention function (review R4) ───────────────────────────────────────────────────────────────────────────
await su(`DELETE FROM public.share_access_attempts`);
await su(`INSERT INTO public.share_access_attempts (code_digest, client_digest, attempted_at) VALUES ('old','old', now() - interval '3 days'), ('mid','mid', now() - interval '1 day'), ('new','new', now())`);
const pruned = await svc(`SELECT public.share_access_attempts_prune('2 days') AS n`);
ok('prune removes only rows older than the retention and reports the count', pruned.ok && pruned.rows[0].n === 1
  && (await su(`SELECT count(*)::int n FROM public.share_access_attempts`)).rows[0].n === 2);
ok('prune refuses a retention below 2 hours', !(await svc(`SELECT public.share_access_attempts_prune('1 hour')`)).ok && !(await svc(`SELECT public.share_access_attempts_prune(NULL)`)).ok);
ok('prune cannot be called by anon or authenticated', !(await anon(`SELECT public.share_access_attempts_prune('2 days')`)).ok && !(await authed(owner, `SELECT public.share_access_attempts_prune('2 days')`)).ok);
await su(`DELETE FROM public.share_access_attempts`);

// ── concurrency of the throttle (review R3) and header rotation (review R1); needs several real connections ────
if (typeof db.extraClient === 'function') {
  const mkClients = async (n) => {
    const cs = [];
    for (let i = 0; i < n; i++) {
      const c = await db.extraClient();
      await c.query(`SELECT set_config('request.jwt.claims', '{"role":"anon"}', false)`);
      await c.query(`SET ROLE anon`);
      cs.push(c);
    }
    return cs;
  };
  const guess = async (c, code, xff, pw) => {
    await c.query(`SELECT set_config('request.headers', $1, false)`, [JSON.stringify({ 'x-forwarded-for': xff })]);
    return (await c.query(`SELECT public.get_share_portal($1,$2) AS r`, [code, pw])).rows[0].r;
  };
  const loggedFor = async (code) => (await su(`SELECT count(*)::int n FROM public.share_access_attempts WHERE code_digest = encode(extensions.digest($1,'sha256'),'hex')`, [code])).rows[0].n;
  const burst = async (cs, total, make) => {
    const out = [];
    await Promise.all(cs.map(async (c, ci) => { for (let k = ci; k < total; k += cs.length) out.push(await make(c, k)); }));
    return out;
  };
  const clients = await mkClients(12);

  await su(`DELETE FROM public.share_access_attempts`);
  const sameClient = await burst(clients, 36, (c, k) => guess(c, 'legacy-plain-1', '10.20.0.1', 'burst-' + k));
  ok('36 parallel wrong passcodes from ONE client log exactly 5 failures (the limit), not 5 + burst size',
    (await loggedFor('legacy-plain-1')) === 5, `logged ${await loggedFor('legacy-plain-1')}`);
  ok('every call is answered either locked or throttled, none opens the link', sameClient.every((x) => x && x.locked === true));
  ok('exactly 31 of the 36 calls were told they are throttled', sameClient.filter((x) => x.throttled).length === 31, `${sameClient.filter((x) => x.throttled).length}`);

  await su(`DELETE FROM public.share_access_attempts`);
  const rotating = await burst(clients, 90, (c, k) => guess(c, 'legacy-plain-1', `203.0.113.${k % 250}, 198.51.100.${k % 250}`, 'rot-' + k));
  ok('90 parallel wrong passcodes with a ROTATING spoofed x-forwarded-for log exactly 50 failures (the per-code limit holds)',
    (await loggedFor('legacy-plain-1')) === 50, `logged ${await loggedFor('legacy-plain-1')}`);
  ok('the right passcode is refused for everyone once the code limit is reached (no oracle)', (await guess(clients[0], 'legacy-plain-1', '192.0.2.77', 'legacy-pw')).throttled === true);
  ok('the 40 calls past the limit were all throttled and none opened the link', rotating.filter((x) => x.throttled).length === 40 && rotating.every((x) => x.locked === true));

  // Power check: the same burst against a copy of the function WITHOUT the advisory locks goes past the limit.
  const noLocks = sql.replace(/PERFORM pg_advisory_xact_lock[^\n]*\n/g, '');
  ok('the lock-free copy really differs from the proposal', noLocks !== sql && (sql.match(/PERFORM pg_advisory_xact_lock/g) ?? []).length === 2 && !/PERFORM pg_advisory_xact_lock/.test(noLocks));
  await db.exec(noLocks);
  await su(`DELETE FROM public.share_access_attempts`);
  await burst(clients, 36, (c, k) => guess(c, 'legacy-plain-1', '10.20.0.9', 'nolock-' + k));
  const racy = await loggedFor('legacy-plain-1');
  ok('without the locks the same burst logs MORE than 5 failures (the race is real and the test can see it)', racy > 5, `logged ${racy}`);
  await db.exec(sql);
  await su(`DELETE FROM public.share_access_attempts`);
  await burst(clients, 36, (c, k) => guess(c, 'legacy-plain-1', '10.20.0.9', 'again-' + k));
  ok('re-applying the proposal restores the exact limit', (await loggedFor('legacy-plain-1')) === 5);
  for (const c of clients) await c.end();
  await su(`DELETE FROM public.share_access_attempts`);
} else {
  console.log('INFO concurrency checks skipped: this harness has a single connection (run them with SOV_HARNESS on real PostgreSQL)');
}

// ── access control of internals ──────────────────────────────────────────────────────────────────────────────
for (const fn of ['share_portal_check(text,text)', 'share_portal_resolve(text,text)']) {
  const row = (await su(`SELECT has_function_privilege('anon','public.${fn}','EXECUTE') a, has_function_privilege('authenticated','public.${fn}','EXECUTE') u, has_function_privilege('service_role','public.${fn}','EXECUTE') s`)).rows[0];
  ok(`${fn}: only service_role may execute`, !row.a && !row.u && row.s);
}
const pubRow = (await su(`SELECT has_function_privilege('anon','public.get_share_portal(text,text)','EXECUTE') a, has_function_privilege('authenticated','public.get_share_portal(text,text)','EXECUTE') u`)).rows[0];
ok('get_share_portal stays executable by anon and authenticated (the public page needs it)', pubRow.a && pubRow.u);
ok('share_access_attempts is not readable or writable by browser roles',
  !(await anon(`SELECT * FROM public.share_access_attempts`)).ok && !(await authed(owner, `SELECT * FROM public.share_access_attempts`)).ok
  && !(await authed(owner, `INSERT INTO public.share_access_attempts (code_digest, client_digest) VALUES ('a','b')`)).ok);
ok('an anonymous caller cannot call the internal check directly', !(await anon(`SELECT * FROM public.share_portal_check('legacy-plain-1','x')`)).ok);
ok('the retirement guarantees still hold (decision recording refused)', !(await anon(`SELECT public.submit_client_decision('legacy-open-01',NULL,$1,'APPROVED','x')`, [c1])).ok);

// ── history untouched ────────────────────────────────────────────────────────────────────────────────────────
ok('candidates and share rows were not deleted', (await su(`SELECT count(*)::int n FROM public.batch_candidates`)).rows[0].n === 2
  && (await su(`SELECT count(*)::int n FROM public.share_links`)).rows[0].n >= 5);

// ── rollback, exactly as documented in the proposal header ───────────────────────────────────────────────────
const bundle = fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8');
const startAt = bundle.indexOf('CREATE OR REPLACE FUNCTION public.share_portal_resolve');
const resolveDef = bundle.slice(startAt, bundle.indexOf('\n$$;', startAt) + 4);
const protectedBefore = (await su(`SELECT count(*)::int n FROM public.share_links WHERE passcode_hash IS NOT NULL`)).rows[0].n;
const rollback = `
  UPDATE public.share_links SET is_active = false WHERE passcode_hash IS NOT NULL;
  DROP TRIGGER IF EXISTS aa_share_links_hash_passcode ON public.share_links;
  DROP FUNCTION IF EXISTS public.share_links_hash_passcode(), public.share_portal_check(text, text), public.share_access_attempts_prune(interval);
  DROP TABLE IF EXISTS public.share_access_attempts;
  ALTER TABLE public.share_links DROP COLUMN IF EXISTS passcode_hash, DROP COLUMN IF EXISTS expires_at, DROP COLUMN IF EXISTS revoked_at;`;
try {
  // get_share_portal depends on share_portal_check at run time only (plpgsql), so the order below is safe.
  await db.exec(rollback);
  await db.exec(resolveDef);
  await db.exec(retire);
  ok('the documented rollback runs', true);
} catch (e) { ok('the documented rollback runs', false, String(e.message).slice(0, 300)); }
await su(`INSERT INTO public.share_links (batch_id, user_id, share_code, passcode, title) VALUES ($1,$2,'after-rollback-1','rb-pw','Rolled back')`, [batch, owner]);
ok('after rollback a plain-text link works again and the retirement guarantees remain',
  (await portal('after-rollback-1', 'rb-pw')).rows[0].r.locked === false && (await portal('after-rollback-1', 'x')).rows[0].r.locked === true
  && !(await anon(`SELECT public.submit_client_decision('after-rollback-1','rb-pw',$1,'APPROVED','x')`, [c1])).ok);
ok('after rollback no passcode-protected link has become open: they were closed instead',
  protectedBefore >= 1 && (await portal('legacy-plain-1')).rows[0].r === null && (await portal('legacy-plain-1', 'legacy-pw')).rows[0].r === null);
ok('after rollback no share link row was lost', (await su(`SELECT count(*)::int n FROM public.share_links`)).rows[0].n >= 6);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
