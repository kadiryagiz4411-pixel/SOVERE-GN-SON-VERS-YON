/**
 * Credit allocation, guest claim, idempotency, and Sandbox RPC security tests.
 * No network and no database writes.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const credits = await import('../server/_lib/planCredits.ts');

const COMPAT = readFileSync(join(ROOT, 'supabase/migrations/20261219090000_sandbox_billing_plan_compatibility.sql'), 'utf8');
const ENTITLE = readFileSync(join(ROOT, 'supabase/migrations/20261219100000_sandbox_billing_entitlements.sql'), 'utf8');
const SECURITY = readFileSync(join(ROOT, 'supabase/migrations/20261219110000_sandbox_billing_rpc_security.sql'), 'utf8');
const ALIAS = readFileSync(join(ROOT, 'supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql'), 'utf8');

const LIMITS = {
  standard: 500,
  pro: 2500,
  elite: 5000,
  B2B_ENTERPRISE: 10000,
};

function guestClaim(profile, pending) {
  const next = { ...profile };
  const keys = new Set(profile.fulfillmentKeys || []);
  for (const row of pending) {
    if (row.plan === 'single_pass') {
      const key = `single_pass:${row.sale_id}`;
      if (!keys.has(key)) {
        keys.add(key);
        next.single_pass_credits = Number(next.single_pass_credits || 0) + 1;
        if (['free', '', 'none', 'trial'].includes(String(next.plan_type || 'free').toLowerCase())) {
          next.plan_type = 'single_pass';
        }
        if (['basic', 'free', '', 'none', 'trial'].includes(String(next.subscription_plan || 'free').toLowerCase())) {
          next.subscription_plan = 'single_pass';
        }
      }
      continue;
    }
    const grantKey = credits.pendingGrantKey({
      saleId: row.sale_id,
      plan: row.plan,
      period: row.period || 'monthly',
      periodStart: row.periodStart,
    });
    const already = keys.has(grantKey);
    if (!already) keys.add(grantKey);
    const currentPlan = credits.isPaidSaasPlan(next.plan_type)
      ? next.plan_type
      : (credits.isPaidSaasPlan(next.subscription_plan) ? next.subscription_plan : next.plan_type);
    const allocated = credits.allocateSubscriptionCredits({
      currentPlan,
      currentLimit: Number(next.monthly_credit_limit || 0),
      currentRemaining: Number(next.remaining_credits ?? next.credits_remaining ?? next.credits_balance ?? 0),
      nextPlan: row.plan,
      nextPeriod: row.period || 'monthly',
      grantAlreadyApplied: already,
    });
    next.plan_type = row.plan;
    next.subscription_plan = row.plan;
    next.subscription_tier = row.plan === 'B2B_ENTERPRISE' ? 'enterprise' : row.plan;
    next.subscription_status = 'active';
    next.billing_period = row.period === 'yearly' ? 'yearly' : 'monthly';
    next.monthly_credit_limit = allocated.monthlyCreditLimit;
    const syncedRemaining = allocated.reason === 'duplicate'
      ? Number(next.remaining_credits ?? next.credits_remaining ?? next.credits_balance ?? 0)
      : allocated.remainingCredits;
    next.remaining_credits = syncedRemaining;
    next.credits_remaining = syncedRemaining;
    next.credits_balance = syncedRemaining;
    if (row.plan === 'B2B_ENTERPRISE') {
      next.b2b_access = true;
      next.b2b_subscription_status = 'active';
    }
  }
  next.fulfillmentKeys = [...keys];
  return next;
}

const FREE_PROFILE = {
  plan_type: 'FREE',
  subscription_plan: 'basic',
  subscription_tier: 'free',
  subscription_status: 'active',
  remaining_credits: 50,
  credits_remaining: 50,
  monthly_credit_limit: 50,
  credits_balance: 100,
  single_pass_credits: 0,
  b2b_access: false,
  fulfillmentKeys: [],
};

describe('credit allocation policy', () => {
  test('configured quotas match PLAN_CREDITS', () => {
    const source = readFileSync(join(ROOT, 'src/lib/plans.ts'), 'utf8');
    for (const [plan, amount] of Object.entries(LIMITS)) {
      assert.equal(credits.planCreditLimit(plan), amount);
      assert.match(source, new RegExp(`${plan}:\\s*${amount}`));
      assert.match(ENTITLE, new RegExp(`WHEN '${plan}' THEN ${amount}`));
    }
  });

  for (const plan of Object.keys(LIMITS)) {
    for (const period of ['monthly', 'yearly']) {
      test(`activation of ${plan} ${period} raises remaining to the quota`, () => {
        const result = credits.allocateSubscriptionCredits({
          currentPlan: 'FREE',
          currentLimit: 50,
          currentRemaining: 50,
          nextPlan: plan,
          nextPeriod: period,
          grantAlreadyApplied: false,
        });
        assert.equal(result.reason, 'activation');
        assert.equal(result.monthlyCreditLimit, LIMITS[plan]);
        assert.equal(result.remainingCredits, LIMITS[plan]);
      });
    }
  }

  test('activation preserves a remaining balance already above the quota', () => {
    const result = credits.allocateSubscriptionCredits({
      currentPlan: 'FREE',
      currentLimit: 50,
      currentRemaining: 800,
      nextPlan: 'standard',
      nextPeriod: 'monthly',
      grantAlreadyApplied: false,
    });
    assert.equal(result.remainingCredits, 800);
  });

  test('monthly renewal expires unused credits', () => {
    const result = credits.allocateSubscriptionCredits({
      currentPlan: 'pro',
      currentLimit: 2500,
      currentRemaining: 400,
      nextPlan: 'pro',
      nextPeriod: 'monthly',
      grantAlreadyApplied: false,
    });
    assert.equal(result.reason, 'monthly_renewal');
    assert.equal(result.remainingCredits, 2500);
  });

  test('annual renewal keeps unused credits for the monthly rollover engine', () => {
    const result = credits.allocateSubscriptionCredits({
      currentPlan: 'elite',
      currentLimit: 5000,
      currentRemaining: 1200,
      nextPlan: 'elite',
      nextPeriod: 'yearly',
      grantAlreadyApplied: false,
    });
    assert.equal(result.reason, 'annual_renewal');
    assert.equal(result.remainingCredits, 1200);
  });

  test('upgrade raises remaining to the new quota and downgrade caps it', () => {
    const upgrade = credits.allocateSubscriptionCredits({
      currentPlan: 'standard',
      currentLimit: 500,
      currentRemaining: 120,
      nextPlan: 'pro',
      nextPeriod: 'monthly',
      grantAlreadyApplied: false,
    });
    const downgrade = credits.allocateSubscriptionCredits({
      currentPlan: 'elite',
      currentLimit: 5000,
      currentRemaining: 4200,
      nextPlan: 'standard',
      nextPeriod: 'monthly',
      grantAlreadyApplied: false,
    });
    assert.equal(upgrade.reason, 'upgrade');
    assert.equal(upgrade.remainingCredits, 2500);
    assert.equal(downgrade.reason, 'downgrade');
    assert.equal(downgrade.remainingCredits, 500);
  });

  test('duplicate grant keys leave remaining credits unchanged', () => {
    const result = credits.allocateSubscriptionCredits({
      currentPlan: 'standard',
      currentLimit: 500,
      currentRemaining: 220,
      nextPlan: 'standard',
      nextPeriod: 'monthly',
      grantAlreadyApplied: true,
    });
    assert.equal(result.reason, 'duplicate');
    assert.equal(result.remainingCredits, 220);
  });

  test('grant keys include subscription, period start, plan, and interval', () => {
    assert.equal(
      credits.subscriptionGrantKey({
        subscriptionId: 'sub_1',
        periodStart: '2026-12-01T00:00:00Z',
        plan: 'pro',
        period: 'monthly',
      }),
      'sub:sub_1:2026-12-01T00:00:00Z:pro:monthly',
    );
  });
});

describe('guest purchase claiming', () => {
  test('claim SQL applies full subscription entitlements and Single Pass grants', () => {
    assert.match(ENTITLE, /apply_subscription_entitlements/);
    assert.match(ENTITLE, /pending.plan IN \('standard', 'pro', 'elite', 'B2B_ENTERPRISE'\)/);
    assert.match(ENTITLE, /grant_single_pass/);
    assert.match(ENTITLE, /claim_pending_billing/);
    assert.match(ENTITLE, /CREATE OR REPLACE FUNCTION public.check_pending_upgrades/);
    assert.match(ENTITLE, /CREATE OR REPLACE FUNCTION public.claim_pending_pass_grants/);
  });

  for (const plan of Object.keys(LIMITS)) {
    test(`guest ${plan} claim writes the same paid entitlement state as an authenticated buyer`, () => {
      const claimed = guestClaim(FREE_PROFILE, [{ plan, sale_id: `sale_${plan}`, period: 'yearly' }]);
      assert.equal(claimed.plan_type, plan);
      assert.equal(claimed.subscription_plan, plan);
      assert.equal(claimed.subscription_tier, plan === 'B2B_ENTERPRISE' ? 'enterprise' : plan);
      assert.equal(claimed.subscription_status, 'active');
      assert.equal(claimed.billing_period, 'yearly');
      assert.equal(claimed.monthly_credit_limit, LIMITS[plan]);
      assert.equal(claimed.remaining_credits, LIMITS[plan]);
      assert.equal(claimed.credits_balance, LIMITS[plan]);
      if (plan === 'B2B_ENTERPRISE') assert.equal(claimed.b2b_access, true);
    });
  }

  test('guest Single Pass claim grants one credit and is idempotent', () => {
    const first = guestClaim(FREE_PROFILE, [{ plan: 'single_pass', sale_id: 'txn_guest_pass' }]);
    const second = guestClaim(first, [{ plan: 'single_pass', sale_id: 'txn_guest_pass' }]);
    assert.equal(first.single_pass_credits, 1);
    assert.equal(first.plan_type, 'single_pass');
    assert.equal(second.single_pass_credits, 1);
  });

  test('guest claim does not overwrite an existing paid plan with Single Pass', () => {
    const claimed = guestClaim({
      ...FREE_PROFILE,
      plan_type: 'pro',
      subscription_plan: 'pro',
      subscription_tier: 'pro',
      monthly_credit_limit: 2500,
      remaining_credits: 900,
    }, [{ plan: 'single_pass', sale_id: 'txn_pass_on_pro' }]);
    assert.equal(claimed.plan_type, 'pro');
    assert.equal(claimed.single_pass_credits, 1);
    assert.equal(claimed.remaining_credits, 900);
  });
});

describe('transaction and event idempotency SQL', () => {
  test('Single Pass grants are unique per provider and transaction key', () => {
    assert.match(ENTITLE, /billing_fulfillment_keys/);
    assert.match(ENTITLE, /UNIQUE \(provider, grant_key\)/);
    assert.match(ENTITLE, /single_pass:' \|\| event_id_input/);
    assert.match(ENTITLE, /ON CONFLICT \(provider, grant_key\) DO NOTHING/);
  });

  test('subscription grants are unique per period and plan', () => {
    assert.match(ENTITLE, /grant_key_input/);
    assert.match(ENTITLE, /pending.payment_data ->> 'periodStart'/);
    const source = readFileSync(join(ROOT, 'server/_lib/planCredits.ts'), 'utf8');
    assert.match(source, /sub:\$\{opts\.subscriptionId\}:\$\{start\}:\$\{opts\.plan\}:\$\{opts\.period\}/);
    const webhook = readFileSync(join(ROOT, 'server/billing/webhook.ts'), 'utf8');
    assert.match(webhook, /current_billing_period/);
    assert.equal(webhook.includes('sub.started_at'), false);
    assert.equal(webhook.includes('sub.first_billed_at'), false);
  });

  test('entitlement SQL writes only payable statuses and locks the Auth profile first', () => {
    assert.match(ENTITLE, /status_input NOT IN \('active', 'trialing'\)/);
    assert.match(ENTITLE, /INVALID_SUBSCRIPTION_STATUS/);
    assert.equal(ENTITLE.includes("ELSE 'active'"), false);
    assert.match(ENTITLE, /subscription_status, ''\) = 'paused'/);
    assert.match(ENTITLE, /IF NOT v_paused AND COALESCE\(grant_key_input, ''\) <> '' THEN/);
    assert.ok(ENTITLE.indexOf('v_paused :=') < ENTITLE.indexOf('INSERT INTO public.billing_fulfillment_keys'));
    assert.match(ENTITLE, /remaining_credits = v_remaining/);
    assert.match(ENTITLE, /credits_remaining = v_remaining/);
    assert.match(ENTITLE, /credits_balance = v_remaining/);
    assert.match(ENTITLE, /WHERE user_id = user_id_input/);
    assert.match(ENTITLE, /WHERE id = user_id_input/);
    assert.match(ENTITLE, /WHERE id = v_row.id/);
    assert.equal(ENTITLE.includes('WHERE user_id = user_id_input OR id = user_id_input'), false);
    assert.match(SECURITY, /billing_lock_profile/);
    assert.equal(SECURITY.includes('WHERE user_id = user_id_input OR id = user_id_input'), false);
  });
});

describe('sandbox RPC security migration', () => {
  test('revokes anonymous execute on entitlement RPCs', () => {
    for (const name of [
      'grant_single_pass',
      'claim_pending_pass_grants',
      'apply_credit_change',
      'consume_credit',
      'deduct_monthly_credit',
      'reset_monthly_credits_if_due',
      'apply_subscription_entitlements',
      'claim_pending_billing',
    ]) {
      assert.match(SECURITY, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}`));
    }
    assert.match(SECURITY, /GRANT EXECUTE ON FUNCTION public.grant_single_pass\(uuid, text, text, text\) TO service_role;/);
    assert.match(SECURITY, /GRANT EXECUTE ON FUNCTION public.consume_credit\(uuid, integer, text\) TO service_role;/);
    assert.equal(SECURITY.includes('GRANT EXECUTE ON FUNCTION public.grant_single_pass(uuid, text, text, text) TO authenticated'), false);
    assert.equal(SECURITY.includes('GRANT EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) TO authenticated'), false);
  });

  test('keeps authenticated execute only for own-account credit RPCs', () => {
    assert.match(SECURITY, /GRANT EXECUTE ON FUNCTION public.apply_credit_change[\s\S]*TO authenticated, service_role/);
    assert.match(SECURITY, /GRANT EXECUTE ON FUNCTION public.claim_pending_pass_grants[\s\S]*TO authenticated, service_role/);
    assert.match(SECURITY, /GRANT EXECUTE ON FUNCTION public.deduct_monthly_credit[\s\S]*TO authenticated, service_role/);
    assert.match(SECURITY, /auth.uid\(\) IS DISTINCT FROM user_id_input/);
    assert.match(SECURITY, /CREDIT_GRANT_REQUIRES_SERVICE_ROLE/);
    assert.match(SECURITY, /email_confirmed_at IS NOT NULL/);
  });

  test('installs the missing profile entitlement guard', () => {
    assert.match(SECURITY, /CREATE OR REPLACE FUNCTION public.guard_profile_entitlements/);
    assert.match(SECURITY, /CREATE TRIGGER zz_guard_profile_entitlements/);
    assert.match(SECURITY, /CREATE OR REPLACE FUNCTION public.billing_request_is_end_user/);
  });

  test('does not replace the live Sandbox reset engine with the Phase 2.1 AppSumo rewrite', () => {
    assert.match(SECURITY, /is_appsumo_lifetime_profile/);
    assert.equal(SECURITY.includes('redeem_appsumo_code'), false);
    assert.equal(SECURITY.includes('generate_appsumo_codes'), false);
  });
});

describe('migration sequence', () => {
  test('compatibility, entitlements, and security files stay ordered and non-overlapping', () => {
    assert.match(COMPAT, /ADD COLUMN IF NOT EXISTS b2b_access/);
    assert.equal(COMPAT.includes('CREATE OR REPLACE FUNCTION'), false);
    assert.match(ENTITLE, /CREATE OR REPLACE FUNCTION public.apply_subscription_entitlements/);
    assert.match(ENTITLE, /CREATE OR REPLACE FUNCTION public.grant_single_pass/);
    assert.equal(ENTITLE.includes('guard_profile_entitlements'), false);
    assert.match(SECURITY, /Depends on:/);
    assert.match(SECURITY, /20261219100000_sandbox_billing_entitlements/);
    assert.equal(SECURITY.includes('profiles_plan_type_check'), false);
    assert.match(ALIAS, /20261219110000_sandbox_billing_rpc_security/);
    assert.match(ALIAS, /remaining_credits is the spendable monthly/);
    assert.match(ALIAS, /CREATE TRIGGER trg_sync_profile_credit_aliases/);
    assert.match(SECURITY, /CREATE TRIGGER zz_guard_profile_entitlements/);
    assert.ok('trg_sync_profile_credit_aliases' < 'zz_guard_profile_entitlements');
    assert.match(SECURITY, /Paused accounts keep their current remaining balance, including AppSumo/);
    assert.ok(SECURITY.indexOf('Paused accounts keep their current remaining balance, including AppSumo') < SECURITY.indexOf('IF v_appsumo THEN'));
    assert.match(ALIAS, /Paused accounts keep their current remaining balance, including AppSumo/);
    assert.ok(ALIAS.indexOf('Paused accounts keep their current remaining balance, including AppSumo') < ALIAS.indexOf('IF v_appsumo THEN'));
  });
});
