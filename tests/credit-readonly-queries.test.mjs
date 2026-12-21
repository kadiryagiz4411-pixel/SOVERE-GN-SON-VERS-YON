/**
 * supabase/production-release/credit-discrepancy-readonly.sql must stay strictly read-only and free of personal data.
 * (Its behaviour on real PostgreSQL is proven by the local harness; this test guards the text.)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = readFileSync(join(ROOT, 'supabase', 'production-release', 'credit-discrepancy-readonly.sql'), 'utf8');
const code = raw.replace(/--[^\n]*/g, '');
const noStrings = code.replace(/\$q\$[\s\S]*?\$q\$/g, (m) => m).replace(/'(?:[^']|'')*'/g, "''");

describe('credit-discrepancy-readonly.sql', () => {
  test('contains no statement that can write or change anything', () => {
    for (const word of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'ALTER', 'CREATE', 'DROP', 'GRANT', 'REVOKE', 'COPY', 'VACUUM', 'REINDEX', 'COMMENT', 'MERGE', 'CALL', 'EXECUTE', 'DO']) {
      assert.doesNotMatch(noStrings, new RegExp(`\\b${word}\\b`, 'i'), `${word} must not appear`);
    }
    assert.doesNotMatch(noStrings, /\b(BEGIN|COMMIT|ROLLBACK|SET)\b/i);
    assert.doesNotMatch(code, /\b(pg_sleep|set_config|nextval|setval|lo_import|dblink|pg_terminate|pg_cancel)\b/i);
  });

  test('every statement starts with SELECT or WITH', () => {
    const statements = code.split(';').map((s) => s.trim()).filter(Boolean);
    assert.ok(statements.length >= 7, 'Q0, Q0b, Q1, Q2, Q3, Q4, Q5');
    for (const s of statements) assert.match(s, /^(SELECT|WITH)\b/i, s.slice(0, 60));
  });

  test('dynamic SQL is limited to read-only SELECT text and goes through to_regclass guards', () => {
    for (const m of code.matchAll(/query_to_xml\(\s*(\$q\$[\s\S]*?\$q\$|format\(\s*'([^']*)')/g)) {
      const inner = m[1];
      assert.match(inner, /(\$q\$\s*(WITH|SELECT)|SELECT count\(\*\))/i);
    }
    assert.ok((code.match(/to_regclass\('public\./g) || []).length >= 6);
  });

  test('prints no identifier, e-mail, description or reference', () => {
    const select = code.split('Q1:')[1] || '';
    assert.doesNotMatch(select, /j->>'(email|id|user_id|full_name|description|reference_id|paddle_customer_id|paddle_subscription_id)'\s+AS/i);
    assert.doesNotMatch(code, /->>'(email|full_name|description|reference_id)'/i);
    assert.doesNotMatch(code, /\b(FROM|JOIN)\s+auth\.users\b/i); // trigger NAMES on auth.users are read from pg_trigger only
  });

  test('explains how to run it and what the result decides', () => {
    assert.match(raw, /PRODUCTION project -> SQL Editor/);
    assert.match(raw, /ONE query at a time/);
    assert.match(raw, /never by an automatic synchronisation/);
  });
});
