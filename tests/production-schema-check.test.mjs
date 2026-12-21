/**
 * supabase/production-release/production-schema-check.sql is meant to be pasted into the Production SQL Editor.
 * These checks are static (no database): it is ONE read-only statement, it has no write or transaction statement,
 * it lists what every release step must leave behind, and it never selects personal data.
 * The behaviour on real PostgreSQL 17 is proven by supabase/migration-drafts/isolated-db/real-postgres/schema-check-test.mjs.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const sql = read('supabase/production-release/production-schema-check.sql');

/** Executable text only: comments removed, quoted strings and dollar bodies blanked. */
function executable(text) {
  const noComments = text.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n');
  return noComments.replace(/\$([a-z]*)\$[\s\S]*?\$\1\$/gi, "''").replace(/'(?:[^']|'')*'/g, "''");
}

describe('production-schema-check.sql', () => {
  const body = executable(sql);

  test('is a single SELECT statement (one trailing semicolon, starts with WITH)', () => {
    assert.match(body.trim(), /^WITH\b/);
    assert.equal((body.match(/;/g) || []).length, 1, 'exactly one statement terminator');
    assert.match(body.trim(), /;$/);
  });

  test('contains no write, DDL, privilege or transaction statement', () => {
    const bad = body.match(/\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|ALTER\s+\w+|CREATE\s+\w+|DROP\s+\w+|TRUNCATE\b|GRANT\b|REVOKE\b|COMMIT\b|BEGIN\b|ROLLBACK\b|SET\s+(LOCAL|SESSION|ROLE)\b|COPY\b|VACUUM\b|REINDEX\b|CALL\b|DO\b|EXECUTE\b|SELECT\s+[\w.]*\s*(set_config|pg_terminate|pg_cancel|nextval|setval|lo_)\w*\()/i);
    assert.equal(bad, null, `forbidden statement: ${bad && bad[0]}`);
  });

  test('only dynamic SQL is read-only counting and history reading', () => {
    const dynamic = [...sql.matchAll(/query_to_xml\(([^;]*?),\s*(?:false|true),\s*(?:false|true),\s*''\)/g)];
    assert.ok(dynamic.length >= 2);
    const sources = sql.match(/query_to_xml\('SELECT version, name FROM supabase_migrations\.schema_migrations[^']*(?:''[^']*)*'/g) || [];
    assert.equal(sources.length, 1);
  });

  test('never selects personal or secret columns', () => {
    const all = sql.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n');
    // The expected-object list names schema columns; what is READ starts after it.
    const code = all.slice(all.indexOf('actual(kind, name, detail) AS ('));
    assert.ok(code.length > 1000);
    assert.doesNotMatch(code, /\b(email|full_name|encrypted_password|raw_user_meta_data|raw_app_meta_data|access_token|refresh_token|license_key|passcode|secret_key|api_key)\b/i);
    assert.doesNotMatch(code, /\bprosrc\b(?!\s*,\s*E'\\r')/, 'function bodies are only hashed, never selected');
    assert.match(code, /md5\(replace\(p\.prosrc/);
  });

  test('covers every release step, the held H2 and the S0 prerequisites', () => {
    const manifest = JSON.parse(read('supabase/production-release/manifest.json'));
    const ids = [...manifest.steps.map((s) => s.id), ...[].concat(manifest.held).map((h) => h.id)];
    for (const id of ids) assert.ok(new RegExp(`\\('${id}',\\d+,'`).test(sql), `step ${id} is listed`);
    assert.ok(ids.includes('S0') && ids.includes('S14') && ids.includes('H2'));
    for (const t of ['profiles', 'proposals', 'organizations', 'b2b_credit_ledger', 'job_postings']) assert.ok(sql.includes(`('table','${t}','PREREQ'`), `prerequisite ${t}`);
    // objects each step introduces
    for (const probe of ["'function','ai_action_reserve(", "'table','billing_fulfillment_keys'", "'column','profiles.past_due_since'", "'function','set_org_branding(", "'table','appsumo_legacy_holders'"]) {
      assert.ok(sql.includes(probe), `expects ${probe}`);
    }
  });

  test('says how to run it and where', () => {
    assert.match(sql, /SQL Editor/);
    assert.match(sql, /ONE SELECT statement/);
    assert.match(read('supabase/production-release/production-schema-check.GUIDE.md'), /Decision rules/);
  });
});
