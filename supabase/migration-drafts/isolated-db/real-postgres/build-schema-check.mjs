// Generates supabase/production-release/production-schema-check.sql  (a strictly read-only, single-statement SQL file
// for the Production SQL Editor). Developer tool: it runs ONLY on the local embedded PostgreSQL 17 harness
// (127.0.0.1) and never touches Sandbox or Production.
//
//   $env:SOV_REPO = '<repo root>'; node run.mjs build-schema-check.mjs        (from the real-postgres harness folder)
//
// How the expectations are derived (nothing is typed by hand except the prerequisite list and the data counts):
//   1. replay the committed baseline (supabase/migrations older than 20261218),   snapshot  = BASE
//   2. apply S0 ... S14 and the held H2 one by one from manifest.json,           snapshot after each step
//   3. every object is attributed to the step that first created it and to the step that last changed it
//   4. the SAME catalog query that is embedded in the output file produced each snapshot, so the comparison is exact.
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const REPO = process.env.SOV_REPO;
if (!REPO) throw new Error('SOV_REPO is required');
const OUT = path.join(REPO, 'supabase', 'production-release', 'production-schema-check.sql');
const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'manifest.json'), 'utf8'));
const steps = [...manifest.steps.map((s) => ({ id: s.id, file: s.file })), ...[].concat(manifest.held).map((h) => ({ id: h.id, file: h.file }))];

// Tables whose BASELINE columns are also compared (the application and S0 rely on them).
const KEY_TABLES = ['profiles', 'proposals', 'organizations', 'organization_members', 'organization_invites', 'credit_transactions',
  'b2b_credit_ledger', 'b2b_credit_transactions', 'job_postings', 'candidate_evaluations', 'application_outcomes', 'appsumo_codes', 'user_roles'];
// S0 hard prerequisites (baseline-requirements.sql section A).
const PREREQ_TABLES = ['profiles', 'proposals', 'organizations', 'b2b_credit_ledger', 'b2b_credit_transactions', 'job_postings', 'candidate_evaluations', 'application_outcomes'];

// ── the catalog query: used verbatim in the output file and for every snapshot here ──────────────────────────────
const ACTUAL = `SELECT 'table'::text AS kind, c.relname::text AS name,
         (c.relkind::text || CASE WHEN c.relrowsecurity THEN 'R' ELSE '-' END)::text AS detail
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
  UNION ALL
  SELECT 'column', c.relname || '.' || a.attname, format_type(a.atttypid, a.atttypmod)
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         md5(replace(p.prosrc, E'\\r', '')) || CASE WHEN p.prosecdef THEN 'D' ELSE 'I' END
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'fn_priv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         (CASE WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'a' ELSE '-' END
       || CASE WHEN has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'u' ELSE '-' END
       || CASE WHEN has_function_privilege('service_role', p.oid, 'EXECUTE') THEN 's' ELSE '-' END)
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL
  SELECT 'trigger', CASE WHEN n.nspname = 'public' THEN c.relname ELSE n.nspname || '.' || c.relname END || '.' || t.tgname, 'x'
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT t.tgisinternal AND (n.nspname = 'public' OR (n.nspname = 'auth' AND c.relname = 'users'))
  UNION ALL
  SELECT 'constraint', c.relname || '.' || k.conname, md5(k.contype::text || pg_get_constraintdef(k.oid))
  FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND k.contype IN ('p', 'u', 'f', 'c')
  UNION ALL
  SELECT 'index', i.indexname::text, 'x' FROM pg_indexes i WHERE i.schemaname = 'public'
  UNION ALL
  SELECT 'policy', pc.relname || '.' || pol.polname,
         md5(pol.polcmd::text || '|' || coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || '|' || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') || '|' || array_to_string(ARRAY(SELECT CASE WHEN r = 0 THEN 'public' ELSE (SELECT rolname FROM pg_roles WHERE oid = r) END FROM unnest(pol.polroles) AS r ORDER BY 1), ','))
  FROM pg_policy pol JOIN pg_class pc ON pc.oid = pol.polrelid JOIN pg_namespace n ON n.oid = pc.relnamespace
  WHERE n.nspname = 'public'`;

async function snapshot(db) {
  const rows = (await db.query(ACTUAL)).rows;
  const m = new Map();
  for (const r of rows) m.set(`${r.kind}\u0001${r.name}`, r.detail);
  return m;
}

// ── replay ───────────────────────────────────────────────────────────────────────────────────────────────────────
const db = await newDb();
for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); }
  catch (e) { console.log(`  baseline note ${f}: ${String(e.message).slice(0, 100)}`); }
}
const first = new Map(); const last = new Map();
let prev = await snapshot(db);
for (const k of prev.keys()) { first.set(k, 'BASE'); last.set(k, 'BASE'); }
const base = new Map(prev);
for (const s of steps) {
  await db.exec(fs.readFileSync(path.join(REPO, s.file), 'utf8'));
  const cur = await snapshot(db);
  for (const [k, v] of cur) {
    if (!prev.has(k)) { first.set(k, s.id); last.set(k, s.id); }
    else if (prev.get(k) !== v) last.set(k, s.id);
  }
  console.log(`  applied ${s.id}: ${cur.size} objects`);
  prev = cur;
}
const final = prev;
// Objects the harness rewrote for embedded Postgres (pgvector / pg_net are not installed there): compare presence only.
const harnessRewritten = new Set((await db.query(`SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS k FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND (p.prosrc LIKE '%float8[]%' OR p.prosrc LIKE '%http_post%')`)).rows.map((r) => r.k));
const functionNames = new Set([...final.keys()].filter((k) => k.startsWith('function\u0001')).map((k) => k.split('\u0001')[1].split('(')[0]));
const firstFnStep = new Map();
for (const k of final.keys()) if (k.startsWith('function\u0001')) { const n = k.split('\u0001')[1].split('(')[0]; const st = first.get(k); if (!firstFnStep.has(n) || (st !== 'BASE' && firstFnStep.get(n) === 'BASE')) firstFnStep.set(n, st); }
const tableNames = new Set([...final.keys()].filter((k) => k.startsWith('table\u0001')).map((k) => k.split('\u0001')[1]));
await db.close();

// ── what the application reads: static extraction ────────────────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && !/types\.ts$|\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const appTables = new Set(); const appRpc = new Set(); const unknownRpc = new Set(); const unknownTable = new Set();
for (const dir of ['src', 'server', 'api', path.join('supabase', 'functions')]) {
  const root = path.join(REPO, dir);
  if (!fs.existsSync(root)) continue;
  for (const f of walk(root)) {
    const txt = fs.readFileSync(f, 'utf8');
    const rel = path.relative(REPO, f).replace(/\\/g, '/');
    for (const m of txt.matchAll(/\.from\(\s*['"`]([a-z][a-z0-9_]*)['"`]\s*\)/g)) (tableNames.has(m[1]) ? appTables : unknownTable).add(tableNames.has(m[1]) ? m[1] : `${m[1]} (${rel})`);
    for (const m of txt.matchAll(/rest\/v1\/(?!rpc\/)([a-z][a-z0-9_]*)/g)) (tableNames.has(m[1]) ? appTables : unknownTable).add(tableNames.has(m[1]) ? m[1] : `${m[1]} (${rel})`);
    for (const m of txt.matchAll(/\.rpc\(\s*['"`]([a-z][a-z0-9_]*)['"`]/g)) (functionNames.has(m[1]) ? appRpc : unknownRpc).add(functionNames.has(m[1]) ? m[1] : `${m[1]} (${rel})`);
    for (const m of txt.matchAll(/rest\/v1\/rpc\/([a-z][a-z0-9_]*)/g)) (functionNames.has(m[1]) ? appRpc : unknownRpc).add(functionNames.has(m[1]) ? m[1] : `${m[1]} (${rel})`);
    if (/rpc/i.test(txt)) for (const m of txt.matchAll(/['"`]([a-z][a-z0-9_]{5,})['"`]/g)) if (functionNames.has(m[1])) appRpc.add(m[1]);
  }
}
console.log(`  application reads ${appTables.size} tables and calls ${appRpc.size} functions`);
if (unknownTable.size) console.log('  NOTE tables the application names that no migration creates (storage/auth/views excluded by design):', [...unknownTable].sort().join(', '));
if (unknownRpc.size) console.log('  NOTE functions the application names that no migration creates:', [...unknownRpc].sort().join(', '));

// ── expected rows ────────────────────────────────────────────────────────────────────────────────────────────────
const rows = new Map(); // key -> [kind, name, step, firstStep, detail|null]
const add = (kind, name, step, firstStep, detail) => { const k = `${kind}\u0001${name}`; if (!rows.has(k)) rows.set(k, [kind, name, step, firstStep, detail]); };
for (const [k, detail] of final) {
  const [kind, name] = k.split('\u0001');
  const st = last.get(k); const fs0 = first.get(k);
  if (st === 'BASE') continue;
  let d = detail;
  if (kind === 'function' && harnessRewritten.has(name)) d = null;
  if (kind === 'column' && /^double precision\[\]$/.test(detail)) d = null; // harness stand-in for vector(1536)
  add(kind, name, st, fs0, d);
}
for (const k of final.keys()) { // BASE columns of key tables
  const [kind, name] = k.split('\u0001');
  if (kind === 'column' && KEY_TABLES.includes(name.split('.')[0]) && last.get(k) === 'BASE') add('column', name, 'BASE', 'BASE', /^double precision\[\]$/.test(final.get(k)) ? null : final.get(k));
}
for (const t of PREREQ_TABLES) add('table', t, 'PREREQ', 'BASE', null);
for (const t of KEY_TABLES) if (tableNames.has(t)) add('table', t, 'BASE', 'BASE', null);
for (const t of [...appTables].sort()) { const k = `table\u0001${t}`; add('table', t, last.get(k) ?? 'BASE', first.get(k) ?? 'BASE', null); }
add('fn_name', 'has_role', 'PREREQ', 'BASE', null);
for (const n of [...appRpc].sort()) add('fn_name', n, firstFnStep.get(n) ?? 'BASE', firstFnStep.get(n) ?? 'BASE', null);

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const lines = [...rows.values()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  .map(([kind, name, step, f, d]) => `(${q(kind)},${q(name)},${q(step)},${q(f)},${d === null ? 'NULL' : q(d)})`);
const stepRows = steps.map((s, i) => {
  const file = path.basename(s.file);
  const version = (file.match(/^(\d+)/) || [, ''])[1];
  return `(${q(s.id)},${i + 1},${q(version)})`;
});
const stepList = ["('PREREQ',0,'')", "('BASE',1,'')", ...steps.map((s, i) => `(${q(s.id)},${i + 2},${q((path.basename(s.file).match(/^(\d+)/) || [, ''])[1])})`)];

const stamp = crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);

const sql = `-- ============================================================================================================
-- SOVEREIGN - PRODUCTION SCHEMA CHECK (read-only)          generated file: do not edit by hand
-- Regenerate: supabase/migration-drafts/isolated-db/real-postgres/build-schema-check.mjs   (expectation id ${stamp})
--
-- WHERE TO RUN: Supabase Dashboard -> Production project -> SQL Editor -> New query -> paste ALL of this file -> Run.
-- WHAT IT IS: ONE SELECT statement. It reads system catalogs (pg_class, pg_attribute, pg_proc, pg_policy, ...), the
-- Supabase migration-history table, and a few COUNTS. It changes nothing: it contains no statement that can write,
-- no transaction control and no function with side effects. It prints object names, step labels and counts only:
-- no personal data, no token, no key, no row content, no function source (only a hash used for equality).
-- The editor may warn about "destructive" words because some policy names contain ordinary English words; the
-- statement is a SELECT. Result: one table with the columns  section | item | status | detail.
-- Read supabase/production-release/production-schema-check.GUIDE.md for the meaning of every row.
-- ============================================================================================================
WITH
expected(kind, name, step, first_step, detail) AS (VALUES
${lines.join(',\n')}
),
step_list(step, ord, version) AS (VALUES
${stepList.join(',\n')}
),
actual(kind, name, detail) AS (
  ${ACTUAL}
),
cmp AS (
  SELECT e.kind, e.name, e.step, e.first_step,
         CASE
           WHEN e.kind = 'fn_name' THEN CASE WHEN EXISTS (SELECT 1 FROM actual a WHERE a.kind = 'function' AND starts_with(a.name, e.name || '(')) THEN 'OK' ELSE 'MISSING' END
           WHEN a.name IS NULL THEN 'MISSING'
           WHEN e.detail IS NULL OR e.detail = a.detail THEN 'OK'
           WHEN e.kind = 'column' THEN 'INCOMPATIBLE'
           ELSE 'DIFFERENT'
         END AS status,
         a.detail AS found, e.detail AS wanted
  FROM expected e
  LEFT JOIN actual a ON a.kind = e.kind AND a.name = e.name AND e.kind <> 'fn_name'
),
hist AS (
  SELECT x.version, x.name
  FROM (
    SELECT (xpath('/row/version/text()', r))[1]::text AS version, (xpath('/row/name/text()', r))[1]::text AS name
    FROM (SELECT CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN NULL::xml
                      ELSE query_to_xml('SELECT version, name FROM supabase_migrations.schema_migrations WHERE version >= ''20261001''', false, false, '') END AS doc) d,
         LATERAL unnest(xpath('/table/row', d.doc)) AS r
  ) x
),
cnt(label, n) AS (
  SELECT t.label,
         CASE WHEN to_regclass(t.rel) IS NULL THEN NULL
              WHEN t.cols IS NOT NULL AND (SELECT count(*) FROM information_schema.columns c WHERE c.table_schema = 'public' AND (c.table_name || '.' || c.column_name) = ANY (string_to_array(t.cols, ','))) < cardinality(string_to_array(t.cols, ',')) THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml(t.q, false, true, '')))[1]::text::bigint END
  FROM (VALUES
    ('auth users (count only)',                                                  'auth.users',          NULL::text, 'SELECT count(*) AS n FROM auth.users'),
    ('profiles (count only)',                                                    'public.profiles',     NULL,       'SELECT count(*) AS n FROM public.profiles'),
    ('S10 aborts if > 0: duplicated paddle_subscription_id',                     'public.profiles',     'profiles.paddle_subscription_id', 'SELECT count(*) AS n FROM (SELECT paddle_subscription_id FROM public.profiles WHERE paddle_subscription_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d'),
    ('S10 aborts if > 0: duplicated paddle_customer_id',                         'public.profiles',     'profiles.paddle_customer_id', 'SELECT count(*) AS n FROM (SELECT paddle_customer_id FROM public.profiles WHERE paddle_customer_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d'),
    ('S6 will start syncing: profiles whose 3 credit columns disagree',          'public.profiles',     'profiles.remaining_credits,profiles.credits_remaining,profiles.credits_balance', 'SELECT count(*) AS n FROM public.profiles WHERE remaining_credits IS DISTINCT FROM credits_remaining OR remaining_credits IS DISTINCT FROM credits_balance'),
    ('S14 skips its unique index if > 0: accounts with more than one signup bonus', 'public.credit_transactions', 'credit_transactions.user_id,credit_transactions.transaction_type', 'SELECT count(*) AS n FROM (SELECT user_id FROM public.credit_transactions WHERE transaction_type = ''signup_bonus'' GROUP BY 1 HAVING count(*) > 1) d'),
    ('H2 backfills organization_members from: profiles linked to an organization', 'public.profiles',    'profiles.org_id',   'SELECT count(*) AS n FROM public.profiles WHERE org_id IS NOT NULL'),
    ('H2 does not revoke: org members with a legacy B2B plan and no Paddle subscription', 'public.profiles', 'profiles.org_id,profiles.plan_type,profiles.paddle_subscription_id', 'SELECT count(*) AS n FROM public.profiles WHERE org_id IS NOT NULL AND plan_type = ''B2B_ENTERPRISE'' AND paddle_subscription_id IS NULL'),
    ('existing data problem: organizations with no administrator profile',       'public.organizations', 'profiles.org_id,profiles.org_role',      'SELECT count(*) AS n FROM public.organizations o WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.org_id = o.id AND p.org_role = ''org_admin'')'),
    ('S12 context: redeemed AppSumo codes (count only)',                         'public.appsumo_codes', 'appsumo_codes.is_redeemed',      'SELECT count(*) AS n FROM public.appsumo_codes WHERE is_redeemed')
  ) AS t(label, rel, cols, q)
),
totals AS (
  SELECT
    count(*) FILTER (WHERE status = 'MISSING')      AS missing,
    count(*) FILTER (WHERE status = 'INCOMPATIBLE') AS incompatible,
    count(*) FILTER (WHERE status = 'DIFFERENT')    AS different,
    count(*)                                        AS total,
    count(*) FILTER (WHERE status = 'MISSING' AND step IN ('PREREQ', 'BASE')) AS missing_base,
    count(*) FILTER (WHERE status = 'MISSING' AND kind IN ('table', 'fn_name') AND step NOT IN ('PREREQ', 'BASE')) AS missing_app
  FROM cmp
),
ext AS (SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vector_installed)
SELECT section, item, status, detail FROM (
  -- 00 verdict ---------------------------------------------------------------------------------------------------
  SELECT 0 AS o1, 0 AS o2, '00 VERDICT' AS section,
         'Does the existing Production schema support the current release WITHOUT running any migration?' AS item,
         CASE WHEN t.missing = 0 AND t.incompatible = 0 AND t.different = 0 AND ext.vector_installed THEN 'YES'
              WHEN t.missing_base > 0 OR NOT ext.vector_installed THEN 'NO - BASELINE GAP (S0 prerequisites or baseline objects missing; do not run anything blindly)'
              WHEN t.missing_app = 0 AND t.incompatible = 0 THEN 'NO - release objects missing, but every table and function the application calls exists; read the step table'
              ELSE 'NO - the application calls tables or functions that do not exist yet (see 04 and 03); migrations are required' END AS status,
         'checked objects=' || t.total || ', missing=' || t.missing || ', incompatible=' || t.incompatible || ', different=' || t.different
           || ', app tables/functions missing=' || t.missing_app || ', baseline objects missing=' || t.missing_base AS detail
  FROM totals t, ext
  UNION ALL
  -- 01 environment ----------------------------------------------------------------------------------------------
  SELECT 1, 1, '01 ENVIRONMENT', 'server version', current_setting('server_version'), 'a Supabase Production project is PostgreSQL 15 or newer'
  UNION ALL SELECT 1, 2, '01 ENVIRONMENT', 'session is read-only?', CASE WHEN current_setting('transaction_read_only') = 'on' THEN 'on' ELSE 'off (normal for the SQL Editor; this file has no write statement)' END, current_user::text
  UNION ALL SELECT 1, 3, '01 ENVIRONMENT', 'extension vector (S0 hard requirement)', CASE WHEN ext.vector_installed THEN 'OK' ELSE 'MISSING' END, 'S0 aborts without it' FROM ext
  UNION ALL SELECT 1, 4, '01 ENVIRONMENT', 'role ' || r, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN 'OK' ELSE 'MISSING' END, 'Supabase managed role'
    FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
  UNION ALL
  -- 02 per step ---------------------------------------------------------------------------------------------------
  SELECT 2, s.ord, '02 STEP ' || s.step,
         CASE s.step WHEN 'PREREQ' THEN 'S0 hard prerequisites (baseline)' WHEN 'BASE' THEN 'baseline tables, columns and functions the application uses'
              ELSE 'release step ' || s.step || CASE WHEN s.version <> '' THEN ' (version ' || s.version || ')' ELSE '' END END,
         CASE WHEN count(c.*) = 0 THEN 'NO EXPECTED OBJECTS'
              WHEN count(*) FILTER (WHERE c.status <> 'OK') = 0 THEN 'PRESENT'
              WHEN count(*) FILTER (WHERE c.status = 'OK') = 0 THEN 'ABSENT'
              ELSE 'PARTIAL' END,
         'objects=' || count(c.*) || ' ok=' || count(*) FILTER (WHERE c.status = 'OK') || ' missing=' || count(*) FILTER (WHERE c.status = 'MISSING')
           || ' incompatible=' || count(*) FILTER (WHERE c.status = 'INCOMPATIBLE') || ' different=' || count(*) FILTER (WHERE c.status = 'DIFFERENT')
           || CASE WHEN s.version = '' THEN '' ELSE ' | in migration history: ' || CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN 'no history table'
                    WHEN EXISTS (SELECT 1 FROM hist h WHERE h.version = s.version) THEN 'yes' ELSE 'no' END END
  FROM step_list s LEFT JOIN cmp c ON c.step = s.step
  GROUP BY s.step, s.ord, s.version
  UNION ALL
  -- 03 every object that is not OK -----------------------------------------------------------------------------
  SELECT 3, row_number() OVER (ORDER BY c.step, c.kind, c.name), '03 NOT OK (' || c.step || ')', c.kind || ' ' || c.name, c.status,
         'created by ' || c.first_step || CASE WHEN c.step <> c.first_step THEN ', last changed by ' || c.step ELSE '' END
  FROM cmp c WHERE c.status <> 'OK'
  UNION ALL
  -- 04 application dependencies ---------------------------------------------------------------------------------
  SELECT 4, row_number() OVER (ORDER BY c.name), '04 APPLICATION NEEDS', c.kind || ' ' || c.name, 'MISSING',
         CASE WHEN c.step IN ('BASE', 'PREREQ') THEN 'baseline object (no release step creates it)' ELSE 'supplied by ' || c.step END
  FROM cmp c WHERE c.status = 'MISSING' AND c.kind IN ('table', 'fn_name')
  UNION ALL
  -- 05 migration history ----------------------------------------------------------------------------------------
  SELECT 5, 0, '05 HISTORY', 'supabase_migrations.schema_migrations', CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN 'ABSENT' ELSE 'PRESENT' END,
         'history rows with version >= 20261001: ' || (SELECT count(*) FROM hist)
  UNION ALL
  SELECT 5, row_number() OVER (ORDER BY h.version), '05 HISTORY', h.version, 'recorded', h.name FROM hist h
  UNION ALL
  -- 06 data conditions (counts only) ---------------------------------------------------------------------------
  SELECT 6, row_number() OVER (ORDER BY n.label), '06 DATA (counts only)', n.label,
         CASE WHEN n.n IS NULL THEN 'not applicable (table or column missing)' ELSE n.n::text END, ''
  FROM cnt n
) z ORDER BY o1, o2, section, item;
`;
fs.writeFileSync(OUT, sql, 'utf8');
console.log(`wrote ${path.relative(REPO, OUT)}: ${lines.length} expected objects, ${Math.round(sql.length / 1024)} KB, id ${stamp}`);
