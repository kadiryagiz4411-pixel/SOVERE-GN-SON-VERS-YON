/**
 * Production release candidate regressions:
 *   - Standard Annual is $82.91 (8291 cents) in every money table and in every user-facing price string
 *   - BYOK keys that are too short never bypass the quota
 *   - guest cookies that cannot be decoded never become a 500
 *   - Smart Match has a per-address daily ceiling for anonymous callers
 *   - a version bump keeps Supabase sessions
 *   - vercel.json canonicalises the apex host and sets baseline security headers
 *   - the share portal talks to the database only through the passcode-checked RPCs
 * No network, no database, no AI provider is reached.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

for (const key of Object.keys(process.env)) {
  if (/OPENAI|OPEN_AI/i.test(key)) delete process.env[key];
}
process.env.GUEST_QUOTA_SECRET = 'guest-fixture-secret-0123456789-abcdefghij';

const serverMoney = await import('../server/_lib/money.ts');
const clientMoney = await import('../src/config/money.ts');
const openai = await import('../server/_lib/openai.ts');
const guest = await import('../server/_lib/guestQuota.ts');
const policy = await import('../server/_lib/aiPolicy.ts');
const version = await import('../src/config/version.ts');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx?|html|md)$/.test(name)) out.push(full);
  }
  return out;
}

describe('Standard Annual is $82.91 everywhere', () => {
  test('server and client money tables agree on every price', () => {
    assert.equal(serverMoney.PLAN_PRICES_CENTS.standard.annual, 8291);
    assert.equal(clientMoney.PLAN_PRICES_CENTS.standard.annual, 8291);
    assert.deepEqual(serverMoney.PLAN_PRICES_CENTS, clientMoney.PLAN_PRICES_CENTS);
    assert.equal(serverMoney.planAmountCents('standard', 'annual'), 8291);
    assert.equal(clientMoney.planAmountCents('standard', 'annual'), 8291);
    assert.equal(serverMoney.planAmountCents('starter', 'yearly'), 8291);
    assert.equal(serverMoney.SINGLE_PASS_CENTS, 199);
  });

  test('the formatted label is $82.91/year', () => {
    assert.equal(clientMoney.annualPriceLabel('standard'), '$82.91/year');
  });

  test('the superseded annual total is only kept as a legacy webhook amount', () => {
    assert.equal(serverMoney.LEGACY_PLAN_PRICES_CENTS.standard.annual, 10799);
    const offenders = walk(join(ROOT, 'src'))
      .filter((f) => !f.endsWith(join('config', 'money.ts')))
      .filter((f) => /107\.99|10799/.test(readFileSync(f, 'utf8')));
    assert.deepEqual(offenders, []);
  });

  test('the displayed annual saving is computed from real prices, never overstated', () => {
    assert.equal(clientMoney.annualSavingsPercent('standard'), 23);
    for (const plan of ['pro', 'elite', 'enterprise']) {
      assert.ok(clientMoney.annualSavingsPercent(plan) <= clientMoney.ANNUAL_DISCOUNT_PERCENT);
    }
  });
});

describe('BYOK key validation', () => {
  test('short, blank and placeholder keys are not treated as a custom key', () => {
    assert.equal(openai.isUsableCustomApiKey('x'), false);
    assert.equal(openai.isUsableCustomApiKey('1234567890'), false);
    assert.equal(openai.isUsableCustomApiKey('   '), false);
    assert.equal(openai.isUsableCustomApiKey(undefined), false);
    assert.equal(openai.isUsableCustomApiKey('sk-test-0123456789'), true);
  });

  test('the gate uses the same rule the provider call uses', () => {
    const gate = read('server/_lib/aiGate.ts');
    assert.match(gate, /isUsableCustomApiKey\(body\.customApiKey\)/);
    assert.doesNotMatch(gate, /Boolean\(body\.customApiKey\)/);
  });
});

describe('guest quota hardening', () => {
  test('a malformed guest cookie is ignored instead of throwing', () => {
    const req = new Request('https://www.sovereignapp.pro/api/proposal', {
      headers: { cookie: 'sov_guest=%E0%A4%A; other=1' },
    });
    const text = read('server/_lib/guestQuota.ts');
    const cookieName = /const COOKIE = '([^']+)'/.exec(text)[1];
    const bad = new Request(req.url, { headers: { cookie: `${cookieName}=%E0%A4%A` } });
    const quota = guest.inspectGuestQuota(bad);
    assert.equal(quota.allowed, true);
    assert.equal(quota.used, 0);
  });

  test('Smart Match has a daily anonymous ceiling', () => {
    const rule = policy.AI_POLICIES.smart_match.guestFreeDaily;
    assert.ok(rule && rule.limit > 0 && rule.limit <= 100);
    assert.equal(rule.windowMs, 24 * 60 * 60_000);
    assert.match(read('server/_lib/aiGate.ts'), /guestFreeDaily/);
  });
});

describe('client state', () => {
  test('a version bump never deletes Supabase session keys', () => {
    assert.equal(version.isPreservedKey('sb-tgexkepjmxydhmahhcnd-auth-token'), true);
    assert.equal(version.isPreservedKey('sb-anything-auth-token-code-verifier'), true);
    assert.equal(version.isPreservedKey('some-random-cache-key'), false);
  });

  test('a stored BYOK key is removed when the user signs out', () => {
    const src = read('src/contexts/SessionContext.tsx');
    assert.match(src, /SIGNED_OUT[\s\S]{0,400}sovereign_byok_key/);
  });
});

describe('vercel.json', () => {
  const cfg = JSON.parse(read('vercel.json'));

  test('the www host redirects permanently to the canonical apex with the path kept', () => {
    const rule = cfg.redirects.find((r) => r.has?.some((h) => h.type === 'host' && h.value === 'www.sovereignapp.pro'));
    assert.ok(rule, 'www redirect missing');
    assert.equal(rule.destination, 'https://sovereignapp.pro/$1');
    assert.equal(rule.source, '/(.*)');
    assert.equal(rule.permanent, true, 'www is permanently retired in favour of the apex');
    assert.ok(
      !cfg.redirects.some((r) => r.has?.some((h) => h.type === 'host' && h.value === 'sovereignapp.pro')),
      'the apex must never redirect (that would loop with the www rule)',
    );
  });

  test('baseline security headers are present on every route', () => {
    const block = cfg.headers.find((h) => h.source === '/(.*)');
    assert.ok(block);
    const map = Object.fromEntries(block.headers.map((h) => [h.key, h.value]));
    assert.equal(map['X-Content-Type-Options'], 'nosniff');
    assert.ok(map['Referrer-Policy']);
    assert.ok(map['Permissions-Policy']);
    assert.match(map['Content-Security-Policy'], /frame-ancestors 'self'/);
  });

  test('API responses are never cached and the API function allows the AI time budget', () => {
    assert.equal(cfg.functions['api/index.ts'].maxDuration, 60);
    const api = cfg.headers.find((h) => h.source === '/api/(.*)');
    assert.match(api.headers.find((h) => h.key === 'Cache-Control').value, /no-store/);
  });
});

describe('share portal', () => {
  const links = read('src/lib/sharing/shareLinks.ts');
  const portal = read('src/pages/SharePortal.tsx');
  const proposal = read('src/pages/ProposalView.tsx');

  test('visitors reach shares only through the passcode-checked RPCs', () => {
    assert.match(links, /rpc\('get_share_portal'/);
    // The portal is read-only: the client approve / reject calls were removed with the hiring redesign.
    assert.doesNotMatch(links, /rpc\('submit_client_decision'/);
    assert.doesNotMatch(links, /rpc\('get_share_decisions'/);
    assert.match(proposal, /rpc\('get_shared_proposal'/);
    assert.doesNotMatch(links, /from\('client_decisions'\)/);
    assert.doesNotMatch(proposal, /from\('proposals'\)/);
  });

  test('the passcode is never compared in the browser', () => {
    assert.doesNotMatch(portal, /input === passcode/);
    assert.doesNotMatch(portal, /setUnlocked/);
  });

  test('the migration that closes direct table access ships with the RPCs the UI calls', () => {
    const sql = read('supabase/migration-drafts/20261221000000_production_security_hardening.sql');
    for (const fn of ['get_share_portal', 'submit_client_decision', 'get_share_decisions', 'get_shared_proposal']) {
      assert.match(sql, new RegExp(`FUNCTION public\\.${fn}\\(`), `${fn} missing from the migration`);
    }
  });
});
