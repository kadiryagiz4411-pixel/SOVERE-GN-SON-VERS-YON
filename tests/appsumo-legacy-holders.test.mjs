/**
 * AppSumo (owner decision 2026-12-20): new redemption is closed, legitimate lifetime holders keep their rights,
 * nobody is revoked without an inventory. The ONLY signal the application honours is profiles.legacy_lifetime_tier,
 * a database-maintained copy of the registry appsumo_legacy_holders (seeded only from redeemed codes).
 * Plan labels and appsumo_* flags on a profile grant nothing. Database behaviour: isolated-db/appsumo-test.mjs.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const server = await import('../server/_lib/subscriptionPolicy.ts');
const aiCredits = await import('../server/_lib/aiCredits.ts');
const planRank = await import('../src/lib/planRank.ts');
const b2bEdge = await import('../supabase/functions/_shared/b2bAccess.ts');

const EMAIL = 'holder@example.com';

describe('legacy lifetime tier is honoured only through the trusted column', () => {
  test('legacyLifetimeTier clamps to 0..3', () => {
    for (const [input, tier] of [[null, 0], [undefined, 0], ['x', 0], [-1, 0], [0, 0], [1, 1], ['2', 2], [3, 3], [9, 3], [2.9, 2]]) {
      assert.equal(server.legacyLifetimeTier(input), tier, String(input));
    }
  });

  test('each tier maps to the matching feature rank in the browser', () => {
    assert.equal(planRank.planFeatureRank({ legacy_lifetime_tier: 1 }), 1);
    assert.equal(planRank.planFeatureRank({ legacy_lifetime_tier: 2 }), 2);
    assert.equal(planRank.planFeatureRank({ legacy_lifetime_tier: 3 }), 3);
    assert.equal(planRank.planFeatureRank({ legacy_lifetime_tier: 0 }), 0);
  });

  test('a lifetime holder is not subject to subscription lapse', () => {
    const row = { legacy_lifetime_tier: 2, subscription_status: 'canceled' };
    assert.equal(planRank.planFeatureRank(row), 2);
    assert.equal(aiCredits.isProPlusEntitled(row, EMAIL, true), true);
  });

  test('a paid plan above the lifetime tier still wins', () => {
    assert.equal(planRank.planFeatureRank({ legacy_lifetime_tier: 1, plan_type: 'pro', subscription_status: 'active' }), 2);
  });

  test('server entitlements follow the tier: Pro+ from 2, BYOK and B2B from 3', () => {
    const t = (n) => ({ legacy_lifetime_tier: n });
    assert.equal(aiCredits.isProPlusEntitled(t(1), EMAIL, true), false);
    assert.equal(aiCredits.isProPlusEntitled(t(2), EMAIL, true), true);
    assert.equal(aiCredits.isByokEligible(t(2)), false);
    assert.equal(aiCredits.isByokEligible(t(3)), true);
    assert.equal(aiCredits.isB2BEntitled(t(2), EMAIL, true), false);
    assert.equal(aiCredits.isB2BEntitled(t(3), EMAIL, true), true);
  });

  test('plan labels and appsumo flags alone grant nothing (forged or stale profiles)', () => {
    for (const row of [
      { plan_type: 'appsumo_tier3' },
      { plan_type: 'appsumo_b2b' },
      { subscription_tier: 'appsumo_tier2', is_appsumo_lifetime: true },
      { plan_type: 'appsumo', appsumo_tier: 3 },
    ]) {
      assert.equal(planRank.planFeatureRank(row), 0, JSON.stringify(row));
      assert.equal(aiCredits.isProPlusEntitled(row, EMAIL, true), false, JSON.stringify(row));
      assert.equal(aiCredits.isB2BEntitled(row, EMAIL, true), false, JSON.stringify(row));
      assert.equal(aiCredits.isByokEligible(row), false, JSON.stringify(row));
    }
  });

  test('the Edge B2B gate honours tier 3 and nothing below', () => {
    assert.equal(b2bEdge.isB2BEntitledRow({ legacy_lifetime_tier: 3 }), true);
    assert.equal(b2bEdge.isB2BEntitledRow({ legacy_lifetime_tier: 2 }), false);
    assert.equal(b2bEdge.isB2BEntitledRow({ plan_type: 'appsumo_b2b' }), false);
  });
});

describe('redemption is closed, history and holders are kept (migration S12)', () => {
  const sql = read('supabase/migration-drafts/20261221010000_appsumo_close_redemption_preserve_holders.sql');
  const code = sql.replace(/--.*$/gm, '');

  test('a trigger rejects every new redemption, whoever the caller is', () => {
    assert.match(code, /aa_appsumo_block_new_redemption/);
    assert.match(code, /APPSUMO_REDEMPTION_CLOSED/);
  });

  test('clients lose every write on the code table and every redeem / generate function', () => {
    assert.match(code, /REVOKE ALL ON public\.appsumo_codes FROM anon, authenticated/);
    for (const fn of ['redeem_appsumo_code', 'redeem_stacking_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits']) {
      assert.ok(code.includes(`'${fn}'`), fn);
    }
  });

  test('the registry is service-role only and seeded from redeemed codes, never from a profile flag', () => {
    assert.match(code, /CREATE TABLE IF NOT EXISTS public\.appsumo_legacy_holders/);
    assert.match(code, /ENABLE ROW LEVEL SECURITY/);
    assert.match(code, /COALESCE\(j->>'redeemed_by', j->>'redeemed_by_user_id', j->>'user_id'\)/);
    assert.match(code, /is_redeemed[\s\S]{0,90}status[\s\S]{0,30}redeemed/);
    assert.equal(/FROM public\.profiles[^;]*appsumo/i.test(code.replace(/legacy_lifetime_tier/g, '')), false);
  });

  test('end users cannot write the trusted column', () => {
    assert.match(code, /yz_guard_legacy_lifetime_tier/);
    assert.match(code, /IF current_user IN \('anon', 'authenticated'\) THEN/);
    assert.equal(/billing_request_is_end_user\(\)/.test(code), false, 'browser roles cannot execute it, so a caller-run trigger must not call it');
  });

  test('nothing is deleted, dropped or truncated', () => {
    assert.equal(/\b(DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE)\b/i.test(code), false);
  });

  test('the revoke-everyone draft is kept as superseded and is in no bundle', () => {
    const manifest = JSON.parse(read('supabase/production-release/manifest.json'));
    // Only the unrehearsed organization draft (H2) is held; the AppSumo revoke-everyone draft is not.
    assert.deepEqual(manifest.held.map((h) => h.id), ['H2']);
    assert.ok(!manifest.held.some((h) => /appsumo/i.test(h.file)));
    assert.ok(manifest.steps.some((s) => s.file.endsWith('20261221010000_appsumo_close_redemption_preserve_holders.sql')));
    assert.ok(manifest.superseded.some((s) => s.file.includes('superseded/20261220130000_appsumo_deactivation.sql')));
    assert.equal(/is_appsumo_lifetime_profile[^;]{0,300}SELECT false/.test(read('supabase/production-release/production-bundle.sql')), false);
  });
});
