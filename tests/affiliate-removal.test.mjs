/**
 * The affiliate / referral program is retired.
 *
 * Proves: no code path can register an affiliate, create a referral link or code, attribute a new customer, create
 * or accrue a commission, or start a payout; the retired endpoints answer 410 and touch nothing; historical records
 * and their access rules are preserved; normal signup, Paddle checkout, plans, prices and entitlements are unchanged.
 * The SQL behaviour of the draft migration is proven on PostgreSQL by
 * supabase/migration-drafts/isolated-db/affiliate-retirement-test.mjs (not part of npm test).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function walk(dir, exts, out = []) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return out;
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) walk(rel, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(rel);
  }
  return out;
}

const ACTIVE_CODE = [
  ...walk('server', ['.ts']), ...walk('api', ['.ts']), ...walk('supabase/functions', ['.ts']),
  ...walk('src', ['.ts', '.tsx']),
].filter((f) => !f.startsWith(join('src', 'integrations')));

// ── retired endpoints ────────────────────────────────────────────────────────
let fetchCalls = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (...args) => { fetchCalls.push(args[0]); throw new Error('network must not be used by a retired endpoint'); };
});
afterEach(() => { globalThis.fetch = realFetch; });

const { default: affiliateMe } = await import('../server/affiliate/me.ts');
const { default: affiliateTrack } = await import('../server/affiliate/track.ts');
const HEADERS = { 'content-type': 'application/json', authorization: 'Bearer some-user-token', 'x-forwarded-for': '203.0.113.9' };
const call = (api, method, body) => api.fetch(new Request('https://sovereignapp.pro/api/affiliate/x', {
  method, headers: HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}));

describe('retired endpoints cannot create any activity', () => {
  test('affiliate registration: /api/affiliate/me answers 410 and touches no network or database', async () => {
    for (const method of ['POST', 'GET']) {
      const res = await call(affiliateMe, method, method === 'POST' ? { code: 'MYCODE', payout_mode: 'monthly_recurring' } : undefined);
      assert.equal(res.status, 410, method);
      const body = await res.json();
      assert.equal(body.error, 'program_retired');
      assert.ok(!('referralUrl' in body) && !('partner' in body) && !('commissions' in body));
    }
    assert.deepEqual(fetchCalls, []);
  });

  test('referral attribution: /api/affiliate/track answers 410, never reads the body and touches nothing', async () => {
    const res = await call(affiliateTrack, 'POST', { code: 'PARTNER1', path: '/pricing', utm: 'x' });
    assert.equal(res.status, 410);
    assert.equal((await res.json()).error, 'program_retired');
    assert.deepEqual(fetchCalls, []);
  });

  test('no authentication, role or header makes a retired endpoint work (unauthenticated, user and admin-looking calls all get 410)', async () => {
    for (const headers of [{}, { authorization: 'Bearer admin-token', 'x-admin': 'true' }, { 'x-supabase-role': 'service_role' }]) {
      for (const api of [affiliateMe, affiliateTrack]) {
        const res = await api.fetch(new Request('https://sovereignapp.pro/api/affiliate/x', { method: 'POST', headers, body: '{}' }));
        assert.equal(res.status, 410);
      }
    }
    assert.deepEqual(fetchCalls, []);
  });

  test('CORS preflight still works for the old routes (browsers with a cached page do not get a network error)', async () => {
    const res = await affiliateMe.OPTIONS(new Request('https://sovereignapp.pro/api/affiliate/me', { method: 'OPTIONS' }));
    assert.ok(res.status === 200 || res.status === 204);
  });

  test('the routes stay registered, so old clients get a 410 instead of a platform 404', () => {
    const idx = read('api/index.ts');
    assert.match(idx, /'\/api\/affiliate\/me': affiliateMe/);
    assert.match(idx, /'\/api\/affiliate\/track': affiliateTrack/);
  });

  test('the retired handlers contain no database, service-role or Supabase access', () => {
    for (const f of ['server/affiliate/me.ts', 'server/affiliate/track.ts']) {
      const src = stripComments(read(f));
      assert.doesNotMatch(src, /SERVICE_ROLE|supabase|rest\/v1|auth\/v1|process\.env|fetch\(|affiliate_(partners|clicks|commissions)/i, f);
    }
    assert.ok(!existsSync(join(ROOT, 'server/_lib/affiliate.ts')), 'the write helpers are gone');
  });

  test('process-referral stays closed (410)', () => {
    const src = read('supabase/functions/process-referral/index.ts');
    assert.match(src, /410/);
    assert.match(src, /discontinued/);
    assert.doesNotMatch(src, /SERVICE_ROLE|createClient|bonus_credits\s*[:+]/);
  });
});

describe('no active code can create affiliate records, commissions or payouts', () => {
  test('no server, edge-function or client code touches the affiliate or referral tables', () => {
    for (const f of ACTIVE_CODE) {
      const src = stripComments(read(f));
      assert.doesNotMatch(src, /affiliate_(partners|clicks|commissions|codes)|from\(['"]referrals['"]\)|\/referrals\b|reward_referral_signup/, f);
    }
  });

  test('registration, link and code creation: no code calls /api/affiliate/* and none builds a referral link', () => {
    for (const f of ACTIVE_CODE.filter((x) => !x.startsWith(join('server', 'affiliate')) && x !== join('api', 'index.ts'))) {
      const src = stripComments(read(f));
      assert.doesNotMatch(src, /\/api\/affiliate/, f);
    }
    // api/index.ts only registers the routes whose handlers now answer 410
    const idx = stripComments(read('api/index.ts'));
    assert.equal((idx.match(/\/api\/affiliate/g) || []).length, 2);
    for (const f of ACTIVE_CODE) {
      assert.doesNotMatch(stripComments(read(f)), /[?&]ref=\$\{|mode=signup&ref=|referralUrl|referral_code\b/, f);
    }
  });

  test('commission creation and recurring accrual: the billing webhook and the checkout code know nothing about commissions', () => {
    for (const f of ['server/paddle-webhook.ts', 'server/billing/checkout.ts', 'server/_lib/paddle.ts', 'server/_lib/paddleWebhookVerify.ts']) {
      if (!existsSync(join(ROOT, f))) continue;
      assert.doesNotMatch(stripComments(read(f)), /commission|affiliate|referr/i, f);
    }
    for (const f of ACTIVE_CODE) {
      assert.doesNotMatch(stripComments(read(f)), /commission_usd|commission_pct|lifetime_commission|accrued/i, f);
    }
  });

  test('payout automation and scheduled jobs: none exist for affiliates', () => {
    const vercel = JSON.parse(read('vercel.json'));
    for (const c of vercel.crons || []) assert.doesNotMatch(JSON.stringify(c), /affiliate|referral|payout|commission/i);
    const cfg = read('supabase/config.toml');
    assert.doesNotMatch(cfg.replace(/\[functions\.process-referral\][^[]*/, ''), /affiliate|payout|commission/i);
    for (const f of ACTIVE_CODE) assert.doesNotMatch(stripComments(read(f)), /payout/i, f);
    for (const wf of walk('.github/workflows', ['.yml', '.yaml'])) assert.doesNotMatch(read(wf), /affiliate|payout|commission/i, wf);
  });

  test('checkout no longer forwards referral data to Paddle or adds affiliate parameters to checkout links', () => {
    const paddle = stripComments(read('server/_lib/paddle.ts'));
    assert.doesNotMatch(paddle, /referred_by|referredBy/);
    assert.doesNotMatch(stripComments(read('server/billing/checkout.ts')), /referredBy|referred_by/);
    const checkout = stripComments(read('src/lib/checkout.ts'));
    assert.doesNotMatch(checkout, /affiliate|aff_ref|AFFILIATE_|captureAffiliateCode|attachAffiliateTracking/i);
    assert.match(checkout, /export function attachCheckoutIdentity/);
    assert.match(checkout, /customer_email/);
    assert.doesNotMatch(stripComments(read('src/services/billing.ts')), /attachAffiliateTracking/);
  });

  test('new customers are not attributed: no ?ref= capture, no referred_by in signup, no local-storage code', () => {
    const app = stripComments(read('src/App.tsx'));
    assert.doesNotMatch(app, /AffiliateTracker|captureAffiliateCode|affiliate_ref|ReferralLanding/);
    const auth = stripComments(read('src/pages/Auth.tsx'));
    assert.doesNotMatch(auth, /referred_by/);
    assert.doesNotMatch(auth, /getItem\('affiliate_ref'\)/);
    for (const f of ACTIVE_CODE) assert.doesNotMatch(stripComments(read(f)), /setItem\(['"]affiliate_ref['"]/, f);
  });
});

describe('the program is gone from the product surface', () => {
  test('frontend components and pages are deleted', () => {
    for (const f of ['src/pages/Affiliates.tsx', 'src/pages/ReferralLanding.tsx', 'src/components/dashboard/AffiliateRecurringCard.tsx', 'src/components/dashboard/BonusCreditsBanner.tsx']) {
      assert.ok(!existsSync(join(ROOT, f)), f);
    }
  });

  test('old /affiliates and /ref links redirect to the home page, with no dead route and no lazy import', () => {
    const app = stripComments(read('src/App.tsx'));
    assert.match(app, /path="\/affiliates" element=\{<Navigate to="\/" replace \/>\}/);
    assert.match(app, /path="\/ref" element=\{<Navigate to="\/" replace \/>\}/);
    assert.doesNotMatch(app, /pages\/Affiliates|pages\/ReferralLanding/);
  });

  test('navigation, footer, dashboard, sitemap and translations no longer mention it', () => {
    assert.doesNotMatch(read('src/components/Header.tsx'), /affiliate/i);
    assert.doesNotMatch(read('src/pages/Dashboard.tsx'), /Affiliate|BonusCreditsBanner/);
    assert.doesNotMatch(read('public/sitemap.xml'), /affiliates/);
    assert.doesNotMatch(read('scripts/generate-sitemap.ts'), /affiliates/);
    assert.doesNotMatch(read('src/i18n/translations.ts'), /affiliates:|Earn 30|%30 kazan|30 % Provision|gagnez 30/i);
    for (const f of walk('src', ['.ts', '.tsx']).filter((x) => !x.startsWith(join('src', 'integrations')))) {
      assert.doesNotMatch(read(f), /Earn 30%|30% (monthly )?recurring|recurring commission|Become a partner|Generate my referral link/i, f);
    }
    assert.doesNotMatch(read('public/robots.txt'), /affiliate/i);
  });

  test('the extension no longer receives a referral code', () => {
    assert.doesNotMatch(stripComments(read('server/extension/me.ts')), /referral_code|referralCode/);
  });
});

describe('historical records are preserved', () => {
  test('the original migrations that created the affiliate and referral tables are still there and unedited by this change', () => {
    for (const f of [
      'supabase/migrations/20261105_affiliate_recurring_commissions.sql',
      'supabase/migrations/20261102_referral_five_signup_bonus.sql',
      'supabase/migrations/20260809000001_freemium_credits_affiliate_b2b.sql',
    ]) assert.ok(existsSync(join(ROOT, f)), f);
    assert.match(read('supabase/migrations/20261105_affiliate_recurring_commissions.sql'), /CREATE TABLE IF NOT EXISTS public\.affiliate_commissions/);
    const types = read('src/integrations/supabase/types.ts');
    for (const t of ['affiliate_commissions', 'affiliate_partners', 'affiliate_clicks', 'referrals']) assert.match(types, new RegExp(`${t}: \\{`), t);
  });

  test('the draft migration drops, deletes and rewrites nothing, and is a reviewed draft outside supabase/migrations', () => {
    const dir = 'supabase/production-release/affiliate-retirement';
    const f = `${dir}/affiliate-program-retirement.sql`;
    const sql = read(f);
    const body = stripComments(sql.replace(/^--.*$/gm, ''));
    assert.match(sql, /DRAFT\. NOT APPLIED/);
    assert.ok(!existsSync(join(ROOT, 'supabase/migration-drafts/20261221050000_affiliate_program_retirement.sql')));
    assert.doesNotMatch(body, /DROP\s+(TABLE|COLUMN|SCHEMA)|ALTER\s+TABLE[^;]*(DROP|RENAME)|TRUNCATE\s+(TABLE\s+)?public|DELETE\s+FROM|UPDATE\s+public\.(affiliate|referrals|profiles\s+SET)/i);
    assert.doesNotMatch(body, /\bBEGIN;|\bCOMMIT;/, 'bundles run with --single-transaction');
    assert.match(body, /REVOKE ALL ON public\.%I FROM anon, authenticated/);
    assert.match(body, /GRANT SELECT ON public\.%I TO anon, authenticated/);
    assert.match(body, /BEFORE INSERT ON public\.%I/);
    assert.match(body, /affiliate_partners.*affiliate_clicks.*affiliate_commissions.*referrals.*affiliate_codes/);
    assert.match(body, /reward_referral_signup\(\)/);
    // it must never raise inside the signup path
    for (const m of body.matchAll(/CREATE OR REPLACE FUNCTION public\.(retired_referral_freeze_\w+|reward_referral_signup)\b[\s\S]*?\$(fn)?\$\s*;/g)) {
      assert.doesNotMatch(m[0], /RAISE/, m[1]);
    }
    assert.ok(!readdirSync(join(ROOT, 'supabase/migrations')).some((n) => /affiliate_program_retirement/.test(n)), 'not applied through the migrations folder');
    // owner-applied after review: in no bundle and in no manifest step, so a release run cannot apply it by accident
    for (const b of ['production-bundle.sql', 'production-bundle-held-for-owner.sql']) {
      assert.doesNotMatch(read(`supabase/production-release/${b}`), /retired_affiliate_refuse_insert/, b);
    }
    assert.doesNotMatch(read('supabase/production-release/manifest.json'), /affiliate-retirement|affiliate_program_retirement/);
    const rb = read(`${dir}/affiliate-program-retirement-rollback.sql`);
    assert.match(rb, /DROP TRIGGER IF EXISTS retired_refuse_insert/);
    assert.match(rb, /reward_referral_signup/);
    assert.doesNotMatch(stripComments(rb.replace(/^--.*$/gm, '')), /DROP\s+(TABLE|COLUMN)|DELETE\s+FROM|TRUNCATE\s+(TABLE\s+)?public/i);
  });

  test('the read-only obligations query changes nothing', () => {
    const sql = read('supabase/production-release/affiliate-retirement/affiliate-obligations-readonly.sql');
    const body = sql.replace(/^--.*$/gm, '');
    assert.doesNotMatch(body, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|TRUNCATE)\b/i);
    assert.match(body, /affiliate_commissions/);
  });

  test('the docs do not claim that earned commissions were cancelled, and flag the open obligation for the owner', () => {
    const doc = read('docs/AFFILIATE_RETIREMENT.md');
    assert.match(doc, /does not cancel commissions already earned/i);
    assert.match(doc, /Owner action required/);
    assert.match(doc, /accrued/);
    assert.doesNotMatch(doc, /commissions? (were|are|have been) (cancelled|forfeited|voided|waived)/i);
  });
});

describe('billing, signup and entitlements are unaffected', () => {
  test('plan prices and monthly credits are unchanged', async () => {
    const money = await import('../src/config/money.ts');
    assert.deepEqual(money.PLAN_PRICES_CENTS.standard, { monthly: 899, annual: 8291 });
    assert.deepEqual(money.PLAN_PRICES_CENTS.pro, { monthly: 1699, annual: 15291 });
    assert.deepEqual(money.PLAN_PRICES_CENTS.elite, { monthly: 4399, annual: 39591 });
    assert.deepEqual(money.PLAN_PRICES_CENTS.enterprise, { monthly: 17899, annual: 161091 });
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /standard: 500,[\s\S]*pro: 2500,[\s\S]*elite: 5000,[\s\S]*enterprise: 10000/);
  });

  test('the Paddle checkout still builds a transaction with plan, user and billing-cycle custom data', () => {
    const paddle = stripComments(read('server/_lib/paddle.ts'));
    assert.match(paddle, /customData\.user_id = opts\.userId/);
    assert.match(paddle, /customData\.plan_id = opts\.planId/);
    assert.match(paddle, /customData\.billing_cycle = opts\.billingCycle/);
    assert.match(paddle, /items: \[\{ price_id: opts\.priceId, quantity: 1 \}\]/);
    assert.match(stripComments(read('server/billing/checkout.ts')), /createPaddleCheckout\(\{[\s\S]*priceId,[\s\S]*planId,[\s\S]*billingCycle,[\s\S]*guestId: body\.guestId/);
  });

  test('normal email signup is intact: signUp still sends the name and the confirmation redirect, and still routes to onboarding', () => {
    const auth = stripComments(read('src/pages/Auth.tsx'));
    assert.match(auth, /supabase\.auth\.signUp\(\{[\s\S]*email: formData\.email[\s\S]*password: formData\.password[\s\S]*emailRedirectTo: `\$\{window\.location\.origin\}\/dashboard`[\s\S]*full_name: formData\.fullName/);
    assert.match(auth, /navigate\(postAuthPath\(\) \|\| '\/onboarding'\)/);
    assert.match(auth, /setShowEmailConfirmation\(true\)/);
    assert.match(auth, /signInWithOAuth|lovable\.auth|signInWithPassword/);
  });

  test('the Paddle webhook and billing routes are still registered', () => {
    const idx = read('api/index.ts');
    assert.match(idx, /'\/api\/billing\/checkout'/);
    assert.match(idx, /'\/api\/billing\/webhook': billingWebhook/);
  });
});
