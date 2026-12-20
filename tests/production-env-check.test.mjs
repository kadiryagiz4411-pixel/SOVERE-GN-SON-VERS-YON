/**
 * The Production env preflight must accept a correct Production set and reject every Sandbox leak.
 * Fixtures are synthetic; no real credential appears here.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { emptyLegalFields } from '../scripts/checkLegalReadiness.mjs';
import {
  checkProductionEnv, parseEnvFile, PRODUCTION_SUPABASE_REF, SANDBOX_SUPABASE_REF,
} from '../scripts/checkProductionEnv.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (ref, role) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ref, role })}.signature-fixture`;
const price = (n) => `pri_01fixture${String(n).padStart(12, '0')}`;

function goodEnv() {
  const anon = jwt(PRODUCTION_SUPABASE_REF, 'anon');
  return {
    PADDLE_ENV: 'production',
    VITE_PADDLE_ENV: 'production',
    VITE_PADDLE_CLIENT_TOKEN: 'live_fixtureclienttoken0123456789',
    PADDLE_API_KEY: 'pdl_live_apikey_fixture',
    PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_fixture_secret',
    PADDLE_PRICE_STARTER_MONTHLY: price(1), PADDLE_PRICE_STARTER_ANNUAL: price(2),
    PADDLE_PRICE_PRO_MONTHLY: price(3), PADDLE_PRICE_PRO_ANNUAL: price(4),
    PADDLE_PRICE_ELITE_MONTHLY: price(5), PADDLE_PRICE_ELITE_ANNUAL: price(6),
    PADDLE_PRICE_AGENCY_MONTHLY: price(7), PADDLE_PRICE_AGENCY_ANNUAL: price(8),
    PADDLE_PRICE_SINGLE_PASS: price(9),
    SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co`,
    VITE_SUPABASE_URL: `https://${PRODUCTION_SUPABASE_REF}.supabase.co`,
    SUPABASE_ANON_KEY: anon,
    VITE_SUPABASE_ANON_KEY: anon,
    SUPABASE_SERVICE_ROLE_KEY: jwt(PRODUCTION_SUPABASE_REF, 'service_role'),
    OPENAI_API_KEY: 'sk-fixture-openai-key-0123456789',
    GUEST_QUOTA_SECRET: 'guest-fixture-secret-0123456789-abcdefghij',
    OWNER_EMAILS: 'owner@example.test',
    VITE_APP_URL: 'https://www.sovereignapp.pro',
  };
}

const failing = (env) => checkProductionEnv(env).filter((r) => !r.ok && r.level === 'error').map((r) => r.name);

describe('production env preflight', () => {
  test('a correct Production set passes with no blocking failure', () => {
    assert.deepEqual(failing(goodEnv()), []);
  });

  test('Paddle Sandbox credentials are rejected', () => {
    const env = { ...goodEnv(), PADDLE_ENV: 'sandbox', VITE_PADDLE_ENV: 'sandbox',
      VITE_PADDLE_CLIENT_TOKEN: 'test_sandboxtoken0123456789', PADDLE_API_KEY: 'pdl_sdbx_apikey_fixture' };
    const names = failing(env);
    for (const n of ['PADDLE_ENV', 'VITE_PADDLE_ENV', 'VITE_PADDLE_CLIENT_TOKEN', 'PADDLE_API_KEY']) {
      assert.ok(names.includes(n), `${n} should fail`);
    }
  });

  test('a Product ID or a duplicated price is rejected', () => {
    assert.ok(failing({ ...goodEnv(), PADDLE_PRICE_PRO_ANNUAL: 'pro_01fixtureproduct000000' }).includes('PADDLE_PRICE_PRO_ANNUAL'));
    assert.ok(failing({ ...goodEnv(), PADDLE_PRICE_PRO_ANNUAL: price(3) }).includes('PADDLE_PRICE_* uniqueness'));
  });

  test('a missing price is rejected', () => {
    const env = goodEnv();
    delete env.PADDLE_PRICE_SINGLE_PASS;
    assert.ok(failing(env).includes('PADDLE_PRICE_SINGLE_PASS'));
  });

  test('the Sandbox Supabase project is rejected anywhere it appears', () => {
    const env = { ...goodEnv(), SUPABASE_URL: `https://${SANDBOX_SUPABASE_REF}.supabase.co`, VITE_SUPABASE_URL: `https://${SANDBOX_SUPABASE_REF}.supabase.co`,
      SUPABASE_ANON_KEY: jwt(SANDBOX_SUPABASE_REF, 'anon'), VITE_SUPABASE_ANON_KEY: jwt(SANDBOX_SUPABASE_REF, 'anon') };
    const names = failing(env);
    assert.ok(names.includes('SUPABASE_URL'));
    assert.ok(names.includes('SANDBOX project not referenced'));
    assert.ok(names.includes('SUPABASE_ANON_KEY'));
  });

  test('a service-role key exposed through a VITE_ variable is rejected', () => {
    const env = goodEnv();
    env.VITE_LEAK = env.SUPABASE_SERVICE_ROLE_KEY;
    assert.ok(failing(env).includes('No service-role key in a VITE_ variable'));
  });

  test('guest secret must be long and dedicated; OpenAI key must stay server-side', () => {
    assert.ok(failing({ ...goodEnv(), GUEST_QUOTA_SECRET: 'short' }).includes('GUEST_QUOTA_SECRET'));
    const env = goodEnv();
    env.GUEST_QUOTA_SECRET = env.PADDLE_WEBHOOK_SECRET.padEnd(40, 'x');
    env.PADDLE_WEBHOOK_SECRET = env.GUEST_QUOTA_SECRET;
    assert.ok(failing(env).includes('GUEST_QUOTA_SECRET'));
    assert.ok(failing({ ...goodEnv(), VITE_OPENAI_API_KEY: 'sk-leak-0123456789' }).includes('No public OpenAI key'));
  });

  test('results never contain secret values', () => {
    const env = goodEnv();
    const text = JSON.stringify(checkProductionEnv({ ...env, PADDLE_API_KEY: 'pdl_sdbx_SECRETVALUE' }));
    assert.doesNotMatch(text, /SECRETVALUE/);
  });

  test('env files are parsed without evaluating anything', () => {
    const parsed = parseEnvFile('# c\nA=1\nexport B="two words"\nC=\'x\'\n  D = y  \nbad line\n');
    assert.deepEqual(parsed, { A: '1', B: 'two words', C: 'x', D: 'y' });
  });
});

describe('legal readiness gate', () => {
  const filled = `export const SELLER_PROFILE = { legalName: 'A B', businessAddress: '1 Road', supportPhone: '1', contactEmail: 'a@b.c', supportEmail: 'a@b.c', legalEmail: 'a@b.c', privacyEmail: 'a@b.c' } as const;
export const RETENTION_PROFILE = { accountData: '1y', uploadedDocuments: '1y', applicationData: '1y', billingRecords: '7y' } as const;`;

  test('passes when every field is filled', () => {
    assert.deepEqual(emptyLegalFields(filled), []);
  });

  test('lists every empty seller and retention field', () => {
    const empty = filled.replace("businessAddress: '1 Road'", "businessAddress: ''").replace("billingRecords: '7y'", "billingRecords: ' '");
    assert.deepEqual(emptyLegalFields(empty), ['SELLER_PROFILE.businessAddress', 'RETENTION_PROFILE.billingRecords']);
  });
});