// Dashboard data tests: what the Dashboard may show about plan, credits and limits. Pure functions + static
// regression checks on the components. No network, no database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveBillingCycle,
  resolveCreditMeter,
  resolveFreeAllowances,
  resolvePlanStatus,
} from '../src/lib/dashboardEntitlements.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

describe('credit meter', () => {
  test('owner is the only unlimited account', () => {
    assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: true, balance: 0, limit: 0 }), { kind: 'owner' });
    // Even while loading or after an error the owner is not shown a fake number.
    assert.equal(resolveCreditMeter({ state: 'loading', isOwner: true, balance: null, limit: null }).kind, 'owner');
  });

  test('a normal user never gets "owner" or unlimited, whatever the plan or key', () => {
    for (const balance of [0, 20, 5000, 999998]) {
      const m = resolveCreditMeter({ state: 'ready', isOwner: false, balance, limit: 5000 });
      assert.equal(m.kind, 'limited');
    }
    // 999,999 is the legacy AppSumo marker stored in the database. It is shown as a legacy plan, never as a credit balance.
    for (const balance of [999999, 1500000]) {
      assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: false, balance, limit: 5000 }), { kind: 'legacy_marker' });
    }
  });

  test('loading and error show no number (no 0, no default limit)', () => {
    assert.deepEqual(resolveCreditMeter({ state: 'loading', isOwner: false, balance: 0, limit: 400 }), { kind: 'loading' });
    assert.deepEqual(resolveCreditMeter({ state: 'error', isOwner: false, balance: 0, limit: 400 }), { kind: 'unavailable' });
    assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: false, balance: undefined, limit: 400 }), { kind: 'unavailable' });
    assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: false, balance: Number.NaN, limit: 400 }), { kind: 'unavailable' });
  });

  test('real balance and real limit; the percentage and level follow them', () => {
    const m = resolveCreditMeter({ state: 'ready', isOwner: false, balance: 1000, limit: 2500 });
    assert.deepEqual(m, { kind: 'limited', balance: 1000, limit: 2500, percent: 40, level: 'ok', actionsLeft: 50 });
  });

  test('an unknown limit is not invented', () => {
    const m = resolveCreditMeter({ state: 'ready', isOwner: false, balance: 100, limit: null });
    assert.equal(m.kind, 'limited');
    assert.equal(m.limit, null);
    assert.equal(m.percent, null);
  });

  test('empty and low levels are based on the real action cost (20), not a hard-coded 300', () => {
    assert.equal(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 19, limit: 100 }).level, 'empty');
    assert.equal(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 20, limit: 100 }).level, 'low');
    assert.equal(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 59, limit: 100 }).level, 'low');
    assert.equal(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 60, limit: 100 }).level, 'ok');
    // 300 credits is 15 actions: healthy, not "low".
    assert.equal(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 300, limit: 5000 }).level, 'ok');
  });

  test('negative or fractional balances are clamped, never shown as-is', () => {
    const m = resolveCreditMeter({ state: 'ready', isOwner: false, balance: -50, limit: 100 });
    assert.equal(m.balance, 0);
    assert.equal(m.percent, 0);
  });
});

describe('free allowance, billing cycle, status', () => {
  test('free allowance comes from the profile only', () => {
    assert.equal(resolveFreeAllowances(null), null);
    assert.deepEqual(resolveFreeAllowances({ free_proposals_left: 1, free_cvs_left: 0 }), { proposals: 1, cvs: 0 });
    assert.deepEqual(resolveFreeAllowances({}), { proposals: 0, cvs: 0 });
  });

  test('a free account is never labelled with a billing cycle', () => {
    assert.equal(resolveBillingCycle(null, false), 'none');
    assert.equal(resolveBillingCycle('monthly', false), 'none');
    assert.equal(resolveBillingCycle(undefined, true), 'none');
    assert.equal(resolveBillingCycle('monthly', true), 'monthly');
    assert.equal(resolveBillingCycle('yearly', true), 'yearly');
    assert.equal(resolveBillingCycle('annual', true), 'yearly');
  });

  test('"active" is claimed only for a paid, active subscription', () => {
    const base = { isOwner: false, isPaid: true, subscriptionStatus: 'active', isTrialActive: false };
    assert.equal(resolvePlanStatus(base), 'active');
    assert.equal(resolvePlanStatus({ ...base, isPaid: false, subscriptionStatus: 'active' }), 'free');
    assert.equal(resolvePlanStatus({ ...base, subscriptionStatus: 'past_due' }), 'past_due');
    assert.equal(resolvePlanStatus({ ...base, subscriptionStatus: 'paused' }), 'paused');
    assert.equal(resolvePlanStatus({ ...base, subscriptionStatus: 'canceled' }), 'canceled');
    assert.equal(resolvePlanStatus({ ...base, isPaid: false, isTrialActive: true }), 'trial');
    assert.equal(resolvePlanStatus({ ...base, isOwner: true, subscriptionStatus: 'canceled' }), 'active');
  });
});

describe('regression: the strings and flags that showed wrong data', () => {
  const dashboard = src('src/pages/Dashboard.tsx');
  const widget = src('src/components/CreditCounterWidget.tsx');
  const session = src('src/contexts/SessionContext.tsx');

  test('no screen names or shows the personal OpenAI key', () => {
    assert.ok(!/YOUR OPENAI KEY/i.test(dashboard));
    assert.ok(!/Your OpenAI API key/i.test(widget));
    assert.ok(!/openai/i.test(widget.replace(/\/\*[\s\S]*?\*\//g, '')), 'CreditCounterWidget does not mention OpenAI');
    assert.ok(!/SOVEREIGN UNLIMITED ACCESS|BYOK READY/.test(src('src/components/AppShell.tsx')));
  });

  test('"unlimited" on the Dashboard depends on the owner flag only, not on hasBYOKAccess / an Elite rank', () => {
    assert.ok(!/isSuperAdmin \|\| isByokUnlimited \|\| hasBYOKAccess/.test(dashboard));
    assert.ok(!/hasBYOKAccess/.test(dashboard.replace(/const \{ session[^\n]*\n/, '')), 'Dashboard no longer reads hasBYOKAccess');
    assert.match(dashboard, /resolveCreditMeter\(\{/);
    assert.ok(!/hasBYOKAccess/.test(src('src/components/dashboard/CVOptimizerModal.tsx').replace(/const \{[^}]*\} = session;/, '')));
    assert.ok(!/appSession\.hasBYOKAccess/.test(src('src/pages/CVBuilder.tsx')));
  });

  test('the Dashboard does not show invented daily limits, an invented 400-credit default, or "Annual billing" for free users', () => {
    assert.ok(!/monthly_credit_limit: 400/.test(dashboard));
    assert.ok(!/dailyLimit - proposalsUsed/.test(dashboard));
    assert.ok(!/proposalsLeft/.test(dashboard));
    assert.ok(!/profile\?\.billing_period === 'monthly' \? dashboardUiText\.monthlyPlan : dashboardUiText\.monthlyBilling/.test(dashboard));
    assert.match(dashboard, /_fallback: true/);
    assert.match(dashboard, /profile\._fallback/);
  });

  test('every language has every key the Dashboard uses for the new meters', () => {
    const keys = ['statusTrial', 'statusPastDue', 'statusPaused', 'statusCanceled', 'statusFree', 'yearlyBilling', 'ownerPlan', 'ownerNote',
      'freePlanName', 'loading', 'creditsUnavailable', 'freeAllowance', 'freeProposalsLabel', 'freeCvsLabel', 'howCreditsWork',
      'actionsLeft', 'ofLimit', 'freeBreakdown', 'howCreditsWorkDesc', 'unlimited', 'monthlyBilling'];
    for (const lang of ['en', 'tr', 'de', 'fr']) {
      const start = dashboard.indexOf(`      ${lang}: {\n        welcome:`);
      assert.ok(start > -1, `${lang} block`);
      const next = ['en', 'tr', 'de', 'fr'].map((l) => dashboard.indexOf(`      ${l}: {\n        welcome:`, start + 10)).filter((i) => i > -1).sort((a, b) => a - b)[0];
      const block = dashboard.slice(start, next ?? dashboard.indexOf('    };', start));
      for (const k of keys) assert.match(block, new RegExp(`\\b${k}:`), `${lang} lacks ${k}`);
    }
  });

  test('the Turkish Dashboard copy is consistent: Turkish terms, no raw "proposal", no ALL-CAPS labels', () => {
    const start = dashboard.indexOf('      tr: {\n        welcome:');
    const block = dashboard.slice(start, dashboard.indexOf('      de: {\n        welcome:'));
    const values = [...block.matchAll(/:\s*(['`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
    assert.ok(values.length > 40);
    for (const v of values) assert.ok(!/proposal/i.test(v), `Turkish copy says "teklif", not "proposal": ${v}`);
    for (const v of values) assert.ok(!/^[A-ZÇĞİÖŞÜ\s]{6,}$/.test(v), `no ALL-CAPS label: ${v}`);
    assert.match(block, /unlimited: 'Yönetici yetkisi'/);
    assert.match(block, /monthlyBilling: 'Aylık faturalama'/);
  });

  test('B2B access is not granted by owning any paid plan or a personal key', () => {
    assert.ok(!/paidWorkspace/.test(session));
    assert.match(session, /hasB2BAccessValue = owner \|\| paidB2B \|\| liveTrial \|\| b2bAccessFlag;/);
  });

  test('the owner badge no longer says UNLIMITED', () => {
    assert.ok(!/label: 'UNLIMITED'/.test(src('src/lib/displayTier.ts')));
  });
});
