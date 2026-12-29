import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const draft = readFileSync(join(ROOT, 'supabase/migration-drafts/pending/20261229010000_revoke_client_credit_deduction.sql'), 'utf8');

describe('client credit deduction revoke draft', () => {
  test('removes authenticated execute and leaves service_role, without touching balances', () => {
    assert.match(draft, /REVOKE ALL ON FUNCTION public\.deduct_monthly_credit\(uuid, integer\) FROM PUBLIC, anon, authenticated/);
    assert.match(draft, /GRANT EXECUTE ON FUNCTION public\.deduct_monthly_credit\(uuid, integer\) TO service_role/);
    assert.match(draft, /REVOKE ALL ON FUNCTION public\.apply_credit_change\(uuid, integer, text, text, text, text\) FROM PUBLIC, anon, authenticated/);
    assert.match(draft, /GRANT EXECUTE ON FUNCTION public\.apply_credit_change\(uuid, integer, text, text, text, text\) TO service_role/);
    assert.doesNotMatch(draft, /UPDATE public\.profiles|remaining_credits\s*=/);
    assert.match(draft, /tgexkepjmxydhmahhcnd/);
    assert.doesNotMatch(draft, /INSERT |UPDATE |DELETE |ALTER |DROP |CREATE /);
  });
});
