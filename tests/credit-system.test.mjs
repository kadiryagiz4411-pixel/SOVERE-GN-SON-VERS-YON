// Credit system: history rules, no fabricated balance, ledger/RLS/idempotency contract of migration S14.
// Pure functions + static regression checks. No network, no database. The behaviour of the SQL itself is proven by
// supabase/migration-drafts/isolated-db/credit-ledger-complete-test.mjs (PGlite, 71 checks) and
// real-postgres/credit-ledger-concurrency-test.mjs (PostgreSQL 17, separate connections, 15 checks).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  balanceAfterOf,
  classifyTransaction,
  formatDelta,
  kindLabel,
  ledgerUnit,
  reconcileLedger,
  summarizeLedger,
  transactionTitle,
} from '../src/lib/creditHistory.ts';
import { LEGACY_UNLIMITED_MARKER, resolveCreditMeter } from '../src/lib/dashboardEntitlements.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const S14 = src('supabase/migration-drafts/20261221040000_credit_ledger_completeness.sql');
const S14_CODE = S14.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

const NOW = new Date('2026-12-21T12:00:00Z');
const row = (o) => ({ id: String(Math.random()), amount: 0, balance_after: null, created_at: '2026-12-10T10:00:00Z', transaction_type: 'ai_spend', description: null, reference_type: null, unit: 'credits', ...o });

describe('history totals come only from ledger rows', () => {
  test('added and spent are split by sign and by calendar month; lifetime keeps the older rows', () => {
    const items = [
      row({ amount: 100, transaction_type: 'signup_bonus', created_at: '2026-08-19T09:00:00Z' }),
      row({ amount: 500, transaction_type: 'subscription_grant', created_at: '2026-12-02T09:00:00Z' }),
      row({ amount: -20, created_at: '2026-12-05T09:00:00Z' }),
      row({ amount: -20, created_at: '2026-12-06T09:00:00Z' }),
      row({ amount: 20, transaction_type: 'ai_refund', created_at: '2026-12-06T09:01:00Z' }),
      row({ amount: -20, created_at: '2026-11-30T23:59:00Z' }),
    ];
    const s = summarizeLedger(items, { now: NOW, limit: 500 });
    assert.deepEqual(s.month, { added: 520, spent: 40 });
    assert.deepEqual(s.lifetime, { added: 620, spent: 60 });
    assert.equal(s.netCredits, 560);
    assert.equal(s.lifetimeComplete, true);
  });

  test('Single Pass and free-allowance rows never inflate the credit totals', () => {
    const s = summarizeLedger([
      row({ amount: 1, unit: 'pass', transaction_type: 'single_pass_purchase' }),
      row({ amount: -1, unit: 'pass' }),
      row({ amount: -1, unit: 'free_cv' }),
      row({ amount: -1, unit: 'free_proposal' }),
      row({ amount: -20 }),
    ], { now: NOW });
    assert.deepEqual(s.lifetime, { added: 0, spent: 20 });
    assert.equal(s.netCredits, -20);
  });

  test('a row without a unit (written before S14) is a credits row', () => {
    assert.equal(ledgerUnit({ unit: undefined }), 'credits');
    assert.equal(ledgerUnit({ unit: null }), 'credits');
    assert.equal(ledgerUnit({ unit: 'weird' }), 'credits');
    assert.equal(ledgerUnit({ unit: 'pass' }), 'pass');
  });

  test('a ledger that may be truncated is never reported as exact', () => {
    const items = Array.from({ length: 500 }, () => row({ amount: -20 }));
    const s = summarizeLedger(items, { now: NOW, limit: 500 });
    assert.equal(s.lifetimeComplete, false);
    assert.deepEqual(reconcileLedger(0, s), { status: 'unknown' });
  });

  test('no rows: zero totals, nothing invented', () => {
    const s = summarizeLedger([], { now: NOW, limit: 500 });
    assert.deepEqual(s.month, { added: 0, spent: 0 });
    assert.deepEqual(s.lifetime, { added: 0, spent: 0 });
    assert.equal(s.netCredits, 0);
  });

  test('garbage amounts and dates are ignored instead of poisoning the totals', () => {
    const s = summarizeLedger([row({ amount: Number.NaN }), row({ amount: 'x' }), row({ amount: 40, created_at: 'not a date' }), row({ amount: -20 })], { now: NOW });
    assert.deepEqual(s.lifetime, { added: 40, spent: 20 });
    assert.deepEqual(s.month, { added: 0, spent: 20 });
  });
});

describe('reconciliation between the stored balance and the history', () => {
  test('match, gap (with the exact difference) and unknown', () => {
    const items = [row({ amount: 100, transaction_type: 'signup_bonus' }), row({ amount: -20 })];
    const s = summarizeLedger(items, { now: NOW, limit: 500 });
    assert.deepEqual(reconcileLedger(80, s), { status: 'match' });
    assert.deepEqual(reconcileLedger(50, s), { status: 'gap', difference: -30 });
    assert.deepEqual(reconcileLedger(87, s), { status: 'gap', difference: 7 });
    assert.deepEqual(reconcileLedger(undefined, s), { status: 'unknown' });
    assert.deepEqual(reconcileLedger(null, s), { status: 'unknown' });
    assert.deepEqual(reconcileLedger(Number.NaN, s), { status: 'unknown' });
  });

  test('a real zero balance is a number, not "missing"', () => {
    const s = summarizeLedger([row({ amount: 20 }), row({ amount: -20 })], { now: NOW, limit: 500 });
    assert.deepEqual(reconcileLedger(0, s), { status: 'match' });
  });
});

describe('labels and signs', () => {
  test('every stored transaction type has a customer-facing reason in tr and en', () => {
    const kinds = {
      signup_bonus: 'signup', monthly_grant: 'subscription', subscription_grant: 'subscription', single_pass_purchase: 'purchase',
      purchase_restore: 'purchase', referral_bonus: 'referral', ai_spend: 'usage', usage: 'usage', ai_refund: 'refund',
      purchase_refund: 'refund', admin_adjustment: 'adjustment', balance_change: 'unattributed', brand_new_type: 'other',
    };
    for (const [type, kind] of Object.entries(kinds)) {
      assert.equal(classifyTransaction({ transaction_type: type, reference_type: null, amount: 1 }), kind, type);
      assert.ok(kindLabel(kind, 'en').length > 3 && kindLabel(kind, 'tr').length > 3);
      assert.notEqual(kindLabel(kind, 'en'), kindLabel(kind, 'tr'));
    }
  });

  test('the sign always comes from the stored amount, the unit from the stored unit', () => {
    assert.equal(formatDelta({ amount: 100, unit: 'credits' }, 'en'), '+100 credits');
    assert.equal(formatDelta({ amount: -20, unit: 'credits' }, 'en'), '-20 credits');
    assert.equal(formatDelta({ amount: 1, unit: 'pass' }, 'en'), '+1 Single Pass');
    assert.equal(formatDelta({ amount: -20, unit: undefined }, 'tr'), '-20 kredi');
    assert.equal(formatDelta({ amount: 1500, unit: 'credits' }, 'en'), '+1,500 credits');
  });

  test('the title is the reason, not the free-text description', () => {
    const item = row({ transaction_type: 'signup_bonus', description: 'Welcome bonus – 100 credits', amount: 100 });
    assert.equal(transactionTitle(item, 'en'), 'Welcome bonus');
    assert.equal(transactionTitle(item, 'tr'), 'Hoş geldin bonusu');
  });

  test('balance after is shown only when it is a stored number', () => {
    assert.equal(balanceAfterOf({ balance_after: 0 }), 0);
    assert.equal(balanceAfterOf({ balance_after: 80 }), 80);
    assert.equal(balanceAfterOf({ balance_after: null }), null);
    assert.equal(balanceAfterOf({ balance_after: undefined }), null);
  });
});

describe('999,999 is never a balance', () => {
  test('the stored legacy marker is displayed as a legacy plan, an owner as an entitlement, never as a number', () => {
    assert.equal(LEGACY_UNLIMITED_MARKER, 999_999);
    assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: false, balance: 999_999, limit: 999_999 }), { kind: 'legacy_marker' });
    assert.deepEqual(resolveCreditMeter({ state: 'ready', isOwner: true, balance: 40, limit: 500 }), { kind: 'owner' });
  });

  test('a failed or pending balance query is a state, not a number; a real zero is zero', () => {
    assert.deepEqual(resolveCreditMeter({ state: 'error', isOwner: false, balance: null, limit: null }), { kind: 'unavailable' });
    assert.deepEqual(resolveCreditMeter({ state: 'loading', isOwner: false, balance: null, limit: null }), { kind: 'loading' });
    const zero = resolveCreditMeter({ state: 'ready', isOwner: false, balance: 0, limit: 500 });
    assert.equal(zero.kind, 'limited');
    assert.equal(zero.balance, 0);
  });

  test('a negative legacy balance is shown as zero, never as a negative number', () => {
    const m = resolveCreditMeter({ state: 'ready', isOwner: false, balance: -40, limit: 500 });
    assert.equal(m.kind, 'limited');
    assert.equal(m.balance, 0);
  });

  test('no source file hands out 999,999 as credits (only the marker constant and the synthetic owner organisation limit remain)', () => {
    const hits = [];
    const walk = (dir) => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = src(rel);
          text.split('\n').forEach((line, i) => { if (/999[_,]?999/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) hits.push(`${rel}:${i + 1}`); });
        }
      }
    };
    for (const d of ['src', 'server', 'api', 'supabase/functions']) { try { walk(d); } catch { /* missing dir */ } }
    const allowed = new Set(['src/lib/dashboardEntitlements.ts:21', 'src/lib/superadminOrg.ts:31']);
    const unexpected = hits.filter((h) => !allowed.has(h) && !/supabase\/functions\/generate-proposal\/index\.ts/.test(h));
    assert.deepEqual(unexpected, []);
  });

  test('the owner has no credit balance constant; the session reads the real profile row for everybody', () => {
    assert.ok(!/credits_remaining\s*:\s*999/.test(src('src/lib/superadmin.ts')));
    assert.ok(!/monthly_credit_limit\s*:\s*999/.test(src('src/lib/superadmin.ts')));
    const session = src('src/contexts/SessionContext.tsx');
    assert.match(session, /creditsStatus/);
    assert.match(session, /isOwnerEntitlement/);
    assert.ok(!/OWNER_PRIVILEGES\.credits_remaining/.test(session));
    assert.match(session, /setCreditsStatus\('error'\)/);
  });

  test('BYOK never creates a balance and client deduction cannot report a fake unlimited remainder', () => {
    const svc = src('src/services/creditService.ts');
    assert.ok(!/999999|999_999/.test(svc));
    assert.doesNotMatch(svc, /remaining: -1/);
    assert.match(svc, /Client-side credit deduction is not authoritative/);
    assert.doesNotMatch(svc, /deduct_monthly_credit/);
    const widget = src('src/components/CreditCounterWidget.tsx');
    assert.match(widget, /creditsStatus/);
  });
});

describe('Credit History screen states', () => {
  const panel = src('src/components/dashboard/CreditActivityPanel.tsx');
  const dash = src('src/pages/Dashboard.tsx');

  test('it has loading, error with retry, an empty state and an empty-balance call to action', () => {
    for (const id of ['credit-history-loading', 'credit-history-error', 'credit-history-no-rows', 'credit-history-empty-balance', 'credit-history-gap']) {
      assert.ok(panel.includes(`data-testid="${id}"`), id);
    }
    assert.match(panel, /onRetry/);
    assert.match(panel, /\/pricing/);
  });

  test('it never mixes units or periods: totals come from summarizeLedger and are compared with the balance', () => {
    assert.match(panel, /summarizeLedger\(/);
    assert.match(panel, /reconcileLedger\(/);
  });

  test('the Dashboard loads the whole recent ledger with an explicit status and reloads it after a paid action', () => {
    assert.match(dash, /CREDIT_ACTIVITY_LIMIT\s*=\s*500/);
    assert.match(dash, /setCreditActivityStatus\('error'\)/);
    assert.match(dash, /setCreditActivityStatus\('ready'\)/);
    assert.match(dash, /fetchCreditActivity\(/);
    assert.ok(!/isUnlimited \? 999999/.test(dash));
  });

  test('the customer is told what an action costs and what happens on failure', () => {
    assert.match(panel, /20/);
    assert.match(panel, /refund|iade/i);
  });
});

describe('S14 ledger contract (migration text)', () => {
  test('the ledger is append-only and not writable by browser roles', () => {
    assert.match(S14_CODE, /credit_transactions_no_rewrite/);
    assert.match(S14_CODE, /CREDIT_LEDGER_IMMUTABLE/);
    assert.match(S14_CODE, /BEFORE UPDATE OR DELETE ON public\.credit_transactions/);
    assert.match(S14_CODE, /REVOKE ALL ON TABLE public\.credit_transactions FROM PUBLIC, anon, authenticated/);
    assert.match(S14_CODE, /GRANT SELECT ON TABLE public\.credit_transactions TO authenticated/);
    assert.doesNotMatch(S14_CODE, /GRANT\s+(INSERT|UPDATE|DELETE|ALL)[^;]*credit_transactions[^;]*TO\s+(authenticated|anon|PUBLIC)/i);
  });

  test('grants are idempotent: unique idempotency key, one signup bonus per account, ON CONFLICT DO NOTHING', () => {
    assert.match(S14_CODE, /credit_transactions_idem_key/);
    assert.match(S14_CODE, /credit_transactions_signup_once/);
    assert.match(S14_CODE, /ON CONFLICT \(user_id, idempotency_key\) WHERE idempotency_key IS NOT NULL DO NOTHING/);
    assert.match(S14_CODE, /ai:' \|\| .*:spend|'ai:'/);
  });

  test('the signup bonus is granted in the spendable balance (all three alias columns) exactly once', () => {
    const fn = S14_CODE.slice(S14_CODE.indexOf('CREATE OR REPLACE FUNCTION public.handle_new_user()'));
    assert.match(fn, /100, 100, 100/);
    assert.match(fn, /IF NOT EXISTS \(\s*SELECT 1 FROM public\.credit_transactions WHERE user_id = new\.id AND transaction_type = 'signup_bonus'/);
    assert.match(fn, /ON CONFLICT \(user_id\) DO NOTHING/);
  });

  test('every SECURITY DEFINER function pins search_path and is closed to browser roles', () => {
    const defs = S14_CODE.split(/CREATE OR REPLACE FUNCTION /).slice(1);
    assert.ok(defs.length >= 6);
    for (const d of defs) {
      const head = d.slice(0, d.indexOf('$'));
      if (/SECURITY DEFINER/.test(head)) assert.match(head, /SET search_path/, head.split('(')[0]);
    }
    for (const fn of ['credit_ledger_write', 'credit_admin_adjust', 'credit_ledger_reconciliation']) {
      assert.match(S14_CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated`));
    }
    assert.match(S14_CODE, /GRANT EXECUTE ON FUNCTION public\.credit_admin_adjust\([^)]*\) TO service_role/);
    assert.match(S14_CODE, /GRANT EXECUTE ON FUNCTION public\.credit_ledger_reconciliation\([^)]*\) TO service_role/);
  });

  test('a manual adjustment needs an admin actor, a written reason and a bounded, non-negative result', () => {
    const body = S14_CODE.slice(S14_CODE.indexOf('FUNCTION public.credit_admin_adjust'));
    assert.match(body, /has_role\(_actor_user_id, 'admin'\)/);
    assert.match(body, /char_length\(btrim\(_reason\)\) < 10/);
    assert.match(body, /abs\(_delta\) > 100000/);
    assert.match(body, /admin_adjustment/);
  });

  test('nothing in S14 changes, deletes or invents an existing balance or history row', () => {
    assert.doesNotMatch(S14_CODE, /\bDELETE\s+FROM\s+public\.(credit_transactions|profiles)\b/i);
    assert.doesNotMatch(S14_CODE, /\bTRUNCATE\b/i);
    assert.doesNotMatch(S14_CODE, /UPDATE\s+public\.profiles\s+SET[^;]*WHERE\s+true/i);
    assert.doesNotMatch(S14_CODE, /INSERT INTO public\.credit_transactions[\s\S]{0,200}SELECT[\s\S]{0,200}FROM public\.profiles/i);
  });

  test('every money-moving function is attributed to a reason so the ledger names the cause', () => {
    for (const reason of ['explicit', 'usage', 'monthly_grant', 'subscription_grant', 'single_pass_purchase', 'billing_claim', 'purchase_refund', 'purchase_restore']) {
      assert.ok(S14_CODE.includes(`'${reason}'`), reason);
    }
  });

  test('S14 is the last step of the production bundle, after the Paddle details step, and the bundle contains it once', () => {
    const manifest = JSON.parse(src('supabase/production-release/manifest.json'));
    const ids = manifest.steps.map((s) => s.id);
    assert.equal(ids.at(-1), 'S14');
    assert.equal(manifest.steps.at(-1).file, 'supabase/migration-drafts/20261221040000_credit_ledger_completeness.sql');
    const bundle = src('supabase/production-release/production-bundle.sql');
    assert.equal(bundle.split(/^-- ===== S14: /m).length - 1, 1);
    assert.ok(bundle.indexOf('-- ===== S14: ') > bundle.indexOf('-- ===== S13: '));
  });
});

describe('reconciliation report and release docs', () => {
  test('the reconciliation report is read-only and prints no personal data', () => {
    const sql = src('supabase/production-release/credit-reconciliation.sql');
    const code = sql.split('\n').filter((l) => !l.trim().startsWith('--') && !l.trim().startsWith('\\')).join('\n');
    assert.doesNotMatch(code, /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT)\b/i);
    assert.doesNotMatch(code, /\bemail\b|full_name/i);
    assert.match(code, /credit_ledger_reconciliation\(/);
    assert.match(sql, /credit_admin_adjust/);
  });

  test('postcheck verifies S14 and the release notes describe the order and the limits', () => {
    const post = src('supabase/production-release/postcheck.sql');
    for (const name of ['credit_transactions_no_rewrite', 'zzz_profiles_credit_ledger', 'credit_admin_adjust', 'credit_transactions_signup_once']) assert.ok(post.includes(name), name);
    const doc = src('docs/PRODUCTION_RELEASE.md');
    assert.match(doc, /## 14\. Credit system repair/);
    assert.match(doc, /remaining_credits.*default of \*\*50\*\*/);
    assert.match(doc, /Not done:/);
  });
});
describe('server-side deduction contract (the browser decides nothing)', () => {
  const gate = src('server/_lib/aiGate.ts');
  const policy = src('server/_lib/aiPolicy.ts');
  const credits = src('server/_lib/aiCredits.ts');

  test('the cost comes from the server policy table, 20 credits, and the client cannot set it', () => {
    assert.match(policy, /export const SERVER_COST_PER_ACTION = 20;/);
    assert.match(gate, /reserveAiAction\(\{ userId, requestId, kind, credits: SERVER_COST_PER_ACTION \}\)/);
    assert.match(gate, /delete sanitized\.customApiKey/);
  });

  test('credits are reserved before the handler runs and settled (commit or refund) after it', () => {
    assert.ok(gate.indexOf('reserveAiAction({') < gate.indexOf("outcome: genuine ? 'commit' : 'refund'"));
    assert.match(gate, /code: 'insufficient_credits'/);
    assert.match(gate, /\}, 402\)/);
    assert.match(gate, /code: 'subscription_lapsed'/);
    assert.match(gate, /error: 'duplicate_request'/);
    assert.match(gate, /HANDLER_DEADLINE_MS/);
  });

  test('only a genuine AI result is charged; fallbacks, templates, heuristics and discarded results are refunded', () => {
    for (const flag of ["json.fallback !== true", "json.aiGenerated !== false", "json.discarded !== true", "json.source !== 'template'", "json.source !== 'heuristic'"]) {
      assert.ok(gate.includes(flag), flag);
    }
  });

  test('the reservation and the refund are database functions closed to browser roles', () => {
    assert.match(credits, /ai_action_reserve/);
    assert.match(credits, /ai_action_settle/);
    const s8 = src('supabase/migration-drafts/20261220090000_ai_action_credit_ledger.sql');
    assert.match(s8, /REVOKE ALL ON FUNCTION public\.ai_action_reserve\([^)]*\) FROM PUBLIC, anon, authenticated/);
    assert.match(s8, /REVOKE ALL ON FUNCTION public\.ai_action_settle\([^)]*\) FROM PUBLIC, anon, authenticated/);
  });
});
