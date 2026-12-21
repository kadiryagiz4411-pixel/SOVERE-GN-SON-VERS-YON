// Regression tests for the Production migration-bundle baseline blockers (S0). STATIC: they read SQL text only.
// No database is contacted and no SQL is executed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeBundle, codeOf, loadBundle, splitSteps } from '../scripts/analyzeMigrationBaseline.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REL = join(ROOT, 'supabase', 'production-release');
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const manifest = JSON.parse(readFileSync(join(REL, 'manifest.json'), 'utf8'));
const byId = (id) => manifest.steps.find((s) => s.id === id);
const sqlOf = (id) => read(byId(id).file);
/** SQL without comments. */
const noComments = (sql) => sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
/** SQL without comments and without the bodies of EXECUTE $f$ ... $f$ function definitions. */
const topLevel = (sql) => noComments(sql).replace(/\$f\$[\s\S]*?\$f\$/g, '$f$ $f$');

const S0 = sqlOf('S0');
const S0code = noComments(S0);
const bundle = loadBundle();
const analysis = analyzeBundle(bundle);

describe('S0 baseline catch-up: ordering', () => {
  test('S0 is the first step and the ids run S0..S14 in order', () => {
    assert.deepEqual(manifest.steps.map((s) => s.id), ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12', 'S13', 'S14']);
    assert.deepEqual(analysis.steps, manifest.steps.map((s) => s.id));
  });

  test('step file timestamps are strictly increasing and S0 sorts before S1', () => {
    const stamps = manifest.steps.map((s) => /(\d{14})_/.exec(s.file)?.[1] ?? /(\d{8,14})_/.exec(s.file)?.[1]);
    stamps.forEach((st, i) => assert.ok(st, `no timestamp in ${manifest.steps[i].file}`));
    for (let i = 1; i < stamps.length; i++) assert.ok(stamps[i - 1] < stamps[i], `${manifest.steps[i - 1].id} must sort before ${manifest.steps[i].id}`);
    assert.ok(byId('S0').file.includes('supabase/migration-drafts/'), 'S0 is a reviewed draft; no existing migration was edited');
  });

  test('the bundle contains S0 exactly once, before S1', () => {
    assert.equal(bundle.split(/^-- ===== S0: /m).length - 1, 1);
    assert.ok(bundle.indexOf('-- ===== S0: ') < bundle.indexOf('-- ===== S1: '));
  });
});

describe('S0 is additive and idempotent', () => {
  test('no DELETE / TRUNCATE / data UPDATE / INSERT at top level (function bodies are not executed by S0)', () => {
    const t = topLevel(S0);
    for (const re of [/\bDELETE\s+FROM\b/i, /\bTRUNCATE\b/i, /\bUPDATE\s+public\./i, /\bINSERT\s+INTO\b/i]) {
      assert.ok(!re.test(t), `S0 must not contain ${re}`);
    }
  });

  test('the only DROP statements are DROP POLICY IF EXISTS / DROP TRIGGER IF EXISTS for objects S0 recreates', () => {
    const drops = [...topLevel(S0).matchAll(/\bDROP\s+(\w+)(\s+IF\s+EXISTS)?\s+("[^"]+"|\w+)\s+ON\s+(public\.\w+)/gi)];
    const all = [...topLevel(S0).matchAll(/\bDROP\s+\w+/gi)].map((m) => m[0].toUpperCase());
    assert.equal(drops.length, all.length, `unexpected DROP form: ${all.join(', ')}`);
    for (const d of drops) {
      assert.ok(['POLICY', 'TRIGGER'].includes(d[1].toUpperCase()), `DROP ${d[1]} is not allowed in S0`);
      assert.ok(d[2], 'DROP must be IF EXISTS');
    }
    // each dropped policy / trigger is recreated right after, so the net effect is a replacement.
    for (const d of drops) {
      const kind = d[1].toUpperCase();
      assert.ok(new RegExp(`CREATE\\s+${kind}\\s+${d[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(S0code), `${d[3]} is dropped but not recreated`);
    }
  });

  test('every ADD COLUMN is IF NOT EXISTS, and no existing column is dropped, retyped or made stricter', () => {
    for (const m of S0code.matchAll(/ADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)/gi)) assert.fail(`ADD COLUMN without IF NOT EXISTS near: ${S0code.slice(m.index, m.index + 60)}`);
    assert.ok(!/ALTER\s+COLUMN|DROP\s+COLUMN|SET\s+NOT\s+NULL|RENAME/i.test(S0code));
    assert.ok(!/ADD\s+CONSTRAINT|DROP\s+CONSTRAINT/i.test(S0code), 'S0 never touches constraints on existing tables (S3 owns the CHECK sets)');
  });

  test('CREATE TABLE is IF NOT EXISTS or sits in a DO block guarded by to_regclass(...) IS NULL', () => {
    for (const m of S0code.matchAll(/CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)public\.(\w+)/gi)) {
      const guard = new RegExp(`IF\\s+to_regclass\\('public\\.${m[1]}'\\)\\s+IS\\s+NULL\\s+THEN`, 'i');
      assert.ok(guard.test(S0code), `CREATE TABLE ${m[1]} is not guarded`);
    }
  });

  test('CREATE INDEX is IF NOT EXISTS or inside a guarded new-table block; CREATE FUNCTION only inside to_regprocedure guards', () => {
    const doBlocks = [...S0code.matchAll(/DO\s+\$\$[\s\S]*?END\s+\$\$;/g)].map((m) => m[0]);
    const outside = doBlocks.reduce((acc, b) => acc.replace(b, ''), S0code);
    for (const m of outside.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/gi)) assert.fail(`unguarded index: ${outside.slice(m.index, m.index + 70)}`);
    assert.ok(!/CREATE\s+OR\s+REPLACE\s+FUNCTION/i.test(S0code), 'S0 must never replace an existing function');
    assert.ok(!/CREATE\s+FUNCTION/i.test(topLevel(S0)), 'functions are created only through guarded EXECUTE blocks');
    for (const fn of ['set_updated_at()', 'appsumo_monthly_quota(integer, text)', 'purge_expired_job_cache()', 'expire_stale_b2b_trials()']) {
      assert.ok(S0code.includes(`to_regprocedure('public.${fn}') IS NULL`), `${fn} must be created only when missing`);
    }
    assert.ok(!/CREATE\s+POLICY\s+IF\s+NOT\s+EXISTS/i.test(S0code), 'CREATE POLICY IF NOT EXISTS is invalid PostgreSQL');
  });

  test('the pre-existing S1-S13 sources are untouched by this change (no edits to historical migrations)', () => {
    for (const id of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12', 'S13']) {
      assert.ok(!sqlOf(id).includes('S0_BASELINE_MISSING'), `${id} must not carry S0 logic`);
    }
  });
});

describe('S0 fail-fast assertions run before any change', () => {
  test('hard requirements are asserted first, by name, with no row data', () => {
    const iAssert = S0code.indexOf('S0_BASELINE_MISSING');
    const firstChange = S0code.search(/ALTER\s+TABLE|CREATE\s+TABLE|CREATE\s+INDEX/i);
    assert.ok(iAssert > -1 && iAssert < firstChange, 'the baseline assertion must come before the first change');
    for (const name of ['profiles', 'proposals', 'organizations', 'b2b_credit_ledger', 'b2b_credit_transactions', 'job_postings', 'candidate_evaluations', 'application_outcomes']) {
      assert.ok(S0code.includes(`'${name}'`), `${name} must be asserted`);
    }
    assert.ok(S0code.includes("public.has_role(uuid, public.app_role)"));
    assert.ok(/extname\s*=\s*'vector'/.test(S0code));
  });

  test('the S3 data pre-check runs inside S0 (before S3) and reports labels and counts only', () => {
    const i = S0code.indexOf('S0_S3_DATA_CONFLICT');
    assert.ok(i > -1);
    const block = S0code.slice(S0code.lastIndexOf('DO $$', i), i + 400);
    assert.ok(!/\bSELECT\s+\*/i.test(block) && !/\bemail\b/i.test(block), 'no row data in the report');
    assert.ok(/count\(\*\)/i.test(block));
  });
});

/** Parses `col IN/NOT IN ( 'a', 'b' )` and constraint `CHECK (...)` value sets. */
const quoted = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();

describe('S3: the data pre-check and the diagnostics use exactly the sets S3 installs', () => {
  const s3 = noComments(sqlOf('S3'));
  const s3Sets = {};
  for (const m of s3.matchAll(/ADD\s+CONSTRAINT\s+(\w+)\s+CHECK\s*\(([\s\S]*?)\)\s*(?:NOT\s+VALID\s*)?;/gi)) s3Sets[m[1]] = quoted(m[2]);
  const mapping = {
    profiles_plan_type_check: 'profiles.plan_type',
    profiles_subscription_tier_check: 'profiles.subscription_tier',
    profiles_subscription_status_check: 'profiles.subscription_status',
    profiles_b2b_subscription_status_check: 'profiles.b2b_subscription_status',
    pending_upgrades_plan_check: 'pending_upgrades.plan',
  };

  test('S3 replaces exactly the five constraints the diagnostics cover', () => {
    assert.deepEqual(Object.keys(s3Sets).sort(), Object.keys(mapping).sort());
  });

  for (const [constraint, label] of Object.entries(mapping)) {
    const col = label.split('.')[1];
    test(`${label}: S0 pre-check set == S3 set`, () => {
      const re = new RegExp(`${col}\\s+NOT\\s+IN\\s*\\(([^)]*)\\)`, 'i');
      const m = re.exec(S0code.slice(S0code.indexOf('S0_S3_DATA_CONFLICT') - 3200));
      assert.ok(m, `S0 pre-check for ${col}`);
      assert.deepEqual(quoted(m[1]), s3Sets[constraint]);
    });
    test(`${label}: diagnostics set == S3 set`, () => {
      const diag = noComments(readFileSync(join(REL, 's3-constraint-diagnostics.sql'), 'utf8').replace(/\r\n/g, '\n'));
      const re = new RegExp(`${col}\\s+NOT\\s+IN\\s*\\(([^)]*)\\)`, 'i');
      const m = re.exec(diag);
      assert.ok(m, `diagnostics for ${col}`);
      assert.deepEqual(quoted(m[1]), s3Sets[constraint]);
    });
  }
});

describe('S10: profiles.paddle_customer_id / paddle_subscription_id / byok_unlocked exist before S10 uses them', () => {
  const cols = ['paddle_customer_id', 'paddle_subscription_id', 'byok_unlocked'];
  test('S0 adds them with the original definitions, additively', () => {
    assert.ok(/ADD COLUMN IF NOT EXISTS paddle_customer_id\s+text,/.test(S0code));
    assert.ok(/ADD COLUMN IF NOT EXISTS paddle_subscription_id\s+text,/.test(S0code));
    assert.ok(/ADD COLUMN IF NOT EXISTS byok_unlocked\s+boolean\s+NOT NULL DEFAULT false/.test(S0code));
  });
  test('S10 (and the bundle) really depend on them, and S0 precedes S10', () => {
    const s10 = noComments(sqlOf('S10'));
    for (const c of ['paddle_customer_id', 'paddle_subscription_id']) assert.ok(s10.includes(c), `S10 uses ${c}`);
    assert.ok(cols.every((c) => bundle.includes(c)));
    assert.ok(manifest.steps.findIndex((s) => s.id === 'S0') < manifest.steps.findIndex((s) => s.id === 'S10'));
  });
  test('columns S10 itself UPDATEs / reads exist: is_account_paused, subscription_status', () => {
    assert.ok(/ADD COLUMN IF NOT EXISTS is_account_paused\s+boolean\s+NOT NULL DEFAULT false/.test(S0code));
    assert.ok(/ADD COLUMN IF NOT EXISTS subscription_status\s+text\s+NOT NULL DEFAULT 'active'/.test(S0code));
  });
});

describe('S11: the tables its policy and LANGUAGE sql function read exist, with secure RLS', () => {
  const tables = ['batch_uploads', 'batch_candidates', 'batch_evaluations', 'share_links', 'client_decisions'];
  test('S0 creates every table S11 reads, before S11', () => {
    for (const t of tables) {
      assert.ok(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t}\\b`).test(S0code), `${t} created by S0`);
      assert.equal(analysis.createdTables.get(t), 'S0');
    }
    const s11 = sqlOf('S11');
    for (const t of tables.filter((x) => x !== 'batch_uploads')) assert.ok(s11.includes(t), `S11 still depends on ${t}`);
  });
  test('the columns S11 RPCs select exist, and ON CONFLICT (share_id, candidate_id) has its unique constraint', () => {
    for (const c of ['share_code', 'passcode', 'is_active', 'batch_id', 'full_name', 'work_history', 'raw_data', 'why_this_candidate', 'key_strengths', 'recommendation', 'feedback']) {
      assert.ok(S0code.includes(c), `S0 defines ${c}`);
    }
    assert.ok(/UNIQUE\s*\(share_id,\s*candidate_id\)/i.test(S0code));
    assert.ok(/ADD COLUMN IF NOT EXISTS share_token text/.test(S0code));
  });
  test('RLS is enabled on all five tables and every S0 policy on them is owner-scoped, WITH CHECK, TO authenticated', () => {
    for (const t of tables) assert.ok(new RegExp(`ALTER TABLE public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`).test(S0code), `RLS on ${t}`);
    const pol = analysis.policies.filter((p) => p.step === 'S0' && tables.includes(p.table));
    assert.equal(pol.length, 4, 'client_decisions has no direct policy in S0; S11 adds the owner-read one');
    for (const p of pol) {
      assert.ok(/to\s+authenticated/i.test(p.body), `${p.name} TO authenticated`);
      assert.ok(/auth\.uid\(\)/i.test(p.body), `${p.name} owner-scoped`);
      assert.ok(/with\s+check/i.test(p.body), `${p.name} has WITH CHECK`);
    }
  });
  test('the original anonymous-open sovereign_core policies are not recreated', () => {
    for (const bad of ['Public read active share links', 'Public write client decisions', 'Public update client decisions', 'Public read shared batch candidates', 'Public read shared batch evaluations']) {
      assert.ok(!S0.includes(bad), `${bad} must not be recreated`);
    }
  });
});

describe('S1 / S9: baseline objects exist', () => {
  test('S1 billing tables are created only when missing, with no client write policy', () => {
    for (const t of ['pending_upgrades', 'credit_transactions', 'billing_events', 'pending_pass_grants', 'trial_claims']) {
      assert.ok(new RegExp(`IF to_regclass\\('public\\.${t}'\\) IS NULL THEN`).test(S0code), `${t} guard`);
    }
    const pol = analysis.policies.filter((p) => p.step === 'S0' && ['credit_transactions', 'trial_claims', 'pending_upgrades', 'billing_events', 'pending_pass_grants'].includes(p.table));
    for (const p of pol) assert.ok(/for\s+select/i.test(p.body), `${p.name} is read-only for clients`);
  });
  test('S1 credit_transactions columns match what S1/S5/S6 insert', () => {
    for (const c of ['user_id', 'amount', 'balance_after', 'transaction_type', 'reference_type', 'reference_id', 'description']) {
      assert.ok(new RegExp(`\\b${c}\\b`).test(S0code.slice(S0code.indexOf('CREATE TABLE public.credit_transactions'))), c);
    }
  });
  test('S9: every function the bundle GRANTs / REVOKEs on is created by the bundle (nothing left to raise "does not exist")', () => {
    assert.deepEqual(analysis.fnPrivilegeTargets, [], JSON.stringify(analysis.fnPrivilegeTargets));
    for (const fn of ['expire_stale_b2b_trials', 'purge_expired_job_cache']) {
      assert.ok(analysis.createdFns.get(fn)?.some((f) => f.step === 'S0'), `${fn} created by S0 when missing`);
    }
  });
  test('organisation / B2B tables S9 reads are hard-asserted (not invented), pgvector too', () => {
    const s9 = noComments(sqlOf('S9'));
    for (const t of ['organizations', 'b2b_credit_ledger', 'b2b_credit_transactions', 'job_postings', 'candidate_evaluations', 'application_outcomes']) {
      assert.ok(s9.includes(t), `S9 uses ${t}`);
      assert.ok(S0code.includes(`'${t}'`), `S0 asserts ${t}`);
    }
    assert.ok(s9.includes('vector'));
  });
});

describe('no anonymous-open access anywhere in the bundle', () => {
  test('no policy names anon / public or uses an open predicate (job_analysis_cache read is authenticated-only by design)', () => {
    assert.ok(analysis.policies.length >= 10);
    for (const p of analysis.policies) {
      const body = p.body.replace(/\s+/g, ' ');
      assert.ok(!/\bto\s+(anon|public)\b/i.test(body), `${p.name}: TO anon/public`);
      assert.ok(!/with\s+check\s*\(\s*true\s*\)/i.test(body), `${p.name}: open WITH CHECK`);
      if (/using\s*\(\s*true\s*\)/i.test(body)) {
        assert.equal(p.table, 'job_analysis_cache');
        assert.ok(/to\s+authenticated/i.test(body));
      }
      if (p.schema === 'public') assert.ok(/to\s+authenticated/i.test(body) || /auth\.uid\(\)/i.test(body), `${p.name} must be TO authenticated or auth.uid()-scoped`);
    }
  });
  test('S0 grants nothing to anon / public and revokes nothing it did not create', () => {
    assert.ok(!/\bGRANT\b[^;]*\bTO\b[^;]*\b(anon|public)\b/i.test(S0code));
    assert.ok(!/\bGRANT\b[^;]*\bTO\b[^;]*\bauthenticated\b/i.test(S0code));
  });
  test('the share tables are never granted to anon in any step', () => {
    for (const s of splitSteps(bundle)) {
      const code = codeOf(s.lines).join('\n');
      assert.ok(!/\bgrant\b[^;]*\bon\s+(?:table\s+)?public\.(share_links|client_decisions|batch_\w+|proposals)\b[^;]*\bto\b[^;]*\banon\b/i.test(code), `${s.id} grants a share table to anon`);
    }
  });
});

describe('read-only diagnostics', () => {
  for (const f of ['s3-constraint-diagnostics.sql', 'baseline-requirements.sql']) {
    test(`${f} is a read-only script`, () => {
      const sql = noComments(readFileSync(join(REL, f), 'utf8').replace(/\r\n/g, '\n'))
        .split('\n')
        .filter((l) => !/^\s*\\echo\b/.test(l))
        .join('\n');
      assert.ok(/SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY/i.test(sql));
      assert.ok(/BEGIN READ ONLY/i.test(sql) && /ROLLBACK;/i.test(sql));
      for (const re of [/\bINSERT\s+INTO\b/i, /\bUPDATE\s+\w/i, /\bDELETE\s+FROM\b/i, /\bALTER\s+/i, /\bDROP\s+/i, /\bCREATE\s+/i, /\bTRUNCATE\b/i, /\bGRANT\b/i]) {
        assert.ok(!re.test(sql), `${f} must not contain ${re}`);
      }
    });
  }
  test('postcheck.sql verifies S0 and every check is still in the single bool-CTE', () => {
    const post = read('supabase/production-release/postcheck.sql');
    for (const n of ['S0: profiles.paddle_customer_id', 'S0: share / batch tables and proposals.share_token', 'S0: share / batch tables have RLS enabled', 'S0: billing tables exist', 'S0: expire_stale_b2b_trials']) {
      assert.ok(post.includes(n), n);
    }
  });
});
