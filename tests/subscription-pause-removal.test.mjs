/**
 * Product decision (2026-12-22): Sovereign offers NO subscription pause. Customers cancel in the billing portal and use the
 * published refund process. The only pause is the in-app ACCOUNT pause: it stops credit-using generation (Enterprise / Agency:
 * and document analysis), keeps the credits and never changes billing.
 * Static scans only; nothing here talks to Paddle or a database.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) {
      if (['node_modules', 'dist', '.git'].includes(name)) continue;
      walk(rel, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(rel);
  }
  return out;
}

const customerCode = [...walk('src'), ...walk('server'), ...walk('api'), ...walk('supabase/functions')]
  .filter((f) => !/\.test\./.test(f) && !f.includes('integrations/supabase/types'));

describe('no subscription pause is offered', () => {
  test('no customer-facing text says the subscription or billing can be paused or frozen', () => {
    const banned = /Pause subscription|Pause Subscription|Billing is frozen|Recurring invoices pause|Freeze recurring billing|pause billing|Freeze \/ Pause/;
    for (const file of customerCode) {
      assert.doesNotMatch(read(file), banned, file);
    }
  });

  test('no code calls a Paddle subscription pause or resume endpoint or SDK method', () => {
    const paddlePause = /subscriptions\/[^'"`\s]*\/(pause|resume)|subscriptions\.(pause|resume)\(|\.pauseSubscription\(|\.resumeSubscription\(|paddle\.subscriptions\.[a-zA-Z]*[Pp]ause/;
    for (const file of customerCode) {
      assert.doesNotMatch(read(file), paddlePause, file);
    }
  });

  test('the in-app pause is called an account pause and states what it does', () => {
    const modal = read('src/components/subscription/PauseAccountModal.tsx');
    assert.match(modal, /Pause your account without losing your unused credits/);
    assert.match(modal, /Credit-using generation/);
    assert.match(modal, /document analysis/);
    assert.match(modal, /Your subscription billing will continue as normal/);
    assert.match(modal, /You can resume your account at any time/);
    assert.doesNotMatch(modal, /up to \$\{|months/i, 'no time limit that nothing enforces');
    const banner = read('src/components/subscription/SubscriptionPausedBanner.tsx');
    assert.match(banner, /Account paused/);
    assert.match(banner, /Billing continues as normal/);
    assert.doesNotMatch(banner, /until \$\{|pauseUntil/);
    for (const page of ['src/pages/Billing.tsx', 'src/pages/ProfileSettings.tsx']) {
      const text = read(page);
      assert.match(text, /PauseAccountModal/, page);
      assert.match(text, /Pause account/, page);
      assert.doesNotMatch(text, /pauseUntil/, page);
    }
    // The old file name is only a re-export stub.
    assert.doesNotMatch(read('src/components/subscription/PauseSubscriptionModal.tsx'), /Dialog|Pause subscription/);
  });

  test('manage-subscription has no pause duration and says billing is unchanged', () => {
    const fn = read('supabase/functions/manage-subscription/index.ts');
    assert.match(fn, /does NOT change Paddle billing/);
    assert.match(fn, /Remaining credits are kept/);
    assert.match(fn, /Billing continues as normal/);
    assert.doesNotMatch(fn, /maxPauseMonths|resumesAt|up to \$\{months\}/);
    assert.match(fn, /subscription_pause_until: null,\s*\n\s*subscription_pause_reason: reason/);
    // Nothing enforces an expiry, so none is promised.
    assert.doesNotMatch(read('src/hooks/useSubscription.ts'), /PAUSE_MONTHS|maxPauseMonths|pauseUntil/);
  });

  test('the account pause really stops credit-using generation and Enterprise document analysis', () => {
    const gate = read('server/_lib/aiGate.ts');
    assert.match(gate, /String\(loaded\.row\.subscription_status \|\| ''\)\.toLowerCase\(\) === 'paused'[\s\S]{0,200}account_paused/);
    // Only inside the credits > 0 branch: free operations such as job match keep working.
    assert.match(gate, /if \(policy\.credits > 0\) \{[\s\S]*?account_paused/);
    assert.match(read('server/_lib/aiCredits.ts'), /isPausedStatus\(row\.subscription_status\)\) return false;\s*\n\s*if \(String\(row\.b2b_subscription_status/);
    assert.match(read('supabase/functions/_shared/b2bAccess.ts'), /isPausedStatus\(row\.subscription_status\)\) return false;/);
  });
});

describe('cancellation, billing portal, invoices and refunds are untouched', () => {
  test('the billing portal route and the customer-portal button stay', () => {
    assert.match(read('api/index.ts'), /'\/api\/billing\/portal': billingPortal/);
    assert.match(read('server/billing/portal.ts'), /portal/i);
    const billing = read('src/pages/Billing.tsx');
    assert.match(billing, /Customer Portal/);
    assert.match(billing, /subscription\.openPortal\(\)/);
    assert.match(billing, /Download Tax Invoice \/ Update Company Details/);
    assert.match(billing, /cancel your plan/);
  });

  test('the webhook still follows every subscription state, refunds and adjustments', () => {
    const hook = read('server/billing/webhook.ts');
    assert.match(hook, /type\.startsWith\('subscription\.'\)\)[\s\S]*?syncSubscription\(/);
    assert.match(hook, /adjustment\.created/);
    assert.match(hook, /handleAdjustment\(/);
    assert.match(hook, /transaction\.payment_failed/);
    assert.match(read('server/_lib/subscriptionPolicy.ts'), /canceled/);
  });

  test('cancellation and refund remain separate: Terms and the Refund page keep their own sections', () => {
    const terms = read('src/pages/Terms.tsx').replace(/\s+/g, ' ');
    assert.match(terms, /You can cancel at any time to stop future renewals/);
    assert.match(terms, /You keep access until that period ends/);
    assert.match(terms, /takes effect at the end of the period you already paid for/);
    assert.match(terms, /To stop future charges, cancel your subscription in the billing portal/);
    assert.match(read('src/pages/Refund.tsx'), /refund/i);
  });

  test('an account pause neither cancels nor refunds: the pause code never touches Paddle or a refund path', () => {
    const fn = read('supabase/functions/manage-subscription/index.ts');
    assert.doesNotMatch(fn, /https?:\/\/[^"'\s]*paddle\.com|api\.paddle|createRefund|adjustments?\.|\.cancel\(|fetch\(/i);
  });
});
