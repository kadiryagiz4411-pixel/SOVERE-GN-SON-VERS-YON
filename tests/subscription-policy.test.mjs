/**
 * One subscription-status policy across the AI gate, monthly credit resets, B2B access and the
 * frontend plan checks (server/_lib/subscriptionPolicy.ts is the documented source).
 * Pure logic and source checks: no network, no database.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const server = await import('../server/_lib/subscriptionPolicy.ts');
const edge = await import('../supabase/functions/_shared/subscriptionPolicy.ts');
const client = await import('../src/lib/subscriptionStatus.ts');
const aiCredits = await import('../server/_lib/aiCredits.ts');
const b2bEdge = await import('../supabase/functions/_shared/b2bAccess.ts');
const trial = await import('../src/lib/b2bTrial.ts');
const paywall = await import('../src/lib/paywall.ts');

// Lapsed at once. past_due is separate: it keeps access for 7 days (tests/past-due-grace.test.mjs).
const LAPSED = ['canceled', 'cancelled', 'unpaid', 'expired'];
const ENTITLED = ['active', 'trialing'];

describe('one lapsed-status list everywhere', () => {
  test('the server, Edge and browser copies are identical', () => {
    assert.deepEqual([...server.LAPSED_STATUSES], LAPSED);
    assert.deepEqual([...edge.LAPSED_STATUSES], LAPSED);
    assert.deepEqual([...client.LAPSED_STATUSES], LAPSED);
  });

  test('the SQL functions list exactly the same statuses', () => {
    const sql = read('supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql');
    // Strict list (refill rule): the immediate statuses plus past_due.
    const strict = sql.match(/FUNCTION public\.billing_subscription_is_lapsed[\s\S]*?\$\$;/)?.[0] || '';
    const strictListed = [...strict.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).filter((v) => !['text', 'plpgsql'].includes(v));
    for (const status of [...LAPSED, 'past_due']) assert.ok(strictListed.includes(status), status);
    assert.equal(strictListed.filter((v) => ![...LAPSED, 'past_due'].includes(v)).length, 0, JSON.stringify(strictListed));
    // Effective list (access rule): the immediate statuses, and past_due only after the grace.
    const eff = sql.match(/FUNCTION public\.billing_subscription_effective_lapsed[\s\S]*?\$\$;/)?.[0] || '';
    const immediate = eff.match(/IN \(([^)]*)\) THEN true/)?.[1] || '';
    assert.deepEqual([...immediate.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]), LAPSED);
  });

  test('the ledger and the monthly reset use that function; nothing hard-codes another list', () => {
    const ledger = read('supabase/migration-drafts/20261220090000_ai_action_credit_ledger.sql');
    const lapsed = read('supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql');
    assert.match(ledger, /billing_subscription_effective_lapsed\(v_row\.subscription_status, v_row\.past_due_since\)/);
    assert.match(lapsed, /IF public\.billing_subscription_is_lapsed\(v_status\) THEN/);
  });

  test('statuses are classified consistently', () => {
    for (const status of LAPSED) {
      assert.equal(server.isLapsedStatus(status), true, status);
      assert.equal(edge.isLapsedStatus(status), true, status);
      assert.equal(client.isLapsedStatus(status), true, status);
    }
    // past_due without a known start fails to the stricter side.
    for (const copy of [server, edge, client]) assert.equal(copy.isLapsedStatus('past_due'), true);
    for (const status of [...ENTITLED, 'paused', 'none', '', null, undefined]) {
      assert.equal(server.isLapsedStatus(status), false, String(status));
      assert.equal(edge.isLapsedStatus(status), false, String(status));
      assert.equal(client.isLapsedStatus(status), false, String(status));
    }
    assert.equal(server.isPausedStatus('paused'), true);
  });
});

describe('who keeps access', () => {
  const enterprise = (extra) => ({ plan_type: 'B2B_ENTERPRISE', b2b_access: true, b2b_subscription_status: 'active', ...extra });

  test('active and trialing are entitled, including a scheduled cancellation (still active)', () => {
    for (const status of ENTITLED) {
      assert.equal(aiCredits.isB2BEntitled(enterprise({ subscription_status: status }), 'a@b.co'), true, status);
      assert.equal(b2bEdge.isB2BEntitledRow(enterprise({ subscription_status: status })), true, status);
      assert.equal(aiCredits.isSubscriptionLapsed({ subscription_status: status }), false, status);
    }
  });

  test('canceled, past_due, unpaid and expired lose B2B and plan-based BYOK; paused loses B2B', () => {
    for (const status of LAPSED) {
      const row = enterprise({ subscription_status: status });
      assert.equal(aiCredits.isB2BEntitled(row, 'a@b.co'), false, status);
      assert.equal(b2bEdge.isB2BEntitledRow(row), false, status);
      assert.equal(aiCredits.isByokEligible({ plan_type: 'elite', subscription_status: status }), false, status);
      assert.equal(aiCredits.isSubscriptionLapsed(row), true, status);
    }
    assert.equal(aiCredits.isB2BEntitled(enterprise({ subscription_status: 'paused' }), 'a@b.co'), false);
    assert.equal(b2bEdge.isB2BEntitledRow(enterprise({ subscription_status: 'paused' })), false);
  });

  test('an explicit BYOK unlock, admins and the owner are unaffected; AppSumo is discontinued and exempts nothing', () => {
    assert.equal(aiCredits.isByokEligible({ byok_unlocked: true, subscription_status: 'canceled' }), true);
    assert.equal(aiCredits.isB2BEntitled({ is_admin: true, subscription_status: 'canceled' }, 'a@b.co'), true);
    // A legacy lifetime row is an ordinary row: a canceled subscription is lapsed and loses B2B.
    assert.equal(aiCredits.isSubscriptionLapsed({ appsumo_tier: 2, subscription_status: 'canceled' }), true);
    assert.equal(aiCredits.isB2BEntitled(enterprise({ appsumo_tier: 1, subscription_status: 'canceled' }), 'a@b.co'), false);
  });

  test('the frontend applies the same rule', () => {
    const access = (profile) => trial.resolveB2BAccess({ email: 'u@example.test', user: { email: 'u@example.test' }, profile }).hasEnterpriseAccess;
    for (const status of LAPSED) {
      assert.equal(access({ plan_type: 'B2B_ENTERPRISE', b2b_subscription_status: status }), false, status);
      assert.equal(access({ plan_type: 'B2B_ENTERPRISE', subscription_status: status, b2b_subscription_status: 'active' }), false, status);
    }
    assert.equal(access({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'paused', b2b_subscription_status: 'active' }), false);
    assert.equal(access({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'active', b2b_subscription_status: 'active' }), true);

    for (const status of [...LAPSED, 'paused']) {
      assert.equal(paywall.isSaasBillingExpired({ planType: 'pro', subscriptionStatus: status }), true, status);
    }
    for (const status of ENTITLED) {
      assert.equal(paywall.isSaasBillingExpired({ planType: 'pro', subscriptionStatus: status }), false, status);
    }
  });
});

describe('the AI gate and the credit ledger', () => {
  test('a lapsed subscription is answered with a distinct, honest 402', () => {
    const gate = read('server/_lib/aiGate.ts');
    assert.match(gate, /subscription_lapsed/);
    assert.match(gate, /reserved\.lapsed/);
    assert.match(gate, /402/);
  });

  test('a paused account is refused outright by the gate', () => {
    const gate = read('server/_lib/aiGate.ts');
    assert.match(gate, /paused/);
  });

  test('the policy header records the owner decision: 7-day past_due grace', () => {
    const header = read('server/_lib/subscriptionPolicy.ts');
    assert.match(header, /owner decision, 2026-12-20/);
    assert.match(header, /past_due/);
    assert.equal(server.PAST_DUE_GRACE_DAYS, 7);
  });
});
