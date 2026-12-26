/**
 * Billing configuration diagnostics, Paddle price preview and checkout client behaviour.
 * No network, no database, no payments: Paddle is replaced by an in-process fetch stub.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const paddleEnv = await import('../server/_lib/paddleEnv.ts');
const report = await import('../server/_lib/billingConfigReport.ts');
const configCheck = (await import('../server/billing/config-check.ts')).default;
const prices = await import('../server/billing/prices.ts');

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const KEYS = [
  'PADDLE_ENV', 'PADDLE_ENVIRONMENT', 'VITE_PADDLE_ENV', 'PADDLE_API_KEY', 'PADDLE_API_TOKEN', 'PADDLE_WEBHOOK_SECRET',
  'VITE_PADDLE_CLIENT_TOKEN', 'VERCEL_ENV', 'SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY',
  'PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_STARTER_ANNUAL', 'PADDLE_PRICE_STANDARD_MONTHLY', 'PADDLE_PRICE_STANDARD_ANNUAL',
  'PADDLE_PRICE_PRO_MONTHLY', 'PADDLE_PRICE_PRO_ANNUAL', 'PADDLE_PRICE_ELITE_MONTHLY', 'PADDLE_PRICE_ELITE_ANNUAL',
  'PADDLE_PRICE_AGENCY_MONTHLY', 'PADDLE_PRICE_AGENCY_ANNUAL', 'PADDLE_PRICE_ENTERPRISE_MONTHLY', 'PADDLE_PRICE_ENTERPRISE_ANNUAL',
  'PADDLE_PRICE_SINGLE_PASS', 'PADDLE_PRICE_PASS',
];
const saved = {};
const realFetch = globalThis.fetch;

const SECRET_KEY = 'pdl_live_SECRETKEYVALUE123';
const SECRET_WEBHOOK = 'pdl_ntfset_SECRETWEBHOOK456';
const SECRET_ROLE = 'SERVICE-ROLE-SECRET-789';

function liveEnv(overrides = {}) {
  Object.assign(process.env, {
    PADDLE_ENV: 'production', VITE_PADDLE_ENV: 'production', VERCEL_ENV: 'production',
    PADDLE_API_KEY: SECRET_KEY, PADDLE_WEBHOOK_SECRET: SECRET_WEBHOOK, VITE_PADDLE_CLIENT_TOKEN: 'live_clienttoken',
    SUPABASE_URL: 'https://tgexkepjmxydhmahhcnd.supabase.co', VITE_SUPABASE_URL: 'https://tgexkepjmxydhmahhcnd.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: SECRET_ROLE, SUPABASE_ANON_KEY: 'anonkey',
    PADDLE_PRICE_STARTER_MONTHLY: 'pri_stdm', PADDLE_PRICE_STARTER_ANNUAL: 'pri_stdy',
    PADDLE_PRICE_PRO_MONTHLY: 'pri_prom', PADDLE_PRICE_PRO_ANNUAL: 'pri_proy',
    PADDLE_PRICE_ELITE_MONTHLY: 'pri_elitem', PADDLE_PRICE_ELITE_ANNUAL: 'pri_elitey',
    PADDLE_PRICE_AGENCY_MONTHLY: 'pri_agencym', PADDLE_PRICE_AGENCY_ANNUAL: 'pri_agencyy',
    PADDLE_PRICE_SINGLE_PASS: 'pri_pass',
    ...overrides,
  });
}

beforeEach(() => {
  for (const key of KEYS) { saved[key] = process.env[key]; delete process.env[key]; }
});
afterEach(() => {
  for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  globalThis.fetch = realFetch;
});

describe('environment validation names the broken variable and never a value', () => {
  test('missing environment fails loudly, there is no default', () => {
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    assert.match(paddleEnv.paddleEnvironmentProblem(), /PADDLE_ENV is not set/);
  });

  test('a value pasted with quotes or extra text is reported with the variable name', () => {
    liveEnv({ PADDLE_ENV: '"production" VITE_PADDLE_ENV="production"' });
    const reason = paddleEnv.paddleEnvironmentProblem();
    assert.match(reason, /^PADDLE_ENV must be exactly/);
    assert.match(reason, /quotes, spaces/);
    assert.doesNotMatch(reason, /VITE_PADDLE_ENV="production"/);
  });

  test('a malformed API key is refused without echoing it', () => {
    liveEnv({ PADDLE_API_KEY: 'pdl_live_abc def' });
    const reason = paddleEnv.paddleEnvironmentProblem();
    assert.match(reason, /PADDLE_API_KEY contains quotes, spaces/);
    assert.doesNotMatch(reason, /abc def/);
  });

  test('Live and Sandbox stay separated', () => {
    liveEnv({ PADDLE_API_KEY: 'pdl_sdbx_abc' });
    assert.match(paddleEnv.paddleEnvironmentProblem(), /sandbox Paddle API key is configured for the production/);
    liveEnv({ PADDLE_API_KEY: SECRET_KEY, PADDLE_ENV: 'sandbox', VITE_PADDLE_ENV: 'sandbox', VERCEL_ENV: 'preview' });
    assert.match(paddleEnv.paddleEnvironmentProblem(), /live Paddle API key is configured for the sandbox/);
    liveEnv({ VERCEL_ENV: 'preview' });
    assert.match(paddleEnv.paddleEnvironmentProblem(), /preview deployment may only use the Paddle sandbox/);
    liveEnv({ VITE_PADDLE_ENV: 'sandbox' });
    assert.match(paddleEnv.paddleEnvironmentProblem(), /disagree/);
  });

  test('a fully valid Live configuration is accepted', () => {
    liveEnv();
    assert.equal(paddleEnv.paddleEnvironmentProblem(), null);
  });
});

describe('billing configuration report', () => {
  test('a complete Live configuration is ready', () => {
    liveEnv();
    const result = report.buildBillingConfigReport();
    assert.equal(result.checkoutReady, true);
    assert.equal(result.paddleEnvironment, 'production');
    assert.deepEqual(result.items.filter((i) => i.required && i.status !== 'ok'), []);
  });

  test('a missing or invalid price ID is named and blocks readiness', () => {
    liveEnv({ PADDLE_PRICE_ELITE_ANNUAL: '', PADDLE_PRICE_PRO_MONTHLY: 'pro_01productid' });
    const result = report.buildBillingConfigReport();
    assert.equal(result.checkoutReady, false);
    const problems = result.items.filter((i) => i.required && i.status !== 'ok');
    assert.ok(problems.some((p) => p.name === 'PADDLE_PRICE_ELITE_ANNUAL' && p.status === 'missing'));
    assert.ok(problems.some((p) => p.name === 'PADDLE_PRICE_PRO_MONTHLY' && p.status === 'invalid'));
    assert.equal(result.plans.elite.yearly.configured, false);
    assert.equal(result.plans.standard.monthly.configured, true);
  });

  test('aliases satisfy the check (Standard = Starter, Agency = Enterprise)', () => {
    liveEnv({ PADDLE_PRICE_STARTER_MONTHLY: '', PADDLE_PRICE_STANDARD_MONTHLY: 'pri_alias', PADDLE_PRICE_AGENCY_ANNUAL: '', PADDLE_PRICE_ENTERPRISE_ANNUAL: 'pri_aliastwo' });
    const result = report.buildBillingConfigReport();
    assert.equal(result.plans.standard.monthly.variable, 'PADDLE_PRICE_STANDARD_MONTHLY');
    assert.equal(result.plans.enterprise.yearly.variable, 'PADDLE_PRICE_ENTERPRISE_ANNUAL');
    assert.equal(result.checkoutReady, true);
  });

  test('a corrupted SUPABASE_URL (pasted extra text) is flagged', () => {
    liveEnv({ SUPABASE_URL: 'https://iqlevcdkqzpgttuiqons.supabase.co" VITE_SUPABASE_ANON_KEY="x' });
    const result = report.buildBillingConfigReport();
    const url = result.items.find((i) => i.name === 'SUPABASE_URL');
    assert.equal(url.status, 'invalid');
  });

  test('server and browser pointing at different Supabase projects is flagged', () => {
    liveEnv({ VITE_SUPABASE_URL: 'https://otherprojectref.supabase.co' });
    const mismatch = report.buildBillingConfigReport().items.find((i) => i.name === 'SUPABASE_URL matches VITE_SUPABASE_URL');
    assert.equal(mismatch.status, 'invalid');
  });

  test('a sandbox client token in Production is flagged', () => {
    liveEnv({ VITE_PADDLE_CLIENT_TOKEN: 'test_abc' });
    const token = report.buildBillingConfigReport().items.find((i) => i.name === 'VITE_PADDLE_CLIENT_TOKEN');
    assert.equal(token.status, 'invalid');
    assert.match(token.note, /must start with live_/);
  });

  test('the HTTP endpoint never returns a secret value', async () => {
    liveEnv({ PADDLE_PRICE_PRO_ANNUAL: '' });
    const res = await configCheck.fetch(new Request('https://sovereignapp.pro/api/billing/config-check'));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /no-store/);
    const text = await res.text();
    for (const secret of [SECRET_KEY, SECRET_WEBHOOK, SECRET_ROLE, 'live_clienttoken', 'pri_stdm']) {
      assert.equal(text.includes(secret), false, `response must not contain ${secret}`);
    }
    const body = JSON.parse(text);
    assert.equal(body.checkoutReady, false);
    assert.ok(body.problems.some((p) => p.name === 'PADDLE_PRICE_PRO_ANNUAL'));
  });

  function mockApproval({ onboardingStatus, domains }) {
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.includes('/checkout-domains')) {
        return new Response(JSON.stringify({ data: domains }), { status: 200 });
      }
      if (href.includes('/verifications')) {
        return new Response(JSON.stringify({
          data: [{ verification_type: 'onboarding', status: onboardingStatus, updated_at: '2026-12-20T02:27:23.409Z' }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unmocked' }), { status: 404 });
    };
  }

  async function approvalBody() {
    const res = await configCheck.fetch(new Request('https://sovereignapp.pro/api/billing/config-check'));
    return res.json();
  }

  test('live checkout stays closed until seller onboarding is completed and the sales domain is approved', async () => {
    liveEnv();
    mockApproval({ onboardingStatus: 'pending', domains: [] });
    const body = await approvalBody();
    assert.equal(body.checkoutReady, false);
    const approval = body.problems.find((p) => p.name === 'Paddle seller and checkout domain approval');
    assert.equal(approval?.note, 'seller onboarding or checkout domain is not approved');
  });

  test('completed onboarding does not open checkout while sovereignapp.pro is rejected', async () => {
    liveEnv();
    mockApproval({
      onboardingStatus: 'completed',
      domains: [
        { domain: 'sovereignapp.pro', status: 'rejected' },
        { domain: 'preview.example.vercel.app', status: 'approved' },
      ],
    });
    const body = await approvalBody();
    assert.equal(body.checkoutReady, false);
  });

  test('live checkout is ready only when onboarding is completed and sovereignapp.pro is approved', async () => {
    liveEnv();
    mockApproval({
      onboardingStatus: 'completed',
      domains: [{ domain: 'sovereignapp.pro', status: 'approved' }],
    });
    const body = await approvalBody();
    assert.equal(body.checkoutReady, true);
    assert.equal(body.problems.some((p) => p.name === 'Paddle seller and checkout domain approval'), false);
  });

  test('the route is registered and POST is refused', async () => {
    assert.match(read('api/index.ts'), /'\/api\/billing\/config-check': billingConfigCheck/);
    const res = await configCheck.fetch(new Request('https://x/api/billing/config-check', { method: 'POST' }));
    assert.equal(res.status, 405);
  });
});

describe('Paddle price preview endpoint', () => {
  test('country code validation', () => {
    assert.equal(prices.validCountryCode('tr'), 'TR');
    assert.equal(prices.validCountryCode('XX'), null);
    assert.equal(prices.validCountryCode('T1'), null);
    assert.equal(prices.validCountryCode(''), null);
    assert.equal(prices.validCountryCode(null), null);
    assert.equal(prices.validCountryCode('USA'), null);
  });

  test('visitor IP: public addresses only', () => {
    const req = (ip) => new Request('https://x', { headers: { 'x-forwarded-for': ip } });
    assert.equal(prices.visitorIp(req('203.0.113.9, 10.0.0.1')), '203.0.113.9');
    assert.equal(prices.visitorIp(req('10.1.2.3')), null);
    assert.equal(prices.visitorIp(req('not-an-ip')), null);
    assert.equal(prices.visitorIp(new Request('https://x')), null);
  });

  function paddleStub(calls) {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      const priceId = calls.at(-1).body.items[0].price_id;
      return new Response(JSON.stringify({ data: { currency_code: 'EUR', details: { line_items: [{ formatted_totals: { total: `€PADDLE-${priceId}` } }] } } }), { status: 200 });
    };
  }

  test('with a valid country header only the country is sent; totals are Paddle strings untouched', async () => {
    liveEnv();
    const calls = [];
    paddleStub(calls);
    const res = await prices.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices', { headers: { 'x-vercel-ip-country': 'DE' } }));
    const body = await res.json();
    assert.equal(body.available, true);
    assert.equal(body.countryCode, 'DE');
    assert.equal(body.prices.standard.monthly.total, '€PADDLE-pri_stdm');
    assert.equal(body.prices.single_pass.once.total, '€PADDLE-pri_pass');
    assert.equal(calls.length, 9);
    // The browser runs Paddle.PricePreview() with these ids; they are identifiers, never a key or token.
    assert.equal(body.priceIds.standard.monthly, 'pri_stdm');
    assert.equal(body.priceIds.enterprise.yearly, 'pri_agencyy');
    assert.equal(body.priceIds.single_pass.once, 'pri_pass');
    assert.ok(!JSON.stringify(body).includes('pdl_'));
    for (const call of calls) {
      assert.match(call.url, /^https:\/\/api\.paddle\.com\/pricing-preview$/);
      assert.deepEqual(call.body.address, { country_code: 'DE' });
      assert.equal('customer_ip_address' in call.body, false);
    }
  });

  test('without a country header the visitor IP is sent and no placeholder country is invented', async () => {
    liveEnv();
    const calls = [];
    paddleStub(calls);
    await prices.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices', { headers: { 'x-forwarded-for': '203.0.113.9' } }));
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.body.customer_ip_address, '203.0.113.9');
      assert.equal('address' in call.body, false);
    }
    calls.length = 0;
    await prices.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices', { headers: { 'x-vercel-ip-country': 'XX', 'x-forwarded-for': '203.0.113.9' } }));
    assert.ok(calls.every((c) => !('address' in c.body)));
  });

  test('no location at all: nothing is requested and nothing is shown', async () => {
    liveEnv();
    const calls = [];
    paddleStub(calls);
    const body = await (await prices.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices'))).json();
    assert.equal(body.available, false);
    assert.equal(body.reason, 'location_unknown');
    assert.equal(calls.length, 0);
  });

  test('unconfigured Paddle and Paddle errors degrade to "unavailable"', async () => {
    const off = await (await prices.default.fetch(new Request('https://x/api/billing/prices', { headers: { 'x-vercel-ip-country': 'DE' } }))).json();
    assert.equal(off.available, false);
    assert.equal(off.reason, 'not_configured');
    liveEnv();
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { detail: 'boom' } }), { status: 500 });
    const failed = await (await prices.default.fetch(new Request('https://x/api/billing/prices', { headers: { 'x-vercel-ip-country': 'DE' } }))).json();
    assert.equal(failed.available, false);
  });

  test('the server never calls the sandbox API in a production configuration', async () => {
    liveEnv();
    const calls = [];
    paddleStub(calls);
    await prices.default.fetch(new Request('https://x/api/billing/prices', { headers: { 'x-vercel-ip-country': 'US' } }));
    assert.ok(calls.every((c) => !c.url.includes('sandbox')));
  });
});

describe('browser checkout', () => {
  const client = read('src/lib/paddleClient.ts');

  test('overlay one-page checkout, e-mail only from the session and only when valid', () => {
    assert.match(client, /displayMode: 'overlay'/);
    assert.match(client, /variant: 'one-page'/);
    assert.match(client, /customer: \{ email: clean \}/);
    assert.match(client, /EMAIL\.test\(clean\)/);
    assert.match(read('src/components/checkout/CheckoutButton.tsx'), /email: user\?\.email/);
  });

  test('redirects to /welcome only from the checkout.completed event', () => {
    const completed = client.slice(client.indexOf("event?.name === 'checkout.completed'"));
    assert.match(completed.slice(0, 400), /\/welcome\?payment=success/);
    assert.equal((client.match(/\/welcome\?payment=success/g) || []).length, 1);
    assert.doesNotMatch(client, /dashboard\?payment=success/);
    assert.match(read('src/App.tsx'), /<Route path="\/welcome" element=\{<UpgradeSuccess \/>\} \/>/);
  });

  test('the sandbox is never selected implicitly in the browser', () => {
    assert.doesNotMatch(client, /Environment\.set\(['"]sandbox/);
    assert.match(read('src/lib/paddleClientConfig.ts'), /VITE_PADDLE_ENV must be "sandbox" or "production"/);
  });

  test('prices on the page are Paddle strings: no formatting or arithmetic in the preview component', () => {
    const files = [read('src/components/pricing/PaddleTotal.tsx'), read('src/lib/billing/paddlePrices.ts'), read('server/billing/prices.ts')].join('\n');
    assert.doesNotMatch(files, /Intl\.NumberFormat|toFixed|parseFloat|Math\.round/);
  });
});

describe('log safety', () => {
  test('error text drops URLs, JWTs and key-like strings', async () => {
    const { safeErrorMessage } = await import('../server/_lib/safeLog.ts');
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig-nature';
    const text = safeErrorMessage(new Error(`Failed to parse URL from "https://abc.supabase.co" VITE_X="${jwt}"/rest/v1/a?b=1 pdl_live_ABCDEF123456`));
    assert.doesNotMatch(text, /supabase\.co|eyJ|pdl_live_ABCDEF/);
    assert.ok(text.length <= 240);
    for (const file of ['webhook', 'checkout', 'portal', 'status']) {
      assert.match(read(`server/billing/${file}.ts`), /safeErrorMessage\(err\)/);
    }
    assert.match(read('server/_lib/billingFulfill.ts'), /subscription details not recorded', safeErrorMessage\(err\)/);
    assert.match(read('server/_lib/paddle.ts'), /checkout failed', result\.status, safeErrorMessage\(detail\)/);
    assert.match(read('server/billing/checkout.ts'), /Paddle failed', safeErrorMessage\(paddle\.error\)/);
  });

  test('a provider key echoed in masked form is hidden too', async () => {
    const { safeErrorMessage } = await import('../server/_lib/safeLog.ts');
    const text = safeErrorMessage(new Error('Incorrect API key provided: sk-proj-********wXyZ. You can find your API key.'));
    assert.doesNotMatch(text, /sk-proj|wXyZ/);
  });

  test('checkout never returns the raw Paddle error detail to the browser', () => {
    const source = read('server/billing/checkout.ts');
    assert.doesNotMatch(source, /error:\s*paddle\.error/);
    assert.match(source, /Checkout is temporarily unavailable/);
  });

  test('AI and extension routes log upstream failures only through safeErrorMessage', () => {
    for (const file of [
      'server/generate-cv.ts', 'server/proposal.ts', 'server/generate-followup.ts', 'server/batch/evaluate.ts',
      'server/extension/parse-dom.ts', 'server/extension/me.ts', 'server/extension/refresh.ts',
      'server/_lib/complete.ts', 'server/_lib/optimizeProposal.ts', 'server/_lib/smartMatch.ts', 'server/_lib/aiGate.ts',
    ]) {
      const source = read(file);
      assert.match(source, /safeErrorMessage/, `${file} imports safeErrorMessage`);
      assert.doesNotMatch(source, /console\.(error|warn)\([^\n]*,\s*(errorData|details\.responseData|err\?\.response\?\.data[^,)\n]*)\);/, `${file} logs a raw upstream body`);
    }
  });
});

describe('three-tier pricing page with Paddle.PricePreview()', () => {
  test('the page prefers Paddle.PricePreview() and only falls back to Paddle totals from the server', () => {
    const client = read('src/lib/paddleClient.ts');
    assert.match(client, /paddle\.PricePreview\(/);
    assert.match(client, /formattedTotals\?\.total/);
    assert.doesNotMatch(client.slice(client.indexOf('export async function previewPaddlePrice')), /Intl\.NumberFormat|toFixed|parseFloat|Math\.round/);
    const lib = read('src/lib/billing/paddlePrices.ts');
    assert.match(lib, /previewPaddlePrice\(/);
    assert.match(lib, /priceIds/);
    assert.doesNotMatch(lib, /Intl\.NumberFormat|toFixed|parseFloat|Math\.round/);
  });

  test('Standard / Pro / Elite display names match the Paddle product names; Agency and Single Pass remain', () => {
    const card = read('src/components/pricing/PricingCard.tsx');
    const config = read('src/config/pricing.ts');
    assert.match(config, /standard: "Standard"/);
    assert.match(config, /pro: "Pro"/);
    assert.match(config, /elite: "Elite"/);
    assert.match(card, /pricingDisplayName\(tier\)/);
    // The buttons, the "Includes all features from…" lines and the prerendered page use the same names.
    assert.match(card, /Subscribe Pro"/);
    assert.match(card, /Subscribe Elite"/);
    assert.doesNotMatch(card, /Subscribe (Professional|Advanced|Starter)/);
    assert.match(config, /from the Standard plan/);
    assert.match(config, /from the Pro plan/);
    assert.match(config, /from the Elite plan/);
    assert.doesNotMatch(config, /Starter|Professional|Advanced/);
    assert.match(read('src/prerender/StaticPages.tsx'), /pricingDisplayName\(tier\)/);
    const table = read('src/components/pricing/PricingTable.tsx');
    assert.match(table, /md:grid-cols-3/);
    assert.match(table, /t\.id !== "enterprise"/);
    assert.match(table, /agencyTier/);
    assert.match(table, /SinglePassBanner/);
    assert.match(table, /Monthly[\s\S]*Annual/);
    const plans = read('src/config/pricing.ts');
    assert.match(plans, /id: "standard",\s*\r?\n\s*name: "Standard"/);
  });

  test('checkout still opens only the server-created transaction (no browser transaction)', () => {
    const client = read('src/lib/paddleClient.ts');
    assert.doesNotMatch(client, /Transaction\.create|transactions\.create/i);
    assert.match(client, /Checkout\.open\(checkoutOptions\(transactionId/);
    assert.match(read('.env.example'), /VITE_PADDLE_ENV/);
    assert.doesNotMatch(read('.env.example'), /(pdl_(live|sdbx)_|live_|test_)[A-Za-z0-9]{8,}/);
  });
});
