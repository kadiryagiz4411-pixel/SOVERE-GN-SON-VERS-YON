/**
 * Paddle Live readiness tests:
 * - Pricing preview with untouched formattedTotals (total, subtotal, estimated tax)
 * - Strict country-header sanitization (never sends UNKNOWN, OTHER, XX, T1)
 * - Strict Paddle client token prefix enforcement (live_ for production, test_ for sandbox)
 * - Full subscription lifecycle through the verified webhook handler:
 *   creation -> plan upgrade (do_not_bill) -> scheduled cancel (next_billing_period) -> immediate cancel
 * - Webhook-only fulfillment check (browser redirect /welcome never grants access on its own)
 *
 * All external Paddle and Supabase HTTP calls are mocked locally. Zero Live writes.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const pricesHandler = await import('../server/billing/prices.ts');
const clientConfig = await import('../src/lib/paddleClientConfig.ts');
const serverPolicy = await import('../server/_lib/subscriptionPolicy.ts');
const { emulateApply, emulateSetState } = await import('./helpers/paddleDbMock.mjs');

describe('Phase 3: localized pricing preview & estimated tax preservation', () => {
  const ENV_KEYS = [
    'PADDLE_ENV', 'VITE_PADDLE_ENV', 'PADDLE_ENVIRONMENT', 'VERCEL_ENV', 'PADDLE_API_KEY',
    'PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_STARTER_ANNUAL',
    'PADDLE_PRICE_PRO_MONTHLY', 'PADDLE_PRICE_PRO_ANNUAL',
    'PADDLE_PRICE_ELITE_MONTHLY', 'PADDLE_PRICE_ELITE_ANNUAL',
    'PADDLE_PRICE_AGENCY_MONTHLY', 'PADDLE_PRICE_AGENCY_ANNUAL',
    'PADDLE_PRICE_SINGLE_PASS',
  ];
  let savedEnv;
  let savedFetch;

  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    savedFetch = globalThis.fetch;
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.PADDLE_ENV = 'production';
    process.env.VITE_PADDLE_ENV = 'production';
    process.env.VERCEL_ENV = 'production';
    process.env.PADDLE_API_KEY = 'pdl_live_apikey_test_preview';
    process.env.PADDLE_PRICE_STARTER_MONTHLY = 'pri_01ma3dk1zqh636j7t6s6jvndeb';
    process.env.PADDLE_PRICE_STARTER_ANNUAL = 'pri_01ma3dmqmxggcf4c49g2e8ddwk';
    process.env.PADDLE_PRICE_PRO_MONTHLY = 'pri_01ma3dw1j8sjxq1kqtqm71cz7x';
    process.env.PADDLE_PRICE_PRO_ANNUAL = 'pri_01ma3dxe27myg6gm373c2vwj9m';
    process.env.PADDLE_PRICE_ELITE_MONTHLY = 'pri_01ma3e15awk6wg29xt5332571j';
    process.env.PADDLE_PRICE_ELITE_ANNUAL = 'pri_01ma3e7thv3cxmakxt3tjb6pgy';
    process.env.PADDLE_PRICE_AGENCY_MONTHLY = 'pri_01ma3eh89jdj4ezfb88szjzk3h';
    process.env.PADDLE_PRICE_AGENCY_ANNUAL = 'pri_01ma3ejzcfrvvmxvabjbk698g5';
    process.env.PADDLE_PRICE_SINGLE_PASS = 'pri_01ma3esmdkf7kr2jy1qyw9a6ha';
  });

  afterEach(() => {
    globalThis.fetch = savedFetch;
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test('validCountryCode rejects UNKNOWN, OTHER, XX, T1 and blank markers', () => {
    for (const bad of [null, undefined, '', 'UNKNOWN', 'OTHER', 'XX', 'T1', 'USA', '12']) {
      assert.equal(pricesHandler.validCountryCode(bad), null, String(bad));
    }
    assert.equal(pricesHandler.validCountryCode('de'), 'DE');
    assert.equal(pricesHandler.validCountryCode('US'), 'US');
  });

  test('returns Paddle formatted_totals (total, subtotal, estimated tax) untouched for DE', async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({
        data: {
          currency_code: 'EUR',
          details: {
            line_items: [{
              formatted_totals: { subtotal: '€13.34', tax: '€2.53', total: '€15.87' },
            }],
          },
        },
      }), { status: 200 });
    };

    const res = await pricesHandler.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices', {
      headers: { 'x-vercel-ip-country': 'DE' },
    }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.available, true);
    assert.equal(body.countryCode, 'DE');
    assert.deepEqual(body.prices.pro.monthly, {
      total: '€15.87',
      subtotal: '€13.34',
      tax: '€2.53',
      currency: 'EUR',
    });
    assert.equal(calls.length, 9);
    assert.ok(calls.every((c) => c.url === 'https://api.paddle.com/pricing-preview'));
    assert.ok(calls.every((c) => c.body.address?.country_code === 'DE'));
  });

  test('never sends UNKNOWN or OTHER to Paddle and returns priceIds when location is absent so Paddle.js auto-detects', async () => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response('{}', { status: 200 });
    };

    for (const badHeader of ['UNKNOWN', 'OTHER', 'XX', 'T1']) {
      const res = await pricesHandler.default.fetch(new Request('https://sovereignapp.pro/api/billing/prices', {
        headers: { 'x-vercel-ip-country': badHeader },
      }));
      const body = await res.json();
      assert.equal(body.available, false);
      assert.equal(body.reason, 'location_unknown');
      assert.equal(body.countryCode, null);
      assert.equal(body.priceIds.standard.monthly, 'pri_01ma3dk1zqh636j7t6s6jvndeb');
      assert.equal(body.priceIds.enterprise.yearly, 'pri_01ma3ejzcfrvvmxvabjbk698g5');
      assert.equal(body.priceIds.single_pass.once, 'pri_01ma3esmdkf7kr2jy1qyw9a6ha');
    }
    assert.equal(calls.length, 0);
  });

  test('pricing config exports typed Tier interface and preserves all 5 catalog tiers', () => {
    const pricingSrc = read('src/config/pricing.ts');
    assert.match(pricingSrc, /export type Tier = PricingTier;/);
    for (const id of ['single_pass', 'standard', 'pro', 'elite', 'enterprise']) {
      assert.match(pricingSrc, new RegExp(`id:\\s*["']${id}["']`));
    }
    const totalSrc = read('src/components/pricing/PaddleTotal.tsx');
    assert.match(totalSrc, /preview\.tax/);
    assert.match(totalSrc, /data-testid="paddle-tax"/);
  });
});

describe('Phase 5: strict environment & client token prefix validation', () => {
  test('production strictly requires live_ client token; sandbox strictly requires test_ client token', () => {
    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'live_valid123').ok, true);
    assert.equal(clientConfig.resolvePaddleClientConfig('sandbox', 'test_valid123').ok, true);

    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'test_wrong').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'unprefixed_token').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'live_has space').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('sandbox', 'live_wrong').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('sandbox', 'unprefixed_token').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('', 'live_valid123').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig(undefined, 'live_valid123').ok, false);
  });

  test('.env.example documents explicit Paddle and handoff env vars without real secrets', () => {
    const envExample = read('.env.example');
    for (const key of [
      'PADDLE_ENV=',
      'VITE_PADDLE_ENV=',
      'VITE_PADDLE_CLIENT_TOKEN=',
      'PADDLE_API_KEY=',
      'PADDLE_WEBHOOK_SECRET=',
      'CHECKOUT_HANDOFF_ORIGIN=',
      'VITE_CHECKOUT_HANDOFF_ORIGIN=',
      'CHECKOUT_HANDOFF_SECRET=',
    ]) {
      assert.match(envExample, new RegExp(`^${key}$`, 'm'));
    }
    assert.doesNotMatch(envExample, /pdl_live_[a-zA-Z0-9]{10,}|live_[a-f0-9]{16,}/);
  });
});

describe('Phase 8 & 9: full subscription lifecycle via verified webhook (creation -> upgrade do_not_bill -> scheduled cancel -> immediate cancel)', () => {
  const SUPABASE = 'https://sandbox.supabase.test';
  const SECRET = 'pdl_ntfset_lifecycle_secret';
  const USER = { id: '33333333-3333-4333-8333-333333333333', email: 'lifecycle@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
  const STD_MONTHLY = 'pri_01ma3dk1zqh636j7t6s6jvndeb';
  const PRO_MONTHLY = 'pri_01ma3dw1j8sjxq1kqtqm71cz7x';
  const ENV_KEYS = [
    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'PADDLE_ENV', 'VITE_PADDLE_ENV', 'VERCEL_ENV',
    'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET', 'PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_PRO_MONTHLY',
  ];

  let savedEnv;
  let savedFetch;
  let store;
  let webhook;

  beforeEach(async () => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    savedFetch = globalThis.fetch;
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.SUPABASE_URL = SUPABASE;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-lifecycle';
    process.env.PADDLE_ENV = 'sandbox';
    process.env.PADDLE_API_KEY = 'pdl_sdbx_apikey_lifecycle';
    process.env.PADDLE_WEBHOOK_SECRET = SECRET;
    process.env.PADDLE_PRICE_STARTER_MONTHLY = STD_MONTHLY;
    process.env.PADDLE_PRICE_PRO_MONTHLY = PRO_MONTHLY;

    webhook = (await import('../server/billing/webhook.ts')).default;
    store = {
      users: [USER],
      profiles: [{
        id: USER.id, user_id: USER.id, plan_type: 'FREE', subscription_plan: 'basic', subscription_tier: 'free',
        subscription_status: 'active', remaining_credits: 50, credits_remaining: 50, credits_balance: 50,
        monthly_credit_limit: 50, single_pass_credits: 0, paddle_customer_id: null, paddle_subscription_id: null,
        appsumo_tier: 0, appsumo_plan: 'none', appsumo_codes_count: 0, b2b_access: false, b2b_subscription_status: 'none',
      }],
      billingEvents: [],
      fulfillmentKeys: [],
      subscriptions: {},
    };

    const allocate = ({ already, paused }, body) => {
      const limit = body?.plan_input === 'pro' ? 2500 : 500;
      return paused || already
        ? { reason: 'duplicate', monthlyCreditLimit: limit, remainingCredits: 0 }
        : { reason: 'monthly_renewal', monthlyCreditLimit: limit, remainingCredits: limit };
    };

    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input), SUPABASE);
      const method = String(init.method || 'GET').toUpperCase();
      const jsonResp = (data, status = 200) => new Response(data === undefined ? '' : JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

      if (url.origin === SUPABASE && url.pathname === `/auth/v1/admin/users/${USER.id}`) return jsonResp(USER);
      if (url.origin === SUPABASE && url.pathname === '/rest/v1/profiles' && method === 'GET') return jsonResp(store.profiles.map((p) => ({ ...p })));
      if (url.origin === SUPABASE && url.pathname === '/rest/v1/billing_events') {
        if (method === 'GET') {
          const eid = (url.searchParams.get('event_id') || '').replace(/^eq\./, '');
          return jsonResp(store.billingEvents.filter((e) => e.event_id === eid));
        }
        const body = JSON.parse(String(init.body || '{}'));
        store.billingEvents.push(body);
        return jsonResp(undefined, 201);
      }
      if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/record_paddle_subscription_details') {
        const body = JSON.parse(String(init.body || '{}'));
        const row = store.profiles[0];
        row.paddle_price_id = body.price_id_input || null;
        row.paddle_product_id = body.product_id_input || null;
        row.paddle_scheduled_change_action = body.scheduled_action_input || null;
        row.paddle_scheduled_change_at = body.scheduled_at_input || null;
        return jsonResp({ result: 'recorded' });
      }
      if (url.origin === SUPABASE && url.pathname.startsWith('/rest/v1/rpc/')) {
        const rpc = url.pathname.slice('/rest/v1/rpc/'.length);
        const body = JSON.parse(String(init.body || '{}'));
        const out = rpc === 'apply_subscription_entitlements'
          ? emulateApply(store, body, (args) => allocate(args, body))
          : rpc === 'set_subscription_state'
            ? emulateSetState(store, body)
            : null;
        if (out) return jsonResp(out.json, out.status);
      }
      if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/subscriptions/')) {
        const id = decodeURIComponent(url.pathname.slice('/subscriptions/'.length));
        const s = store.subscriptions[id];
        return s ? jsonResp({ data: s }) : jsonResp({ error: 'not found' }, 404);
      }
      throw new Error(`Unexpected fetch: ${method} ${url.href}`);
    };
  });

  afterEach(() => {
    globalThis.fetch = savedFetch;
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  async function deliver(eventId, eventType, data) {
    const raw = JSON.stringify({ event_id: eventId, event_type: eventType, data });
    const ts = Math.floor(Date.now() / 1000);
    const sig = `ts=${ts};h1=${createHmac('sha256', SECRET).update(`${ts}:${raw}`).digest('hex')}`;
    const res = await webhook.POST(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'paddle-signature': sig },
      body: raw,
    }));
    return { status: res.status, body: await res.json() };
  }

  test('executes creation -> upgrade (do_not_bill) -> scheduled cancel -> immediate cancel cleanly', async () => {
    const p = () => store.profiles[0];

    // 1. Creation (Standard Monthly)
    store.subscriptions.sub_life = {
      id: 'sub_life', status: 'active', customer_id: 'ctm_life',
      updated_at: '2026-12-26T18:00:00.000000Z',
      custom_data: { user_id: USER.id, email: USER.email, plan_id: 'standard' },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-26T18:00:00Z' },
      scheduled_change: null,
      items: [{ price: { id: STD_MONTHLY, product_id: 'pro_01ma3dhk9dm6xxjd8f2gnjjhjv' } }],
    };
    const r1 = await deliver('evt_life_1', 'subscription.created', { id: 'sub_life' });
    assert.equal(r1.status, 200);
    assert.equal(p().plan_type, 'standard');
    assert.equal(p().subscription_status, 'active');
    assert.equal(p().paddle_price_id, STD_MONTHLY);
    assert.equal(serverPolicy.grantsPaidAccess(p().subscription_status), true);

    // 2. Plan upgrade to Pro Monthly (e.g. Paddle subscription update with proration_billing_mode: 'do_not_bill')
    store.subscriptions.sub_life = {
      ...store.subscriptions.sub_life,
      updated_at: '2026-12-26T18:05:00.000000Z',
      items: [{ price: { id: PRO_MONTHLY, product_id: 'pro_01ma3dtehwpn819cvkr2s6mc4y' } }],
    };
    const r2 = await deliver('evt_life_2', 'subscription.updated', { id: 'sub_life' });
    assert.equal(r2.status, 200);
    assert.equal(p().plan_type, 'pro');
    assert.equal(p().paddle_price_id, PRO_MONTHLY);
    assert.equal(p().subscription_status, 'active');
    assert.equal(serverPolicy.grantsPaidAccess(p().subscription_status), true);

    // 3. Scheduled cancellation at next_billing_period (access continues until effective_at)
    store.subscriptions.sub_life = {
      ...store.subscriptions.sub_life,
      updated_at: '2026-12-26T18:10:00.000000Z',
      scheduled_change: { action: 'cancel', effective_at: '2027-01-26T18:00:00Z' },
    };
    const r3 = await deliver('evt_life_3', 'subscription.updated', { id: 'sub_life' });
    assert.equal(r3.status, 200);
    assert.equal(r3.body.scheduledChange, 'cancel');
    assert.equal(p().subscription_status, 'active');
    assert.equal(p().paddle_scheduled_change_action, 'cancel');
    assert.equal(p().paddle_scheduled_change_at, '2027-01-26T18:00:00Z');
    assert.equal(serverPolicy.grantsPaidAccess(p().subscription_status), true);

    // 4. Immediate cancellation (paid access revoked, scheduled_change cleared)
    store.subscriptions.sub_life = {
      ...store.subscriptions.sub_life,
      status: 'canceled',
      updated_at: '2026-12-26T18:15:00.000000Z',
      scheduled_change: null,
    };
    const r4 = await deliver('evt_life_4', 'subscription.canceled', { id: 'sub_life' });
    assert.equal(r4.status, 200);
    assert.equal(p().subscription_status, 'canceled');
    assert.equal(p().paddle_scheduled_change_action, null);
    assert.equal(serverPolicy.grantsPaidAccess(p().subscription_status), false);
  });

  test('/welcome (UpgradeSuccess) never writes paid access directly on browser redirect', () => {
    const src = read('src/pages/UpgradeSuccess.tsx');
    assert.doesNotMatch(src, /\.from\(['"]profiles['"]\)\.update\(/);
    assert.doesNotMatch(src, /apply_subscription_entitlements|grant_single_pass/);
  });

  test('/pay supports Paddle Default Payment Link (?_ptxn=) on pay.sovereignapp.pro and routes completion to /welcome', () => {
    const payPage = read('src/pages/CheckoutHandoff.tsx');
    assert.match(payPage, /isPaddleTransactionId\(ptxn\)/);
    const client = read('src/lib/paddleClient.ts');
    assert.match(client, /host === 'pay\.sovereignapp\.pro'/);
    assert.match(client, /window\.location\.assign\(`\/welcome\?payment=success/);
  });
});
