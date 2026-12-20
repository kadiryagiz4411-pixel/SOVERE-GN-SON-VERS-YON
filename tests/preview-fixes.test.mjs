/**
 * Regression tests for the five Preview-audit failures (phase 1).
 *   1. Landing Pro/Elite annual CTAs must check out annually.
 *   2. Checkout rejects unknown plans / invalid cycles with 400 and creates no transaction.
 *   3. Checkout enforces explicit Terms + Refund acceptance server-side.
 *   4. /api/billing/portal is registered in api/index.ts.
 *   5. /api/generate-followup no longer crashes in sanitizeAiText.
 * All Paddle and Supabase HTTP is mocked. No network, no database writes.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const SUPABASE = 'https://sandbox.supabase.test';

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = 'whsec_test_preview_fixes';
const PRICES = {
  PADDLE_PRICE_SINGLE_PASS: 'pri_singlepass01',
  PADDLE_PRICE_STANDARD_MONTHLY: 'pri_standardm01',
  PADDLE_PRICE_STANDARD_ANNUAL: 'pri_standarda01',
  PADDLE_PRICE_PRO_MONTHLY: 'pri_prom01',
  PADDLE_PRICE_PRO_ANNUAL: 'pri_proa01',
  PADDLE_PRICE_ELITE_MONTHLY: 'pri_elitem01',
  PADDLE_PRICE_ELITE_ANNUAL: 'pri_elitea01',
  PADDLE_PRICE_ENTERPRISE_MONTHLY: 'pri_entm01',
  PADDLE_PRICE_ENTERPRISE_ANNUAL: 'pri_enta01',
};
Object.assign(process.env, PRICES);
// No AI key may exist in this process, so no test can reach a model provider.
for (const key of Object.keys(process.env)) {
  if (/OPENAI|OPEN_AI/i.test(key)) delete process.env[key];
}

const checkout = (await import('../server/billing/checkout.ts')).default;
const { CHECKOUT_CONSENT_VERSION, validateCheckoutRequest } = await import('../server/_lib/checkoutRequest.ts');
const { sanitizeAiText } = await import('../server/_lib/sanitize.ts');
const verifiedUser = await import('./verified-user.mjs');
const followup = (await import('../server/generate-followup.ts')).default;
const apiIndex = (await import('../api/index.ts')).default;

const GOOD_CONSENT = { termsAccepted: true, refundPolicyAccepted: true, version: CHECKOUT_CONSENT_VERSION };

let paddleCalls = [];
let otherCalls = [];

async function mockFetch(input, init = {}) {
  const url = new URL(String(input && input.url ? input.url : input));
  const method = String(init.method || 'GET').toUpperCase();
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname === '/transactions' && method === 'POST') {
    const payload = JSON.parse(String(init.body || '{}'));
    paddleCalls.push(payload);
    return new Response(JSON.stringify({
      data: { id: `txn_test_${paddleCalls.length}`, checkout: { url: `https://checkout.test/?_ptxn=txn_test_${paddleCalls.length}` } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  otherCalls.push(`${method} ${url.href}`);
  return new Response(JSON.stringify({ error: 'unmocked' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  paddleCalls = [];
  otherCalls = [];
  globalThis.fetch = mockFetch;
});

async function postCheckout(body, extraHeaders = {}) {
  const res = await checkout.POST(new Request('https://preview.example.test/api/billing/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', host: 'preview.example.test', ...extraHeaders },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() };
}

/* ------------------------------------------------------------------ */
/* FIX 1: landing annual CTAs                                          */
/* ------------------------------------------------------------------ */
describe('fix 1: landing annual pricing CTAs', () => {
  const section = read('src/components/landing/PlanShowcaseSection.tsx');

  test('Pro and Elite cards use the annual checkout URL', () => {
    assert.match(section, /link: getCheckoutUrl\('pro', true\)/);
    assert.match(section, /link: getCheckoutUrl\('elite', true\)/);
    assert.equal(/getCheckoutUrl\('(pro|elite)'\)/.test(section), false);
  });

  test('the cards pass explicit plan and yearly cycle to CheckoutButton', () => {
    assert.match(section, /planId: 'pro' as const/);
    assert.match(section, /planId: 'elite' as const/);
    assert.match(section, /const SHOWCASE_BILLING_CYCLE = 'yearly'/);
    assert.equal((section.match(/billingCycle: SHOWCASE_BILLING_CYCLE/g) || []).length, 2);
    assert.match(section, /planId=\{plan\.planId\}/);
    assert.match(section, /billingCycle=\{plan\.billingCycle\}/);
  });

  test('the displayed price is the annual price', () => {
    assert.match(section, /price: `\$\$\{PLAN_PRICES\.pro\.annual\}\/yr`/);
    assert.match(section, /price: `\$\$\{PLAN_PRICES\.elite\.annual\}\/yr`/);
  });

  test('the annual URL the cards use resolves to the yearly cycle on the server', async () => {
    const plans = read('src/lib/plans.ts');
    assert.match(plans, /createCheckout\(plan, isAnnual \? 'yearly' : 'monthly'\)/);
    // server price mapping for the exact (plan, cycle) pair the card submits
    const pro = await postCheckout({ planId: 'pro', billingCycle: 'yearly', consent: GOOD_CONSENT });
    const elite = await postCheckout({ planId: 'elite', billingCycle: 'yearly', consent: GOOD_CONSENT });
    assert.equal(pro.body.priceId, PRICES.PADDLE_PRICE_PRO_ANNUAL);
    assert.equal(elite.body.priceId, PRICES.PADDLE_PRICE_ELITE_ANNUAL);
    assert.equal(pro.body.amountCents, 15291);
    assert.equal(elite.body.amountCents, 39591);
  });
});

/* ------------------------------------------------------------------ */
/* FIX 2: checkout validation                                          */
/* ------------------------------------------------------------------ */
describe('fix 2: checkout validates plan and billing cycle before Paddle', () => {
  const invalid = [
    ['unknown plan', { planId: 'nonexistent', billingCycle: 'monthly' }],
    ['missing plan', { billingCycle: 'monthly' }],
    ['empty plan', { planId: '   ', billingCycle: 'monthly' }],
    ['numeric plan', { planId: 42, billingCycle: 'monthly' }],
    ['object plan', { planId: { id: 'pro' }, billingCycle: 'monthly' }],
    ['prototype key plan', { planId: '__proto__', billingCycle: 'monthly' }],
    ['constructor plan', { planId: 'constructor', billingCycle: 'monthly' }],
    ['unknown cycle', { planId: 'pro', billingCycle: 'bogus' }],
    ['missing cycle for a subscription', { planId: 'pro' }],
    ['numeric cycle', { planId: 'pro', billingCycle: 12 }],
    ['once cycle for a subscription', { planId: 'pro', billingCycle: 'once' }],
    ['yearly single pass', { planId: 'single_pass', billingCycle: 'yearly' }],
    ['monthly single pass', { planId: 'single_pass', billingCycle: 'monthly' }],
  ];

  for (const [label, body] of invalid) {
    test(`rejects ${label} with 400 and creates no transaction`, async () => {
      const result = await postCheckout({ ...body, consent: GOOD_CONSENT });
      assert.equal(result.status, 400);
      assert.ok(result.body.error);
      assert.equal(paddleCalls.length, 0);
      assert.equal(otherCalls.length, 0, `unexpected outbound calls: ${otherCalls.join(', ')}`);
    });
  }

  test('rejects an invalid JSON body and non-object bodies with 400', async () => {
    assert.equal((await postCheckout('{not json')).status, 400);
    assert.equal((await postCheckout('[]')).status, 400);
    assert.equal((await postCheckout('null')).status, 400);
    assert.equal(paddleCalls.length, 0);
  });

  test('never falls back to Single Pass or monthly', async () => {
    const bad = await postCheckout({ planId: 'nonexistent', billingCycle: 'monthly', consent: GOOD_CONSENT });
    const noCycle = await postCheckout({ planId: 'pro', consent: GOOD_CONSENT });
    assert.equal(bad.status, 400);
    assert.equal(noCycle.status, 400);
    assert.equal(paddleCalls.length, 0);
  });

  const valid = [
    ['standard', 'monthly', 'PADDLE_PRICE_STANDARD_MONTHLY', 'standard', 'monthly'],
    ['standard', 'yearly', 'PADDLE_PRICE_STANDARD_ANNUAL', 'standard', 'yearly'],
    ['pro', 'annual', 'PADDLE_PRICE_PRO_ANNUAL', 'pro', 'yearly'],
    ['elite', 'monthly', 'PADDLE_PRICE_ELITE_MONTHLY', 'elite', 'monthly'],
    ['enterprise', 'yearly', 'PADDLE_PRICE_ENTERPRISE_ANNUAL', 'enterprise', 'yearly'],
    ['agency', 'monthly', 'PADDLE_PRICE_ENTERPRISE_MONTHLY', 'enterprise', 'monthly'],
    ['single_pass', 'once', 'PADDLE_PRICE_SINGLE_PASS', 'single_pass', 'once'],
    ['single_pass', undefined, 'PADDLE_PRICE_SINGLE_PASS', 'single_pass', 'once'],
  ];
  for (const [plan, cycle, envKey, canonicalPlan, canonicalCycle] of valid) {
    test(`accepts ${plan}/${cycle ?? '(omitted)'} and creates exactly one transaction with canonical values`, async () => {
      const result = await postCheckout({ planId: plan, billingCycle: cycle, consent: GOOD_CONSENT });
      assert.equal(result.status, 200);
      assert.equal(paddleCalls.length, 1);
      assert.equal(paddleCalls[0].items[0].price_id, PRICES[envKey]);
      assert.equal(paddleCalls[0].custom_data.plan_id, canonicalPlan);
      assert.equal(paddleCalls[0].custom_data.billing_cycle, canonicalCycle);
    });
  }

  test('Standard annual still maps to 8291 cents', async () => {
    const result = await postCheckout({ planId: 'standard', billingCycle: 'yearly', consent: GOOD_CONSENT });
    assert.equal(result.body.amountCents, 8291);
  });
});

/* ------------------------------------------------------------------ */
/* FIX 3: server-side consent                                          */
/* ------------------------------------------------------------------ */
describe('fix 3: checkout requires explicit Terms and Refund acceptance on the server', () => {
  const base = { planId: 'pro', billingCycle: 'monthly' };
  const missing = [
    ['no consent object', undefined],
    ['null consent', null],
    ['array consent', []],
    ['string consent', 'accepted'],
    ['empty consent', {}],
    ['terms false', { ...GOOD_CONSENT, termsAccepted: false }],
    ['refund false', { ...GOOD_CONSENT, refundPolicyAccepted: false }],
    ['terms missing', { refundPolicyAccepted: true, version: CHECKOUT_CONSENT_VERSION }],
    ['refund missing', { termsAccepted: true, version: CHECKOUT_CONSENT_VERSION }],
    ['terms as string "true"', { ...GOOD_CONSENT, termsAccepted: 'true' }],
    ['refund as number 1', { ...GOOD_CONSENT, refundPolicyAccepted: 1 }],
    ['version missing', { termsAccepted: true, refundPolicyAccepted: true }],
    ['version outdated', { ...GOOD_CONSENT, version: 'checkout-consent-1999-01-01' }],
  ];
  for (const [label, consent] of missing) {
    test(`rejects ${label} with 400 and creates no transaction`, async () => {
      const result = await postCheckout({ ...base, ...(consent === undefined ? {} : { consent }) });
      assert.equal(result.status, 400);
      assert.equal(result.body.field, 'consent');
      assert.equal(paddleCalls.length, 0);
      assert.equal(otherCalls.length, 0);
    });
  }

  test('records the acceptance on the Paddle transaction, labelled as client attested', async () => {
    const before = Date.now();
    const result = await postCheckout({
      ...base,
      consent: { ...GOOD_CONSENT, acceptedAt: '1999-01-01T00:00:00.000Z' },
    });
    assert.equal(result.status, 200);
    const data = paddleCalls[0].custom_data;
    assert.equal(data.consent_terms, 'accepted');
    assert.equal(data.consent_refund, 'accepted');
    assert.equal(data.consent_version, CHECKOUT_CONSENT_VERSION);
    assert.equal(data.consent_source, 'checkout_dialog_client_attested');
    // timestamp is generated by the server, never taken from the client
    assert.notEqual(data.consent_recorded_at, '1999-01-01T00:00:00.000Z');
    assert.ok(Date.parse(data.consent_recorded_at) >= before - 1000);
  });

  test('client-supplied consent_* custom data cannot forge the record', async () => {
    const result = await postCheckout({
      ...base,
      consent: GOOD_CONSENT,
      consent_source: 'server_verified',
      custom_data: { consent_source: 'server_verified' },
    });
    assert.equal(result.status, 200);
    assert.equal(paddleCalls[0].custom_data.consent_source, 'checkout_dialog_client_attested');
  });

  test('the validator itself returns the stored fields and never claims human verification', () => {
    const ok = validateCheckoutRequest({ ...base, consent: GOOD_CONSENT }, new Date('2026-12-20T00:00:00Z'));
    assert.equal(ok.ok, true);
    assert.equal(ok.value.consentCustomData.consent_recorded_at, '2026-12-20T00:00:00.000Z');
    assert.equal(/verified|human/i.test(JSON.stringify(ok.value.consentCustomData)), false);
  });

  test('the UI consent dialog is preserved and the client sends the acceptance only after confirm', () => {
    const dialog = read('src/components/checkout/CheckoutConsentDialog.tsx');
    assert.match(dialog, /disabled=\{!accepted \|\| busy\}/);
    assert.match(dialog, /const accepted = acceptTerms && acceptRefund/);
    const button = read('src/components/checkout/CheckoutButton.tsx');
    const start = button.indexOf('const startAcceptedCheckout');
    const consentAt = button.indexOf('termsAccepted: true');
    assert.ok(start > -1 && consentAt > start, 'consent payload must be built inside startAcceptedCheckout');
    assert.match(button, /refundPolicyAccepted: true/);
    assert.match(button, /version: CHECKOUT_CONSENT_VERSION/);
    assert.equal(button.slice(0, start).includes('termsAccepted'), false);
    assert.match(button, /onConfirm=\{startAcceptedCheckout\}/);
  });

  test('the client request carries the consent field', () => {
    const startCheckout = read('src/lib/billing/startCheckout.ts');
    assert.match(startCheckout, /consent: opts\.consent/);
  });

  test('client and server use the same consent version', () => {
    const legal = read('src/config/legal.ts');
    const match = legal.match(/CHECKOUT_CONSENT_VERSION = '([^']+)'/);
    assert.ok(match);
    assert.equal(match[1], CHECKOUT_CONSENT_VERSION);
  });
});

/* ------------------------------------------------------------------ */
/* FIX 4: customer portal route                                        */
/* ------------------------------------------------------------------ */
describe('fix 4: /api/billing/portal is registered', () => {
  const source = read('api/index.ts');

  test('imports and registers the portal handler exactly once', () => {
    assert.equal((source.match(/from '\.\.\/server\/billing\/portal\.js'/g) || []).length, 1);
    assert.equal((source.match(/'\/api\/billing\/portal':/g) || []).length, 1);
  });

  test('every non-library server handler is routed in api/index.ts', () => {
    const missing = [];
    const walk = (dir) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) {
          if (name !== '_lib') walk(rel);
        } else if (name.endsWith('.ts')) {
          const importPath = `../${rel.replace(/\.ts$/, '.js')}`;
          if (!source.includes(`'${importPath}'`)) missing.push(rel);
        }
      }
    };
    walk('server');
    assert.deepEqual(missing, []);
  });

  test('POST /api/billing/portal reaches the handler (401 without a session, not 404)', async () => {
    const res = await apiIndex.POST(new Request('https://preview.example.test/api/billing/portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }));
    assert.equal(res.status, 401);
    assert.match((await res.json()).error, /Sign in/);
  });

  test('the Vercel rewrite form (/api?__route=billing/portal) reaches the handler too', async () => {
    const res = await apiIndex.POST(new Request('https://preview.example.test/api?__route=billing/portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }));
    assert.equal(res.status, 401);
  });

  test('a wrong method gets 405 from the handler, not a 404 route miss', async () => {
    const res = await apiIndex.GET(new Request('https://preview.example.test/api/billing/portal'));
    assert.equal(res.status, 405);
  });

  test('unknown API paths are still 404 and sibling billing routes are unaffected', async () => {
    const unknown = await apiIndex.POST(new Request('https://preview.example.test/api/billing/nope', { method: 'POST', body: '{}' }));
    assert.equal(unknown.status, 404);
    const status = await apiIndex.GET(new Request('https://preview.example.test/api/billing/status'));
    assert.notEqual(status.status, 404);
  });

  test('the client still posts to the same path', () => {
    assert.match(read('src/hooks/useSubscription.ts'), /fetch\('\/api\/billing\/portal'/);
  });
});

/* ------------------------------------------------------------------ */
/* FIX 5: generate-followup 500                                        */
/* ------------------------------------------------------------------ */
let followupCounter = 0;
/** The route now requires a verified account. Auth is mocked; no AI key exists in this process. */
function followupRequest(body) {
  const { FIXTURE_TOKEN, withVerifiedUser } = verifiedUser;
  globalThis.fetch = withVerifiedUser(mockFetch);
  followupCounter += 1;
  return followup.POST(new Request('https://preview.example.test/api/generate-followup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${FIXTURE_TOKEN}`,
      'x-forwarded-for': `198.51.100.${(followupCounter % 200) + 1}`,
    },
    body,
  }));
}

describe('fix 5: generate-followup no longer crashes in sanitizeAiText', () => {
  test('sanitizeAiText runs on non-empty text instead of throwing', () => {
    assert.doesNotThrow(() => sanitizeAiText('Hello there, I would love to help.'));
    assert.equal(sanitizeAiText('Hello there.'), 'Hello there.');
  });

  test('the two patterns that were swallowed by the missing comma now apply', () => {
    assert.equal(sanitizeAiText('We ship seamlessly.'), 'We ship smoothly.');
    assert.equal(sanitizeAiText('We are navigating the market together.').includes('working through market'), true);
  });

  test('the pattern table has no missing-comma entries', () => {
    const src = read('server/_lib/sanitize.ts');
    const table = src.slice(src.indexOf('FORBIDDEN_AI_PATTERNS'), src.indexOf('function tidyWhitespace'));
    const lines = table.split('\n').slice(1).filter((line) => line.trim().startsWith('['));
    for (const line of lines) {
      assert.match(line.trim(), /\],$/, `pattern entry must end with a comma: ${line.trim()}`);
    }
  });

  test('POST /api/generate-followup with an empty body returns 200 JSON, not a 500', async () => {
    const res = await followupRequest('{}');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(typeof body.followUp3, 'string');
    assert.equal(typeof body.followUp7, 'string');
    assert.ok(body.followUp3.length > 10);
  });

  test('interview mode works as well', async () => {
    const res = await followupRequest(JSON.stringify({ type: 'interview', jobDescription: 'React developer role' }));
    assert.equal(res.status, 200);
    assert.ok(Array.isArray((await res.json()).questions));
  });

  test('without an AI key the response says it is a template fallback (not an AI result)', async () => {
    const res = await followupRequest('{}');
    assert.equal((await res.json()).fallback, true);
  });
});