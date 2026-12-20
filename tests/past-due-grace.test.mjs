/**
 * 7-day past_due grace period (owner decision 2026-12-20).
 * One rule in four places: server/_lib/subscriptionPolicy.ts, supabase/functions/_shared/subscriptionPolicy.ts,
 * src/lib/subscriptionStatus.ts and the SQL function billing_subscription_effective_lapsed().
 * Pure logic and source checks: no network, no database. The database behaviour is exercised by
 * supabase/migration-drafts/isolated-db/past-due-grace-test.mjs (real Postgres).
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
const planRank = await import('../src/lib/planRank.ts');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const since = (agoMs) => new Date(NOW - agoMs).toISOString();
const copies = { server, edge, client };

describe('grace period arithmetic', () => {
  test('the grace period is 7 days in every copy and in the SQL function', () => {
    for (const [name, copy] of Object.entries(copies)) {
      assert.equal(copy.PAST_DUE_GRACE_DAYS, 7, name);
      assert.equal(copy.PAST_DUE_GRACE_MS, 7 * DAY, name);
    }
    assert.match(read('supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql'), /SELECT interval '7 days'/);
  });

  const CASES = [
    ['just failed', 'past_due', since(0), false],
    ['1 day in', 'past_due', since(1 * DAY), false],
    ['6 days 23 hours in', 'past_due', since(7 * DAY - 60 * 60 * 1000), false],
    ['1 millisecond before the end', 'past_due', since(7 * DAY - 1), false],
    ['exactly 7 days (the boundary is lapsed)', 'past_due', since(7 * DAY), true],
    ['7 days and 1 second', 'past_due', since(7 * DAY + 1000), true],
    ['30 days in', 'past_due', since(30 * DAY), true],
    ['start unknown (null) fails to lapsed', 'past_due', null, true],
    ['start unknown (undefined) fails to lapsed', 'past_due', undefined, true],
    ['start unparseable fails to lapsed', 'past_due', 'not-a-date', true],
    ['start in the future (clock skew) is still grace', 'past_due', since(-2 * DAY), false],
    ['status is case and space tolerant', '  Past_Due ', since(1 * DAY), false],
    ['canceled is lapsed at once, even with a fresh start', 'canceled', since(0), true],
    ['unpaid is lapsed at once', 'unpaid', since(0), true],
    ['expired is lapsed at once', 'expired', since(0), true],
    ['active is never lapsed, whatever the stale timestamp says', 'active', since(30 * DAY), false],
    ['trialing is never lapsed', 'trialing', since(30 * DAY), false],
    ['empty status is not lapsed', '', null, false],
  ];

  for (const [name, status, start, lapsed] of CASES) {
    test(`${name}: lapsed=${lapsed}`, () => {
      for (const [copyName, copy] of Object.entries(copies)) {
        assert.equal(copy.isLapsedStatus(status, start, NOW), lapsed, `${copyName} ${status}`);
      }
    });
  }

  test('isInPastDueGrace is true only for past_due inside the window', () => {
    for (const copy of Object.values(copies)) {
      assert.equal(copy.isInPastDueGrace('past_due', since(2 * DAY), NOW), true);
      assert.equal(copy.isInPastDueGrace('past_due', since(8 * DAY), NOW), false);
      assert.equal(copy.isInPastDueGrace('past_due', null, NOW), false);
      assert.equal(copy.isInPastDueGrace('active', since(1 * DAY), NOW), false);
      assert.equal(copy.isInPastDueGrace('canceled', since(1 * DAY), NOW), false);
    }
  });

  test('pastDueGraceEndsAt is start + 7 days and null when unknown', () => {
    for (const copy of Object.values(copies)) {
      assert.equal(copy.pastDueGraceEndsAt(since(2 * DAY))?.getTime(), NOW + 5 * DAY);
      assert.equal(copy.pastDueGraceEndsAt(null), null);
      assert.equal(copy.pastDueGraceEndsAt('nope'), null);
    }
  });
});

describe('API authorization and entitlements', () => {
  const pro = (extra) => ({ plan_type: 'pro', subscription_status: 'past_due', ...extra });
  const enterprise = (extra) => ({ plan_type: 'B2B_ENTERPRISE', b2b_access: true, b2b_subscription_status: 'active', subscription_status: 'past_due', ...extra });

  test('inside the grace the server keeps plan access; after it the subscription is lapsed', () => {
    assert.equal(aiCredits.isSubscriptionLapsed(pro({ past_due_since: since(3 * DAY) }), NOW), false);
    assert.equal(aiCredits.isSubscriptionLapsed(pro({ past_due_since: since(8 * DAY) }), NOW), true);
    assert.equal(aiCredits.isSubscriptionLapsed(pro({ past_due_since: null }), NOW), true);
    assert.equal(aiCredits.isSubscriptionLapsed(pro({ subscription_status: 'active', past_due_since: since(30 * DAY) }), NOW), false);
  });

  test('a B2B past_due status follows the same clock', () => {
    assert.equal(aiCredits.isSubscriptionLapsed({ subscription_status: 'active', b2b_subscription_status: 'past_due', past_due_since: since(1 * DAY) }, NOW), false);
    assert.equal(aiCredits.isSubscriptionLapsed({ subscription_status: 'active', b2b_subscription_status: 'past_due', past_due_since: since(9 * DAY) }, NOW), true);
  });

  test('B2B and plan-based BYOK entitlement survive the grace and end with it', () => {
    // isB2BEntitled and isByokEligible read the real clock, so use real offsets.
    const real = Date.now();
    const iso = (agoMs) => new Date(real - agoMs).toISOString();
    assert.equal(aiCredits.isB2BEntitled(enterprise({ past_due_since: iso(2 * DAY) }), 'a@b.co'), true);
    assert.equal(aiCredits.isB2BEntitled(enterprise({ past_due_since: iso(8 * DAY) }), 'a@b.co'), false);
    assert.equal(aiCredits.isB2BEntitled(enterprise({ past_due_since: null }), 'a@b.co'), false);
    assert.equal(b2bEdge.isB2BEntitledRow(enterprise({ past_due_since: iso(2 * DAY) })), true);
    assert.equal(b2bEdge.isB2BEntitledRow(enterprise({ past_due_since: iso(8 * DAY) })), false);
    assert.equal(aiCredits.isByokEligible({ plan_type: 'elite', subscription_status: 'past_due', past_due_since: iso(2 * DAY) }), true);
    assert.equal(aiCredits.isByokEligible({ plan_type: 'elite', subscription_status: 'past_due', past_due_since: iso(8 * DAY) }), false);
  });

  test('Smart Match Pro+ follows the grace period too', () => {
    const real = Date.now();
    const iso = (agoMs) => new Date(real - agoMs).toISOString();
    assert.equal(aiCredits.isProPlusEntitled(pro({ past_due_since: iso(2 * DAY) }), 'a@b.co'), true);
    assert.equal(aiCredits.isProPlusEntitled(pro({ past_due_since: iso(8 * DAY) }), 'a@b.co'), false);
  });

  test('a client cannot extend the grace: nothing the request supplies is read', () => {
    const gate = read('server/_lib/aiGate.ts');
    assert.equal(/body\.past_due_since|body\.pastDueSince/.test(gate), false);
    const sql = read('supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql');
    // The trigger pins the column for end users and owns every other transition.
    const code = sql.replace(/--.*$/gm, '');
    assert.match(code, /IF current_user IN \('anon', 'authenticated'\) THEN[\s\S]{0,400}NEW\.past_due_since := OLD\.past_due_since;/);
    // A trigger that runs as the caller must not call billing_request_is_end_user(): browser roles cannot execute it.
    assert.equal(/billing_request_is_end_user\(\)/.test(code.slice(code.indexOf('FUNCTION public.track_profile_past_due_since'), code.indexOf('DROP TRIGGER IF EXISTS yy_track_profile_past_due_since'))), false);
  });

  test('the monthly refill still never runs for past_due (a failed renewal mints no new month)', () => {
    const sql = read('supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql');
    assert.match(sql, /IF public\.billing_subscription_is_lapsed\(v_status\) THEN/);
    assert.match(sql, /lower\(btrim\(COALESCE\(status_input, ''\)\)\) IN \('canceled', 'cancelled', 'past_due', 'unpaid', 'expired'\)/);
  });
});

describe('browser rules', () => {
  const real = Date.now();
  const iso = (agoMs) => new Date(real - agoMs).toISOString();
  const access = (profile) => trial.resolveB2BAccess({ email: 'u@example.test', user: { email: 'u@example.test' }, profile }).hasEnterpriseAccess;

  test('the paywall lets a past_due account in during the grace and locks it afterwards', () => {
    const base = { planType: 'pro', subscriptionStatus: 'past_due', remainingCredits: 10 };
    assert.equal(paywall.isSaasBillingExpired({ ...base, pastDueSince: iso(2 * DAY) }), false);
    assert.equal(paywall.resolvePaywall({ ...base, pastDueSince: iso(2 * DAY) }).kind, 'none');
    assert.equal(paywall.isSaasBillingExpired({ ...base, pastDueSince: iso(8 * DAY) }), true);
    assert.equal(paywall.resolvePaywall({ ...base, pastDueSince: iso(8 * DAY) }).kind, 'saas_renew');
    assert.equal(paywall.isSaasBillingExpired({ ...base }), true, 'unknown start fails to locked');
    assert.equal(paywall.isSaasBillingExpired({ ...base, subscriptionStatus: 'canceled', pastDueSince: iso(0) }), true);
    assert.equal(paywall.isSaasBillingExpired({ ...base, subscriptionStatus: 'paused' }), true);
  });

  test('plan features and B2B access follow the same clock', () => {
    assert.equal(planRank.planFeatureRank({ plan_type: 'pro', subscription_status: 'past_due', past_due_since: iso(2 * DAY) }), 2);
    assert.equal(planRank.planFeatureRank({ plan_type: 'pro', subscription_status: 'past_due', past_due_since: iso(8 * DAY) }), 0);
    assert.equal(access({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'past_due', b2b_subscription_status: 'active', past_due_since: iso(2 * DAY) }), true);
    assert.equal(access({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'past_due', b2b_subscription_status: 'active', past_due_since: iso(8 * DAY) }), false);
  });

  test('the session exposes pastDueSince and the shell shows the grace banner with the end date', () => {
    const session = read('src/contexts/SessionContext.tsx');
    assert.match(session, /pastDueSince: owner \? null : pastDueSince/);
    assert.match(session, /data\?\.past_due_since/);
    const shell = read('src/components/AppShell.tsx');
    assert.match(shell, /isInPastDueGrace\(subscriptionStatus, pastDueSince\)/);
    assert.match(shell, /data-testid="past-due-grace-banner"/);
    assert.match(shell, /pastDueSince,\s+remainingCredits: currentCredits/);
    const billing = read('src/pages/Billing.tsx');
    assert.match(billing, /isInPastDueGrace\(statusLower, pastDueSince\)/);
    for (const file of ['src/pages/CVBuilder.tsx', 'src/components/dashboard/CVOptimizerModal.tsx']) {
      assert.match(read(file), /pastDueSince:/, file);
    }
  });
});

describe('webhook, status and extension endpoints', () => {
  test('the webhook reports the grace for past_due and leaves the clock to the database', () => {
    const webhook = read('server/billing/webhook.ts');
    assert.match(webhook, /pastDueGraceDays: PAST_DUE_GRACE_DAYS/);
    assert.match(webhook, /status === 'past_due' \|\| status === 'paused' \|\| status === 'canceled'/);
    // The webhook never writes past_due_since: it cannot be extended by repeating or forging an event.
    assert.equal(/past_due_since\s*[:=]/.test(webhook), false);
  });

  test('the status endpoint tells the dashboard when the grace ends', () => {
    const status = read('server/billing/status.ts');
    assert.match(status, /isLapsedStatus\(entitlements\?\.subscriptionStatus, entitlements\?\.pastDueSince\)/);
    assert.match(status, /pastDueGraceEndsAt: graceEndsAt/);
  });

  test('the extension endpoint applies the grace and requests the column', () => {
    const me = read('server/extension/me.ts');
    assert.match(me, /isLapsedStatus\(subscriptionStatus, profile\.past_due_since\)/);
    assert.match(me, /subscription_status,past_due_since,legacy_lifetime_tier,subscription_tier/);
  });

  test('entitlement reads fall back to a schema without the column (migration not applied yet)', () => {
    const fulfil = read('server/_lib/billingFulfill.ts');
    assert.match(fulfil, /\[`\$\{base\},past_due_since`, base\]/);
  });
});
