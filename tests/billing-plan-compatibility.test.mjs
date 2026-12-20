/**
 * Billing product, interval, and fulfillment compatibility tests.
 * All Paddle and Supabase HTTP is mocked. No network, no database writes.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = 'https://sandbox.supabase.test';
const AUTH_USER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'buyer@example.test',
};
const GUEST_EMAIL = 'guest@example.test';
const WEBHOOK_SECRET = 'whsec_test_billing';

const PRICES = {
  single_pass: 'pri_01ma0y7yn02h9sg26m9180nnb8',
  standard_monthly: 'pri_01ma0x10qbbfkwxdfe6dnc6md0',
  standard_annual: 'pri_01ma5zy6wgcxp173nrg0vtevv6',
  pro_monthly: 'pri_01ma0xb9nv65af9vt3zjkvba59',
  pro_annual: 'pri_01ma5zy71bfjjkkgtb9xzqm4vg',
  elite_monthly: 'pri_01ma0xrwefaf6vpdhm45dsscft',
  elite_annual: 'pri_01ma5zy7686gys3rs0e5r1k0qn',
  agency_monthly: 'pri_01ma0y30h3qfqepverwpbnt5aq',
  agency_annual: 'pri_01ma5zy7azwqef7fqpxq2cnj1t',
};

const PRODUCTS = [
  { checkoutId: 'single_pass', cycle: 'once', priceId: PRICES.single_pass, plan: 'single_pass', period: 'once' },
  { checkoutId: 'starter', cycle: 'monthly', priceId: PRICES.standard_monthly, plan: 'standard', period: 'monthly' },
  { checkoutId: 'starter', cycle: 'yearly', priceId: PRICES.standard_annual, plan: 'standard', period: 'yearly' },
  { checkoutId: 'standard', cycle: 'monthly', priceId: PRICES.standard_monthly, plan: 'standard', period: 'monthly' },
  { checkoutId: 'standard', cycle: 'yearly', priceId: PRICES.standard_annual, plan: 'standard', period: 'yearly' },
  { checkoutId: 'pro', cycle: 'monthly', priceId: PRICES.pro_monthly, plan: 'pro', period: 'monthly' },
  { checkoutId: 'pro', cycle: 'yearly', priceId: PRICES.pro_annual, plan: 'pro', period: 'yearly' },
  { checkoutId: 'elite', cycle: 'monthly', priceId: PRICES.elite_monthly, plan: 'elite', period: 'monthly' },
  { checkoutId: 'elite', cycle: 'yearly', priceId: PRICES.elite_annual, plan: 'elite', period: 'yearly' },
  { checkoutId: 'agency', cycle: 'monthly', priceId: PRICES.agency_monthly, plan: 'B2B_ENTERPRISE', period: 'monthly' },
  { checkoutId: 'agency', cycle: 'yearly', priceId: PRICES.agency_annual, plan: 'B2B_ENTERPRISE', period: 'yearly' },
  { checkoutId: 'enterprise', cycle: 'monthly', priceId: PRICES.agency_monthly, plan: 'B2B_ENTERPRISE', period: 'monthly' },
  { checkoutId: 'enterprise', cycle: 'yearly', priceId: PRICES.agency_annual, plan: 'B2B_ENTERPRISE', period: 'yearly' },
];

const LIVE_PLAN_TYPE = new Set(['FREE', 'PRO_MONTHLY', 'B2B_ENTERPRISE']);
const LIVE_SUBSCRIPTION_TIER = new Set(['free', 'appsumo_tier1', 'appsumo_tier2', 'appsumo_b2b', 'pro_monthly', 'enterprise']);
const LIVE_SUBSCRIPTION_STATUS = new Set(['active', 'paused', 'canceled']);
const LIVE_PENDING_PLAN = new Set(['pro', 'elite']);

const PROPOSED_PLAN_TYPE = new Set(['FREE', 'PRO_MONTHLY', 'B2B_ENTERPRISE', 'free', 'single_pass', 'standard', 'pro', 'elite']);
const PROPOSED_SUBSCRIPTION_TIER = new Set(['free', 'appsumo_tier1', 'appsumo_tier2', 'appsumo_b2b', 'pro_monthly', 'enterprise', 'standard', 'pro', 'elite']);
const PROPOSED_SUBSCRIPTION_STATUS = new Set(['active', 'paused', 'canceled', 'trialing', 'past_due']);
const PROPOSED_PENDING_PLAN = new Set(['pro', 'elite', 'single_pass', 'standard', 'B2B_ENTERPRISE']);

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICES.single_pass;
process.env.PADDLE_PRICE_STARTER_MONTHLY = PRICES.standard_monthly;
process.env.PADDLE_PRICE_STANDARD_MONTHLY = PRICES.standard_monthly;
process.env.PADDLE_PRICE_STARTER_ANNUAL = PRICES.standard_annual;
process.env.PADDLE_PRICE_STANDARD_ANNUAL = PRICES.standard_annual;
process.env.PADDLE_PRICE_PRO_MONTHLY = PRICES.pro_monthly;
process.env.PADDLE_PRICE_PRO_ANNUAL = PRICES.pro_annual;
process.env.PADDLE_PRICE_ELITE_MONTHLY = PRICES.elite_monthly;
process.env.PADDLE_PRICE_ELITE_ANNUAL = PRICES.elite_annual;
process.env.PADDLE_PRICE_AGENCY_MONTHLY = PRICES.agency_monthly;
process.env.PADDLE_PRICE_ENTERPRISE_MONTHLY = PRICES.agency_monthly;
process.env.PADDLE_PRICE_AGENCY_ANNUAL = PRICES.agency_annual;
process.env.PADDLE_PRICE_ENTERPRISE_ANNUAL = PRICES.agency_annual;

const paddle = await import('../server/_lib/paddle.ts');
const fulfill = await import('../server/_lib/billingFulfill.ts');
const credits = await import('../server/_lib/planCredits.ts');
const webhook = (await import('../server/billing/webhook.ts')).default;
const checkout = (await import('../server/billing/checkout.ts')).default;
const { CHECKOUT_CONSENT_VERSION } = await import('../server/_lib/checkoutRequest.ts');
const ACCEPTED_CONSENT = { termsAccepted: true, refundPolicyAccepted: true, version: CHECKOUT_CONSENT_VERSION };

function jsonResponse(body, status = 200) {
  if (body === undefined) return new Response('', { status });
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createStore() {
  return {
    users: [AUTH_USER],
    profiles: [{
      id: AUTH_USER.id,
      user_id: AUTH_USER.id,
      plan_type: 'FREE',
      subscription_plan: 'basic',
      subscription_tier: 'free',
      subscription_status: 'active',
      billing_period: null,
      remaining_credits: 50,
      credits_remaining: 50,
      monthly_credit_limit: 50,
      credits_balance: 100,
      single_pass_credits: 0,
      b2b_access: false,
      b2b_subscription_status: 'none',
      paddle_customer_id: null,
      paddle_subscription_id: null,
      appsumo_tier: 0,
      appsumo_plan: 'none',
      appsumo_codes_count: 0,
    }],
    billingEvents: [],
    grants: [],
    upgrades: [],
    grantCalls: 0,
    fulfillmentKeys: [],
    paddleCheckout: null,
    subscriptions: {},
    customers: {
      ctm_auth: AUTH_USER.email,
      ctm_guest: GUEST_EMAIL,
    },
    enforceProposedChecks: true,
  };
}

let store = createStore();

function parseUrl(input) {
  return new URL(String(input), SUPABASE);
}

function eqParam(url, key) {
  const raw = url.searchParams.get(key) || '';
  return raw.startsWith('eq.') ? raw.slice(3) : raw;
}

function matchProfile(url) {
  const or = url.searchParams.get('or') || '';
  const userIdEq = eqParam(url, 'user_id');
  const paddleCustomer = eqParam(url, 'paddle_customer_id');
  const paddleSub = eqParam(url, 'paddle_subscription_id');
  return store.profiles.filter((row) => {
    if (userIdEq && row.user_id !== userIdEq) return false;
    if (paddleCustomer && row.paddle_customer_id !== paddleCustomer) return false;
    if (paddleSub && row.paddle_subscription_id !== paddleSub) return false;
    if (or) {
      const id = (or.match(/id\.eq\.([^,)]+)/) || [])[1];
      const userId = (or.match(/user_id\.eq\.([^,)]+)/) || [])[1];
      return row.id === id || row.user_id === userId || row.id === userId || row.user_id === id;
    }
    return Boolean(userIdEq || paddleCustomer || paddleSub || url.searchParams.get('select'));
  });
}

function rejectIfInvalid(row) {
  if (!store.enforceProposedChecks) return null;
  if (row.plan_type && !PROPOSED_PLAN_TYPE.has(row.plan_type)) {
    return jsonResponse({ code: '23514', message: 'profiles_plan_type_check' }, 400);
  }
  if (row.subscription_tier && !PROPOSED_SUBSCRIPTION_TIER.has(row.subscription_tier)) {
    return jsonResponse({ code: '23514', message: 'profiles_subscription_tier_check' }, 400);
  }
  if (row.subscription_status && !PROPOSED_SUBSCRIPTION_STATUS.has(row.subscription_status)) {
    return jsonResponse({ code: '23514', message: 'profiles_subscription_status_check' }, 400);
  }
  return null;
}

async function mockFetch(input, init = {}) {
  const url = parseUrl(input);
  const method = String(init.method || 'GET').toUpperCase();

  if (url.origin === SUPABASE && url.pathname === '/auth/v1/user') {
    const token = String(init.headers?.Authorization || init.headers?.authorization || '');
    if (token.includes('valid-session')) return jsonResponse(AUTH_USER);
    return jsonResponse({ error: 'invalid' }, 401);
  }

  if (url.origin === SUPABASE && url.pathname.startsWith('/auth/v1/admin/users/')) {
    const id = decodeURIComponent(url.pathname.slice('/auth/v1/admin/users/'.length));
    const user = store.users.find((row) => row.id === id);
    return user ? jsonResponse(user) : jsonResponse({ error: 'not found' }, 404);
  }

  if (url.origin === SUPABASE && url.pathname === '/auth/v1/admin/users') {
    const filter = (url.searchParams.get('filter') || '').toLowerCase();
    let users = store.users;
    if (filter) users = users.filter((user) => String(user.email || '').toLowerCase().includes(filter));
    return jsonResponse({ users, aud: 'authenticated' });
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/profiles') {
    const rows = matchProfile(url);
    if (method === 'GET') {
      return jsonResponse(rows.map((row) => ({ ...row })));
    }
    if (method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      const next = { ...rows[0], ...body };
      const rejected = rejectIfInvalid(next);
      if (rejected) return rejected;
      if (!rows[0]) return jsonResponse([]);
      Object.assign(rows[0], body);
      return jsonResponse([{ id: rows[0].id }]);
    }
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/billing_events') {
    if (method === 'GET') {
      const provider = eqParam(url, 'provider');
      const eventId = eqParam(url, 'event_id');
      const rows = store.billingEvents.filter((row) => row.provider === provider && row.event_id === eventId);
      return jsonResponse(rows.map((row) => ({ id: row.id })));
    }
    const body = JSON.parse(String(init.body || '{}'));
    if (store.billingEvents.some((row) => row.provider === body.provider && row.event_id === body.event_id)) {
      return jsonResponse({ code: '23505' }, 409);
    }
    store.billingEvents.push({ id: `be_${store.billingEvents.length + 1}`, ...body });
    return jsonResponse(undefined, 201);
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/pending_pass_grants') {
    if (method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      const exists = store.grants.some((row) => row.provider === body.provider && row.event_id === body.event_id);
      if (!exists) {
        store.grants.push({
          id: `grant_${store.grants.length + 1}`,
          claimed_at: null,
          claimed_by: null,
          ...body,
        });
      }
      return jsonResponse(undefined, 201);
    }
    if (method === 'PATCH') {
      const provider = eqParam(url, 'provider');
      const eventId = eqParam(url, 'event_id');
      const id = eqParam(url, 'id');
      const body = JSON.parse(String(init.body || '{}'));
      const row = store.grants.find((grant) => (id ? grant.id === id : grant.provider === provider && grant.event_id === eventId));
      if (!row) return jsonResponse([]);
      if (url.searchParams.get('claimed_at') === 'is.null' && row.claimed_at) return jsonResponse([]);
      Object.assign(row, body);
      return jsonResponse([{ id: row.id }]);
    }
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/pending_upgrades') {
    if (method === 'GET') {
      const saleId = eqParam(url, 'sale_id');
      return jsonResponse(store.upgrades.filter((row) => row.sale_id === saleId).map((row) => ({ id: row.id })));
    }
    const body = JSON.parse(String(init.body || '{}'));
    if (method === 'PATCH') {
      const saleId = eqParam(url, 'sale_id');
      const id = eqParam(url, 'id');
      const processed = url.searchParams.get('processed');
      const matches = store.upgrades.filter((row) => {
        if (id && row.id !== id) return false;
        if (saleId && row.sale_id !== saleId) return false;
        if (processed === 'eq.false' && row.processed) return false;
        return Boolean(id || saleId);
      });
      for (const row of matches) Object.assign(row, body);
      return jsonResponse(matches.map((row) => ({ id: row.id })));
    }
    if (store.enforceProposedChecks && !PROPOSED_PENDING_PLAN.has(body.plan)) {
      return jsonResponse({ code: '23514', message: 'pending_upgrades_plan_check' }, 400);
    }
    store.upgrades.push({ id: `up_${store.upgrades.length + 1}`, processed: false, ...body });
    return jsonResponse(undefined, 201);
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/grant_single_pass') {
    store.grantCalls += 1;
    const body = JSON.parse(String(init.body || '{}'));
    const key = `single_pass:${body.event_id_input || ''}`;
    const profile = store.profiles[0];
    if (!profile) return jsonResponse(0);
    if (store.fulfillmentKeys.includes(key)) {
      return jsonResponse(Number(profile.single_pass_credits || 0));
    }
    store.fulfillmentKeys.push(key);
    profile.single_pass_credits = Number(profile.single_pass_credits || 0) + 1;
    if (['free', '', 'none', 'trial'].includes(String(profile.plan_type || 'free').toLowerCase())) {
      profile.plan_type = 'single_pass';
    }
    if (['basic', 'free', '', 'none', 'trial'].includes(String(profile.subscription_plan || 'free').toLowerCase())) {
      profile.subscription_plan = 'single_pass';
    }
    return jsonResponse(profile.single_pass_credits);
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/apply_subscription_entitlements') {
    const body = JSON.parse(String(init.body || '{}'));
    const profile = store.profiles.find((row) => row.user_id === body.user_id_input)
      || store.profiles.find((row) => row.id === body.user_id_input);
    if (!profile) return jsonResponse({ message: 'PROFILE_NOT_FOUND' }, 404);
    if (body.status_input !== 'active' && body.status_input !== 'trialing') {
      return jsonResponse({ message: 'INVALID_SUBSCRIPTION_STATUS' }, 400);
    }
    const grantKey = String(body.grant_key_input || '');
    const locallyPaused = profile.subscription_status === 'paused' || profile.is_account_paused === true;
    const already = Boolean(grantKey) && store.fulfillmentKeys.includes(grantKey);
    if (grantKey && !already && !locallyPaused) store.fulfillmentKeys.push(grantKey);
    const currentPlan = credits.isPaidSaasPlan(profile.plan_type)
      ? profile.plan_type
      : (credits.isPaidSaasPlan(profile.subscription_plan) ? profile.subscription_plan : profile.plan_type);
    const allocated = credits.allocateSubscriptionCredits({
      currentPlan,
      currentLimit: Number(profile.monthly_credit_limit || 0),
      currentRemaining: Number(profile.remaining_credits ?? profile.credits_remaining ?? profile.credits_balance ?? 0),
      nextPlan: body.plan_input,
      nextPeriod: body.period_input,
      grantAlreadyApplied: already || locallyPaused,
    });
    const agency = body.plan_input === 'B2B_ENTERPRISE';
    profile.plan_type = body.plan_input;
    profile.subscription_plan = body.plan_input;
    profile.subscription_tier = agency ? 'enterprise' : body.plan_input;
    profile.subscription_status = locallyPaused ? 'paused' : body.status_input;
    profile.billing_period = body.period_input === 'yearly' ? 'yearly' : 'monthly';
    profile.monthly_credit_limit = allocated.monthlyCreditLimit;
    const syncedRemaining = allocated.reason === 'duplicate'
      ? Number(profile.remaining_credits ?? profile.credits_remaining ?? profile.credits_balance ?? 0)
      : allocated.remainingCredits;
    profile.remaining_credits = syncedRemaining;
    profile.credits_remaining = syncedRemaining;
    profile.credits_balance = syncedRemaining;
    if (body.customer_id_input) profile.paddle_customer_id = body.customer_id_input;
    if (body.subscription_id_input) profile.paddle_subscription_id = body.subscription_id_input;
    if (agency) {
      profile.b2b_access = true;
      profile.b2b_subscription_status = 'active';
    }
    return jsonResponse({
      reason: allocated.reason,
      plan: body.plan_input,
      monthly_credit_limit: allocated.monthlyCreditLimit,
      remaining_credits: allocated.remainingCredits,
    });
  }

  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/')) {
    const id = decodeURIComponent(url.pathname.slice('/customers/'.length));
    const email = store.customers[id];
    return email ? jsonResponse({ data: { id, email } }) : jsonResponse({ error: 'missing' }, 404);
  }

  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/subscriptions/')) {
    const id = decodeURIComponent(url.pathname.slice('/subscriptions/'.length));
    const sub = store.subscriptions[id];
    return sub ? jsonResponse({ data: sub }) : jsonResponse({ error: 'missing' }, 404);
  }

  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname === '/transactions' && method === 'POST') {
    store.paddleCheckout = JSON.parse(String(init.body || '{}'));
    return jsonResponse({
      data: {
        id: 'txn_checkout_test',
        checkout: { url: 'https://sandbox-checkout.example.test/pay' },
      },
    });
  }

  throw new Error(`unmocked fetch ${method} ${url.href}`);
}

function sign(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac('sha256', WEBHOOK_SECRET).update(`${ts}:${rawBody}`).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

async function postWebhook(payload) {
  const rawBody = JSON.stringify(payload);
  const res = await webhook.POST(new Request('https://preview.example.test/api/billing/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(rawBody) },
    body: rawBody,
  }));
  return { status: res.status, body: await res.json() };
}

async function postCheckout(body) {
  const res = await checkout.POST(new Request('https://preview.example.test/api/billing/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      host: 'preview.example.test',
      Authorization: 'Bearer valid-session',
    },
    // The checkout endpoint now requires explicit policy acceptance (see preview-fixes tests).
    body: JSON.stringify({ consent: ACCEPTED_CONSENT, ...body }),
  }));
  return { status: res.status, body: await res.json() };
}

function subscriptionRecord({ id, priceId, status = 'active', interval = 'month', custom = {}, periodStart = '2026-12-01T00:00:00Z' }) {
  return {
    id,
    status,
    customer_id: 'ctm_auth',
    custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, ...custom },
    billing_cycle: { interval, frequency: 1 },
    current_billing_period: { starts_at: periodStart },
    items: [{ price: { id: priceId } }],
  };
}

function expectedTier(plan) {
  return plan === 'B2B_ENTERPRISE' ? 'enterprise' : plan;
}

beforeEach(() => {
  store = createStore();
  globalThis.fetch = mockFetch;
});

describe('configured product and price mapping', () => {
  for (const product of PRODUCTS) {
    test(`checkout maps ${product.checkoutId} ${product.cycle} to ${product.priceId}`, async () => {
      const result = await postCheckout({
        planId: product.checkoutId,
        billingCycle: product.cycle === 'once' ? 'once' : product.cycle,
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.priceId, product.priceId);
      assert.equal(store.paddleCheckout.items[0].price_id, product.priceId);
      assert.equal(paddle.planFromPaddlePrice(product.priceId)?.tier, product.plan);
      assert.equal(paddle.paddlePriceId(product.checkoutId, product.cycle), product.priceId);
    });
  }

  test('does not invent a separate Starter Paddle product price', () => {
    assert.equal(paddle.paddlePriceId('starter', 'monthly'), paddle.paddlePriceId('standard', 'monthly'));
    assert.equal(paddle.paddlePriceId('starter', 'yearly'), paddle.paddlePriceId('standard', 'yearly'));
  });
});

describe('live sandbox CHECK constraints reject current billing writes', () => {
  test('live plan_type CHECK rejects every configured paid plan except agency', () => {
    for (const plan of ['single_pass', 'standard', 'pro', 'elite']) {
      assert.equal(LIVE_PLAN_TYPE.has(plan), false);
    }
    assert.equal(LIVE_PLAN_TYPE.has('B2B_ENTERPRISE'), true);
    assert.equal(LIVE_PLAN_TYPE.has('FREE'), true);
  });

  test('live subscription_tier CHECK rejects standard, pro, and elite', () => {
    assert.equal(LIVE_SUBSCRIPTION_TIER.has('standard'), false);
    assert.equal(LIVE_SUBSCRIPTION_TIER.has('pro'), false);
    assert.equal(LIVE_SUBSCRIPTION_TIER.has('elite'), false);
    assert.equal(LIVE_SUBSCRIPTION_TIER.has('enterprise'), true);
    assert.equal(LIVE_SUBSCRIPTION_TIER.has('free'), true);
  });

  test('live subscription_status CHECK rejects trialing and past_due', () => {
    assert.equal(LIVE_SUBSCRIPTION_STATUS.has('trialing'), false);
    assert.equal(LIVE_SUBSCRIPTION_STATUS.has('past_due'), false);
    assert.equal(LIVE_SUBSCRIPTION_STATUS.has('canceled'), true);
  });

  test('live pending_upgrades CHECK rejects guest Single Pass, Standard, and Agency', () => {
    assert.equal(LIVE_PENDING_PLAN.has('single_pass'), false);
    assert.equal(LIVE_PENDING_PLAN.has('standard'), false);
    assert.equal(LIVE_PENDING_PLAN.has('B2B_ENTERPRISE'), false);
    assert.equal(LIVE_PENDING_PLAN.has('pro'), true);
    assert.equal(LIVE_PENDING_PLAN.has('elite'), true);
  });
});

describe('proposed migration preserves architecture and rejects invalid plans', () => {
  const sql = readFileSync(join(ROOT, 'supabase/migrations/20261219090000_sandbox_billing_plan_compatibility.sql'), 'utf8');

  test('keeps existing valid CHECK values', () => {
    for (const value of LIVE_PLAN_TYPE) assert.match(sql, new RegExp(`'${value}'`));
    for (const value of LIVE_SUBSCRIPTION_TIER) assert.match(sql, new RegExp(`'${value}'`));
    for (const value of LIVE_SUBSCRIPTION_STATUS) assert.match(sql, new RegExp(`'${value}'`));
    for (const value of LIVE_PENDING_PLAN) assert.match(sql, new RegExp(`'${value}'`));
  });

  test('adds only the billing values the application writes', () => {
    for (const value of ['single_pass', 'standard', 'pro', 'elite', 'trialing', 'past_due', 'B2B_ENTERPRISE', 'b2b_access', 'paused']) {
      assert.match(sql, new RegExp(value));
    }
    assert.match(sql, /profiles_b2b_subscription_status_check/);
    assert.equal(sql.includes("'starter'"), false);
    assert.equal(sql.includes("'agency'"), false);
  });

  test('compatibility migration does not redefine entitlement RPCs', () => {
    assert.equal(sql.includes('CREATE OR REPLACE FUNCTION public.grant_single_pass'), false);
    assert.equal(sql.includes('CREATE OR REPLACE FUNCTION public.apply_subscription_entitlements'), false);
  });

  test('proposed CHECKs accept configured plans and reject unknown plans', () => {
    for (const plan of ['single_pass', 'standard', 'pro', 'elite', 'B2B_ENTERPRISE', 'FREE']) {
      assert.equal(PROPOSED_PLAN_TYPE.has(plan), true);
    }
    assert.equal(PROPOSED_PLAN_TYPE.has('starter'), false);
    assert.equal(PROPOSED_PLAN_TYPE.has('agency'), false);
    assert.equal(PROPOSED_PENDING_PLAN.has('enterprise'), false);
    assert.equal(PROPOSED_SUBSCRIPTION_TIER.has('B2B_ENTERPRISE'), false);
  });
});

describe('subscription fulfillment for every configured product', () => {
  const subscriptionProducts = PRODUCTS.filter((product) => product.plan !== 'single_pass' && product.checkoutId !== 'starter' && product.checkoutId !== 'enterprise');

  for (const product of subscriptionProducts) {
    test(`applies ${product.checkoutId} ${product.cycle} entitlements`, async () => {
      const subId = `sub_${product.checkoutId}_${product.cycle}`;
      store.subscriptions[subId] = subscriptionRecord({
        id: subId,
        priceId: product.priceId,
        interval: product.cycle === 'yearly' ? 'year' : 'month',
        custom: { plan_id: product.checkoutId, billing_cycle: product.cycle },
      });
      const result = await postWebhook({
        event_id: `evt_${subId}`,
        event_type: 'subscription.created',
        data: { id: subId },
      });
      assert.equal(result.status, 200);
      assert.equal(result.body.action, 'subscription_applied');
      const profile = store.profiles[0];
      assert.equal(profile.plan_type, product.plan);
      assert.equal(profile.subscription_plan, product.plan);
      assert.equal(profile.subscription_tier, expectedTier(product.plan));
      assert.equal(profile.billing_period, product.period);
      assert.equal(profile.subscription_status, 'active');
      assert.equal(profile.paddle_subscription_id, subId);
      assert.equal(profile.monthly_credit_limit, credits.planCreditLimit(product.plan));
      assert.equal(profile.remaining_credits, credits.planCreditLimit(product.plan));
      assert.equal(profile.credits_balance, credits.planCreditLimit(product.plan));
      if (product.plan === 'B2B_ENTERPRISE') {
        assert.equal(profile.b2b_access, true);
        assert.equal(profile.b2b_subscription_status, 'active');
      } else {
        assert.equal(profile.b2b_access, false);
      }
    });
  }

  test('transaction.paid on a subscription syncs the current Paddle plan', async () => {
    store.subscriptions.sub_paid = subscriptionRecord({
      id: 'sub_paid',
      priceId: PRICES.pro_monthly,
      custom: { plan_id: 'pro' },
    });
    const result = await postWebhook({
      event_id: 'evt_txn_paid_sub',
      event_type: 'transaction.paid',
      data: {
        id: 'txn_sub_paid',
        status: 'paid',
        subscription_id: 'sub_paid',
        customer_id: 'ctm_auth',
        items: [{ price: { id: PRICES.pro_monthly } }],
      },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].plan_type, 'pro');
  });

  test('transaction.completed on a subscription does not create a Single Pass grant', async () => {
    store.subscriptions.sub_completed = subscriptionRecord({
      id: 'sub_completed',
      priceId: PRICES.standard_annual,
      interval: 'year',
      custom: { plan_id: 'standard', billing_cycle: 'yearly' },
    });
    const result = await postWebhook({
      event_id: 'evt_txn_completed_sub',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_sub_completed',
        status: 'completed',
        subscription_id: 'sub_completed',
        customer_id: 'ctm_auth',
      },
    });
    assert.equal(result.status, 200);
    assert.equal(store.grantCalls, 0);
    assert.equal(store.profiles[0].plan_type, 'standard');
    assert.equal(store.profiles[0].billing_period, 'yearly');
  });
});

describe('renewals, upgrades, downgrades, and trial', () => {
  test('renewal keeps the same plan and period', async () => {
    store.profiles[0].plan_type = 'elite';
    store.profiles[0].subscription_plan = 'elite';
    store.profiles[0].subscription_tier = 'elite';
    store.profiles[0].billing_period = 'monthly';
    store.profiles[0].monthly_credit_limit = 5000;
    store.profiles[0].remaining_credits = 1200;
    store.profiles[0].credits_remaining = 1200;
    store.profiles[0].credits_balance = 1200;
    store.profiles[0].paddle_subscription_id = 'sub_renew';
    store.fulfillmentKeys.push('sub:sub_renew:2026-12-01T00:00:00Z:elite:monthly');
    store.subscriptions.sub_renew = subscriptionRecord({
      id: 'sub_renew',
      priceId: PRICES.elite_monthly,
      custom: { plan_id: 'elite' },
    });
    const result = await postWebhook({
      event_id: 'evt_renew',
      event_type: 'subscription.updated',
      data: { id: 'sub_renew' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].plan_type, 'elite');
    assert.equal(store.profiles[0].billing_period, 'monthly');
    assert.equal(store.profiles[0].subscription_status, 'active');
    assert.equal(store.profiles[0].remaining_credits, 1200);
  });

  test('monthly renewal resets unused credits to the plan quota', async () => {
    store.profiles[0].plan_type = 'standard';
    store.profiles[0].subscription_plan = 'standard';
    store.profiles[0].subscription_tier = 'standard';
    store.profiles[0].billing_period = 'monthly';
    store.profiles[0].monthly_credit_limit = 500;
    store.profiles[0].remaining_credits = 80;
    store.profiles[0].credits_remaining = 80;
    store.profiles[0].credits_balance = 80;
    store.fulfillmentKeys.push('sub:sub_month_renew:2026-11-01T00:00:00Z:standard:monthly');
    store.subscriptions.sub_month_renew = subscriptionRecord({
      id: 'sub_month_renew',
      priceId: PRICES.standard_monthly,
      custom: { plan_id: 'standard' },
      periodStart: '2026-12-01T00:00:00Z',
    });
    const result = await postWebhook({
      event_id: 'evt_month_renew',
      event_type: 'subscription.updated',
      data: { id: 'sub_month_renew' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].remaining_credits, 500);
    assert.equal(store.profiles[0].monthly_credit_limit, 500);
  });

  test('annual renewal keeps the current remaining balance', async () => {
    store.profiles[0].plan_type = 'pro';
    store.profiles[0].subscription_plan = 'pro';
    store.profiles[0].subscription_tier = 'pro';
    store.profiles[0].billing_period = 'yearly';
    store.profiles[0].monthly_credit_limit = 2500;
    store.profiles[0].remaining_credits = 1800;
    store.profiles[0].credits_remaining = 1800;
    store.profiles[0].credits_balance = 1800;
    store.fulfillmentKeys.push('sub:sub_year_renew:2025-12-01T00:00:00Z:pro:yearly');
    store.subscriptions.sub_year_renew = subscriptionRecord({
      id: 'sub_year_renew',
      priceId: PRICES.pro_annual,
      interval: 'year',
      custom: { plan_id: 'pro', billing_cycle: 'yearly' },
      periodStart: '2026-12-01T00:00:00Z',
    });
    const result = await postWebhook({
      event_id: 'evt_year_renew',
      event_type: 'subscription.updated',
      data: { id: 'sub_year_renew' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].remaining_credits, 1800);
    assert.equal(store.profiles[0].billing_period, 'yearly');
  });

  test('upgrade from standard to pro rewrites plan fields', async () => {
    store.profiles[0].plan_type = 'standard';
    store.profiles[0].subscription_plan = 'standard';
    store.profiles[0].subscription_tier = 'standard';
    store.profiles[0].monthly_credit_limit = 500;
    store.profiles[0].remaining_credits = 200;
    store.profiles[0].credits_remaining = 200;
    store.profiles[0].credits_balance = 200;
    store.subscriptions.sub_upgrade = subscriptionRecord({
      id: 'sub_upgrade',
      priceId: PRICES.pro_monthly,
      custom: { plan_id: 'pro' },
    });
    const result = await postWebhook({
      event_id: 'evt_upgrade',
      event_type: 'subscription.updated',
      data: { id: 'sub_upgrade' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].plan_type, 'pro');
    assert.equal(store.profiles[0].subscription_tier, 'pro');
    assert.equal(store.profiles[0].monthly_credit_limit, 2500);
    assert.equal(store.profiles[0].remaining_credits, 2500);
  });

  test('downgrade from elite annual to standard monthly rewrites plan and period', async () => {
    store.profiles[0].plan_type = 'elite';
    store.profiles[0].subscription_plan = 'elite';
    store.profiles[0].subscription_tier = 'elite';
    store.profiles[0].billing_period = 'yearly';
    store.profiles[0].monthly_credit_limit = 5000;
    store.profiles[0].remaining_credits = 4200;
    store.profiles[0].credits_remaining = 4200;
    store.profiles[0].credits_balance = 4200;
    store.subscriptions.sub_downgrade = subscriptionRecord({
      id: 'sub_downgrade',
      priceId: PRICES.standard_monthly,
      interval: 'month',
      custom: { plan_id: 'standard' },
    });
    const result = await postWebhook({
      event_id: 'evt_downgrade',
      event_type: 'subscription.updated',
      data: { id: 'sub_downgrade' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].plan_type, 'standard');
    assert.equal(store.profiles[0].billing_period, 'monthly');
    assert.equal(store.profiles[0].monthly_credit_limit, 500);
    assert.equal(store.profiles[0].remaining_credits, 500);
  });

  test('trialing subscriptions write trialing status', async () => {
    store.subscriptions.sub_trial = subscriptionRecord({
      id: 'sub_trial',
      priceId: PRICES.pro_monthly,
      status: 'trialing',
      custom: { plan_id: 'pro' },
    });
    const result = await postWebhook({
      event_id: 'evt_trial',
      event_type: 'subscription.created',
      data: { id: 'sub_trial' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'trialing');
    assert.equal(store.profiles[0].plan_type, 'pro');
  });
});

describe('failed payments, cancellation, and expiration', () => {
  test('payment_failed marks the subscription past_due and keeps the plan', async () => {
    store.profiles[0].plan_type = 'pro';
    store.profiles[0].subscription_plan = 'pro';
    store.profiles[0].subscription_tier = 'pro';
    store.profiles[0].paddle_subscription_id = 'sub_pastdue';
    store.subscriptions.sub_pastdue = subscriptionRecord({
      id: 'sub_pastdue',
      priceId: PRICES.pro_monthly,
      status: 'past_due',
      custom: { plan_id: 'pro' },
    });
    const result = await postWebhook({
      event_id: 'evt_pastdue',
      event_type: 'transaction.payment_failed',
      data: { id: 'txn_failed', subscription_id: 'sub_pastdue', status: 'past_due' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'past_due');
    assert.equal(store.profiles[0].plan_type, 'pro');
  });

  test('subscription.canceled keeps the paid plan and writes canceled', async () => {
    store.profiles[0].plan_type = 'standard';
    store.profiles[0].subscription_plan = 'standard';
    store.profiles[0].subscription_tier = 'standard';
    store.profiles[0].billing_period = 'yearly';
    store.profiles[0].monthly_credit_limit = 500;
    store.profiles[0].remaining_credits = 240;
    store.profiles[0].credits_remaining = 240;
    store.profiles[0].credits_balance = 240;
    store.subscriptions.sub_cancel = subscriptionRecord({
      id: 'sub_cancel',
      priceId: PRICES.standard_annual,
      status: 'canceled',
      interval: 'year',
      custom: { plan_id: 'standard' },
    });
    const result = await postWebhook({
      event_id: 'evt_cancel',
      event_type: 'subscription.canceled',
      data: { id: 'sub_cancel' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'canceled');
    assert.equal(store.profiles[0].plan_type, 'standard');
    assert.equal(store.profiles[0].billing_period, 'yearly');
    assert.equal(store.profiles[0].remaining_credits, 240);
  });

  test('agency cancellation clears b2b access and keeps the enterprise plan fields', async () => {
    store.profiles[0].plan_type = 'B2B_ENTERPRISE';
    store.profiles[0].subscription_plan = 'B2B_ENTERPRISE';
    store.profiles[0].subscription_tier = 'enterprise';
    store.profiles[0].b2b_access = true;
    store.profiles[0].b2b_subscription_status = 'active';
    store.subscriptions.sub_agency_cancel = subscriptionRecord({
      id: 'sub_agency_cancel',
      priceId: PRICES.agency_monthly,
      status: 'canceled',
      custom: { plan_id: 'agency' },
    });
    const result = await postWebhook({
      event_id: 'evt_agency_cancel',
      event_type: 'subscription.canceled',
      data: { id: 'sub_agency_cancel' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'canceled');
    assert.equal(store.profiles[0].plan_type, 'B2B_ENTERPRISE');
    assert.equal(store.profiles[0].b2b_access, false);
    assert.equal(store.profiles[0].b2b_subscription_status, 'canceled');
  });

  test('agency pause writes paused subscription and b2b status', async () => {
    store.profiles[0].plan_type = 'B2B_ENTERPRISE';
    store.profiles[0].subscription_plan = 'B2B_ENTERPRISE';
    store.profiles[0].subscription_tier = 'enterprise';
    store.profiles[0].b2b_access = true;
    store.profiles[0].b2b_subscription_status = 'active';
    store.subscriptions.sub_agency_pause = subscriptionRecord({
      id: 'sub_agency_pause',
      priceId: PRICES.agency_monthly,
      status: 'paused',
      custom: { plan_id: 'agency' },
    });
    const result = await postWebhook({
      event_id: 'evt_agency_pause',
      event_type: 'subscription.paused',
      data: { id: 'sub_agency_pause' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'paused');
    assert.equal(store.profiles[0].b2b_access, false);
    assert.equal(store.profiles[0].b2b_subscription_status, 'paused');
    assert.equal(store.profiles[0].plan_type, 'B2B_ENTERPRISE');
  });
});

describe('guest queues, duplicates, and Single Pass', () => {
  test('guest Single Pass queues pending_upgrades.plan = single_pass', async () => {
    const result = await postWebhook({
      event_id: 'evt_guest_pass',
      event_type: 'transaction.paid',
      data: {
        id: 'txn_guest_pass',
        status: 'paid',
        customer_id: 'ctm_guest',
        custom_data: { plan_id: 'single_pass', guest_id: 'guest_abc' },
        items: [{ price: { id: PRICES.single_pass } }],
      },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_queued');
    assert.equal(store.upgrades[0].plan, 'single_pass');
    assert.equal(store.grantCalls, 0);
  });

  test('guest Standard subscription queues standard, not starter', async () => {
    store.subscriptions.sub_guest_std = {
      id: 'sub_guest_std',
      status: 'active',
      customer_id: 'ctm_guest',
      custom_data: { plan_id: 'starter', email: GUEST_EMAIL },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-01T00:00:00Z' },
      items: [{ price: { id: PRICES.standard_monthly } }],
    };
    const result = await postWebhook({
      event_id: 'evt_guest_std',
      event_type: 'subscription.created',
      data: { id: 'sub_guest_std' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'pending_upgrade');
    assert.equal(store.upgrades[0].plan, 'standard');
    assert.equal(store.upgrades[0].payment_data.periodStart, '2026-12-01T00:00:00Z');
    assert.equal(store.upgrades[0].payment_data.status, 'active');
  });

  test('guest cancellation before signup closes the pending paid upgrade', async () => {
    store.subscriptions.sub_guest_cancel = {
      id: 'sub_guest_cancel',
      status: 'active',
      customer_id: 'ctm_guest',
      custom_data: { plan_id: 'pro', email: GUEST_EMAIL },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-01T00:00:00Z' },
      items: [{ price: { id: PRICES.pro_monthly } }],
    };
    const created = await postWebhook({
      event_id: 'evt_guest_cancel_create',
      event_type: 'subscription.created',
      data: { id: 'sub_guest_cancel' },
    });
    store.subscriptions.sub_guest_cancel.status = 'canceled';
    const canceled = await postWebhook({
      event_id: 'evt_guest_cancel_done',
      event_type: 'subscription.canceled',
      data: { id: 'sub_guest_cancel' },
    });
    assert.equal(created.status, 200);
    assert.equal(canceled.status, 200);
    assert.equal(canceled.body.action, 'pending_upgrade_closed');
    assert.equal(store.upgrades[0].processed, true);
    assert.equal(store.profiles[0].plan_type, 'FREE');
  });

  test('missing current_billing_period.starts_at does not reuse started_at as the grant period', async () => {
    store.subscriptions.sub_missing_period = {
      id: 'sub_missing_period',
      status: 'active',
      customer_id: 'ctm_auth',
      custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, plan_id: 'standard' },
      billing_cycle: { interval: 'month', frequency: 1 },
      started_at: '2026-01-01T00:00:00Z',
      first_billed_at: '2026-01-01T00:00:00Z',
      items: [{ price: { id: PRICES.standard_monthly } }],
    };
    const result = await postWebhook({
      event_id: 'evt_missing_period',
      event_type: 'subscription.updated',
      data: { id: 'sub_missing_period' },
    });
    assert.equal(result.status, 500);
    assert.equal(store.profiles[0].plan_type, 'FREE');
    assert.equal(store.fulfillmentKeys.length, 0);
  });

  test('a delayed canceled event cannot restore paid status after cancellation', async () => {
    store.profiles[0].plan_type = 'pro';
    store.profiles[0].subscription_plan = 'pro';
    store.profiles[0].subscription_tier = 'pro';
    store.profiles[0].subscription_status = 'canceled';
    store.profiles[0].monthly_credit_limit = 2500;
    store.profiles[0].remaining_credits = 900;
    store.subscriptions.sub_delayed_cancel = subscriptionRecord({
      id: 'sub_delayed_cancel',
      priceId: PRICES.pro_monthly,
      status: 'canceled',
      custom: { plan_id: 'pro' },
    });
    const result = await postWebhook({
      event_id: 'evt_delayed_active_payload',
      event_type: 'subscription.updated',
      data: { id: 'sub_delayed_cancel', status: 'active' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'canceled');
    assert.equal(store.profiles[0].plan_type, 'pro');
    assert.equal(store.profiles[0].remaining_credits, 900);
  });

  test('authenticated Single Pass grant upgrades live FREE/basic defaults', async () => {
    const result = await postWebhook({
      event_id: 'evt_auth_pass',
      event_type: 'transaction.paid',
      data: {
        id: 'txn_auth_pass',
        status: 'paid',
        customer_id: 'ctm_auth',
        custom_data: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
        items: [{ price: { id: PRICES.single_pass } }],
      },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_granted');
    assert.equal(store.profiles[0].single_pass_credits, 1);
    assert.equal(store.profiles[0].plan_type, 'single_pass');
    assert.equal(store.profiles[0].subscription_plan, 'single_pass');
  });

  test('duplicate webhook events do not re-apply fulfillment', async () => {
    store.subscriptions.sub_dup = subscriptionRecord({
      id: 'sub_dup',
      priceId: PRICES.elite_monthly,
      custom: { plan_id: 'elite' },
    });
    const payload = {
      event_id: 'evt_dup_sub',
      event_type: 'subscription.updated',
      data: { id: 'sub_dup' },
    };
    const first = await postWebhook(payload);
    store.profiles[0].plan_type = 'pro';
    const second = await postWebhook(payload);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true);
    assert.equal(store.profiles[0].plan_type, 'pro');
    assert.equal(store.billingEvents.length, 1);
  });
});

describe('credit allocation and entitlement preservation', () => {
  test('PLAN_CREDITS remain the application allocation table', () => {
    const source = readFileSync(join(ROOT, 'src/lib/plans.ts'), 'utf8');
    assert.match(source, /standard:\s*500/);
    assert.match(source, /pro:\s*2500/);
    assert.match(source, /elite:\s*5000/);
    assert.match(source, /B2B_ENTERPRISE:\s*10000/);
  });

  test('subscription activation writes the Standard quota without lowering a higher balance', async () => {
    store.profiles[0].credits_balance = 100;
    store.subscriptions.sub_credits = subscriptionRecord({
      id: 'sub_credits',
      priceId: PRICES.standard_monthly,
      custom: { plan_id: 'standard' },
    });
    const result = await postWebhook({
      event_id: 'evt_credits',
      event_type: 'subscription.created',
      data: { id: 'sub_credits' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].plan_type, 'standard');
    assert.equal(store.profiles[0].remaining_credits, 500);
    assert.equal(store.profiles[0].monthly_credit_limit, 500);
    assert.equal(store.profiles[0].credits_balance, 500);
  });

  test('transaction.paid and transaction.completed for one Single Pass transaction grant once', async () => {
    const paid = await postWebhook({
      event_id: 'evt_pass_paid_txn',
      event_type: 'transaction.paid',
      data: {
        id: 'txn_same_pass',
        status: 'paid',
        customer_id: 'ctm_auth',
        custom_data: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
        items: [{ price: { id: PRICES.single_pass } }],
      },
    });
    const completed = await postWebhook({
      event_id: 'evt_pass_completed_txn',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_same_pass',
        status: 'completed',
        customer_id: 'ctm_auth',
        custom_data: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
        items: [{ price: { id: PRICES.single_pass } }],
      },
    });
    assert.equal(paid.status, 200);
    assert.equal(completed.status, 200);
    assert.equal(completed.body.action, 'single_pass_already_granted');
    assert.equal(store.profiles[0].single_pass_credits, 1);
    assert.equal(store.grantCalls, 1);
  });

  test('duplicate transaction fulfillment cannot grant a second Single Pass credit', async () => {
    const first = await fulfill.grantSinglePassOnce({
      provider: 'paddle',
      transactionId: 'txn_dup_grant',
      userId: AUTH_USER.id,
      email: AUTH_USER.email,
    });
    store.grants[0].claimed_at = null;
    store.grants[0].claimed_by = null;
    const second = await fulfill.grantSinglePassOnce({
      provider: 'paddle',
      transactionId: 'txn_dup_grant',
      userId: AUTH_USER.id,
      email: AUTH_USER.email,
    });
    assert.equal(first, 'granted');
    assert.equal(second, 'granted');
    assert.equal(store.profiles[0].single_pass_credits, 1);
    assert.equal(store.grantCalls, 2);
  });

  test('Single Pass does not overwrite an existing paid plan', async () => {
    store.profiles[0].plan_type = 'pro';
    store.profiles[0].subscription_plan = 'pro';
    store.profiles[0].subscription_tier = 'pro';
    const result = await postWebhook({
      event_id: 'evt_pass_on_pro',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_pass_on_pro',
        status: 'completed',
        customer_id: 'ctm_auth',
        custom_data: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
        items: [{ price: { id: PRICES.single_pass } }],
      },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].single_pass_credits, 1);
    assert.equal(store.profiles[0].plan_type, 'pro');
    assert.equal(store.profiles[0].subscription_plan, 'pro');
  });

  test('invalid pending plan is rejected by the proposed CHECK', async () => {
    await assert.rejects(
      () => fulfill.queuePendingUpgrade({
        email: GUEST_EMAIL,
        plan: 'starter',
        saleId: 'sale_invalid',
        provider: 'paddle',
      }),
      /pending_upgrades insert failed/,
    );
    assert.equal(store.upgrades.length, 0);
  });
});
