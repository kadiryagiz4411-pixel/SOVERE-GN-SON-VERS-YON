/**
 * Billing buyer-lookup regression tests.
 * All Supabase and Paddle HTTP is mocked. No network, no database writes.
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
  email_confirmed_at: '2026-01-01T00:00:00Z',
};
const OTHER_USER = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'other@example.test',
  email_confirmed_at: '2026-01-01T00:00:00Z',
};
const GUEST_EMAIL = 'guest@example.test';
const PRICE_ID = 'pri_singlepass01';
const WEBHOOK_SECRET = 'whsec_test_billing';

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICE_ID;

const fulfill = await import('../server/_lib/billingFulfill.ts');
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
    users: [AUTH_USER, OTHER_USER],
    profiles: [{ id: AUTH_USER.id, user_id: AUTH_USER.id }],
    billingEvents: [],
    grants: [],
    upgrades: [],
    grantCalls: 0,
    paddleCheckout: null,
    requests: [],
    customers: {
      ctm_auth: AUTH_USER.email,
      ctm_guest: GUEST_EMAIL,
    },
    filterPageFull: false,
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
    return Boolean(userIdEq || paddleCustomer || paddleSub);
  });
}

async function mockFetch(input, init = {}) {
  const url = parseUrl(input);
  const method = String(init.method || 'GET').toUpperCase();
  store.requests.push({ method, href: url.href, path: url.pathname, search: url.search });

  if (url.searchParams.has('email') || /profiles\?[^]*email=eq/i.test(url.href)) {
    throw new Error(`unexpected profiles email lookup: ${url.href}`);
  }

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
    const page = Number(url.searchParams.get('page') || '1');
    const perPage = Number(url.searchParams.get('per_page') || '200');
    let users = store.users;
    if (filter) {
      users = users.filter((user) => String(user.email || '').toLowerCase().includes(filter));
      if (store.filterPageFull) {
        users = Array.from({ length: 200 }, (_, i) => ({
          id: `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`,
          email: `decoy-${i}-${filter}`,
        }));
      }
    } else {
      const start = (page - 1) * perPage;
      users = users.slice(start, start + perPage);
    }
    return jsonResponse({ users, aud: 'authenticated' });
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/profiles') {
    const rows = matchProfile(url).map((row) => ({ id: row.id, user_id: row.user_id }));
    return jsonResponse(rows);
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
    store.upgrades.push({ id: `up_${store.upgrades.length + 1}`, ...body });
    return jsonResponse(undefined, 201);
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/grant_single_pass') {
    store.grantCalls += 1;
    return jsonResponse(1);
  }

  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/')) {
    const id = decodeURIComponent(url.pathname.slice('/customers/'.length));
    const email = store.customers[id];
    return email ? jsonResponse({ data: { id, email } }) : jsonResponse({ error: 'missing' }, 404);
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

async function postWebhook(payload, { signed = true } = {}) {
  const rawBody = JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json' };
  if (signed) headers['paddle-signature'] = sign(rawBody);
  const res = await webhook.POST(new Request('https://preview.example.test/api/billing/webhook', {
    method: 'POST',
    headers,
    body: rawBody,
  }));
  return { status: res.status, body: await res.json() };
}

function paidEvent({ eventId, eventType = 'transaction.paid', transactionId = 'txn_single_pass_1', custom = {}, customerId = null, status = 'paid' }) {
  return {
    event_id: eventId,
    event_type: eventType,
    data: {
      id: transactionId,
      status,
      customer_id: customerId,
      custom_data: custom,
      items: [{ price: { id: PRICE_ID } }],
    },
  };
}

async function postCheckout({ body, token } = {}) {
  const headers = { 'Content-Type': 'application/json', host: 'preview.example.test' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await checkout.POST(new Request('https://preview.example.test/api/billing/checkout', {
    method: 'POST',
    headers,
    // The checkout endpoint now requires explicit policy acceptance (see preview-fixes tests).
    body: JSON.stringify({ consent: ACCEPTED_CONSENT, ...(body || {}) }),
  }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  store = createStore();
  globalThis.fetch = mockFetch;
});

describe('buyer lookup', () => {
  test('resolves an authenticated buyer from Supabase Auth by exact email', async () => {
    const userId = await fulfill.findUserIdByEmail('Buyer@example.test');
    assert.equal(userId, AUTH_USER.id);
    assert.equal(store.requests.some((req) => req.href.includes('/rest/v1/profiles') && req.href.includes('email')), false);
    assert.equal(store.requests.some((req) => req.path === '/auth/v1/admin/users' && req.search.includes('filter=')), true);
  });

  test('does not accept a substring Auth filter hit as the buyer', async () => {
    store.users = [{ id: OTHER_USER.id, email: 'joann@example.test' }];
    const userId = await fulfill.findUserIdByEmail('ann@example.test');
    assert.equal(userId, null);
  });

  test('paginates Auth users when the filter page is full and has no exact match', async () => {
    store.filterPageFull = true;
    store.users = [
      ...Array.from({ length: 200 }, (_, i) => ({
        id: `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`,
        email: `decoy-${i}@example.test`,
      })),
      AUTH_USER,
    ];
    const userId = await fulfill.findUserIdByEmail(AUTH_USER.email);
    assert.equal(userId, AUTH_USER.id);
  });

  test('returns null for a guest email with no account', async () => {
    const userId = await fulfill.findUserIdByEmail(GUEST_EMAIL);
    assert.equal(userId, null);
  });

  test('rejects an ambiguous Auth email match', async () => {
    store.users = [
      AUTH_USER,
      { id: OTHER_USER.id, email: AUTH_USER.email },
    ];
    await assert.rejects(() => fulfill.findUserIdByEmail(AUTH_USER.email), /ambiguous auth email lookup/);
  });

  test('loads the profile through profiles.user_id', async () => {
    const profile = await fulfill.findProfileByUserId(AUTH_USER.id);
    assert.equal(profile.userId, AUTH_USER.id);
    assert.equal(store.requests.some((req) => req.path === '/rest/v1/profiles' && req.search.includes('user_id=eq.')), true);
    assert.equal(store.requests.some((req) => req.href.includes('email=eq')), false);
  });

  test('returns null when the Auth user has no profile row', async () => {
    store.profiles = [];
    const profile = await fulfill.findProfileByUserId(AUTH_USER.id);
    assert.equal(profile, null);
  });
});

describe('checkout identity', () => {
  test('writes the validated session user into custom_data', async () => {
    const result = await postCheckout({
      token: 'valid-session',
      body: {
        planId: 'single_pass',
        billingCycle: 'once',
        userId: OTHER_USER.id,
        email: OTHER_USER.email,
      },
    });
    assert.equal(result.status, 200);
    assert.equal(store.paddleCheckout.custom_data.user_id, AUTH_USER.id);
    assert.equal(store.paddleCheckout.custom_data.email, AUTH_USER.email);
    assert.equal(store.paddleCheckout.custom_data.plan_id, 'single_pass');
    assert.equal(store.paddleCheckout.custom_data.billing_cycle, 'once');
  });

  test('does not trust a client-supplied user id or email for guest checkout', async () => {
    const result = await postCheckout({
      body: {
        planId: 'single_pass',
        userId: AUTH_USER.id,
        email: GUEST_EMAIL,
        guestId: 'guest_abc',
      },
    });
    assert.equal(result.status, 200);
    assert.equal(store.paddleCheckout.custom_data.user_id, undefined);
    assert.equal(store.paddleCheckout.custom_data.guest_id, 'guest_abc');
    assert.equal(store.paddleCheckout.custom_data.email, undefined);
    assert.equal(store.paddleCheckout.custom_data.plan_id, 'single_pass');
  });

  test('rejects an invalid session token instead of falling through to guest checkout', async () => {
    const result = await postCheckout({
      token: 'forged-session',
      body: { planId: 'single_pass', userId: AUTH_USER.id, guestId: 'guest_forged' },
    });
    assert.equal(result.status, 401);
    assert.equal(store.paddleCheckout, null);
  });
});

describe('single pass webhook fulfillment', () => {
  test('grants Single Pass to an authenticated buyer from custom_data.user_id', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_auth_paid',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    }));
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_granted');
    assert.equal(store.grantCalls, 1);
    assert.equal(store.grants[0].claimed_by, AUTH_USER.id);
    assert.equal(store.billingEvents[0].user_id, AUTH_USER.id);
    assert.equal(store.upgrades.length, 0);
    assert.equal(store.requests.some((req) => req.path === '/rest/v1/profiles' && req.search.includes(`user_id=eq.${AUTH_USER.id}`)), true);
    assert.equal(store.requests.some((req) => req.path === '/rest/v1/rpc/grant_single_pass'), true);
  });

  test('resolves a guest checkout from custom_data email without a Paddle customer lookup', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_guest_custom_email',
      custom: { plan_id: 'single_pass', guest_id: 'guest_abc', email: AUTH_USER.email },
    }));
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_granted');
    assert.equal(store.grantCalls, 1);
    assert.equal(store.grants[0].claimed_by, AUTH_USER.id);
    assert.equal(store.requests.some((req) => req.path.startsWith('/customers/')), false);
  });

  test('resolves a signed-in buyer from the Paddle customer email when custom_data has no user id', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_email_paid',
      custom: { plan_id: 'single_pass' },
      customerId: 'ctm_auth',
    }));
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_granted');
    assert.equal(store.grantCalls, 1);
    assert.equal(store.grants[0].claimed_by, AUTH_USER.id);
    assert.equal(store.requests.some((req) => req.href.includes('/rest/v1/profiles') && /email=eq/.test(req.href)), false);
  });

  test('queues guest checkout without granting credits', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_guest_paid',
      custom: { plan_id: 'single_pass', guest_id: 'guest_abc' },
      customerId: 'ctm_guest',
    }));
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'single_pass_queued');
    assert.equal(store.billingEvents[0].user_id, null);
    assert.equal(store.grantCalls, 0);
    assert.equal(store.grants.length, 1);
    assert.equal(store.grants[0].email, GUEST_EMAIL);
    assert.equal(store.grants[0].claimed_at, null);
    assert.equal(store.upgrades.length, 1);
    assert.equal(store.upgrades[0].plan, 'single_pass');
    assert.equal(store.upgrades[0].sale_id, 'txn_single_pass_1');
  });

  test('returns 500 when the resolved buyer has no profile', async () => {
    store.profiles = [];
    const result = await postWebhook(paidEvent({
      eventId: 'evt_missing_profile',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    }));
    assert.equal(result.status, 500);
    assert.equal(store.grantCalls, 0);
    assert.equal(store.billingEvents.length, 0);
  });

  test('returns 500 when the buyer cannot be resolved', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_missing_buyer',
      custom: { plan_id: 'single_pass' },
    }));
    assert.equal(result.status, 500);
    assert.equal(store.grantCalls, 0);
    assert.equal(store.grants.length, 0);
    assert.equal(store.billingEvents.length, 0);
  });

  test('does not grant a second credit for a duplicate event id', async () => {
    const payload = paidEvent({
      eventId: 'evt_dup_paid',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    });
    const first = await postWebhook(payload);
    const second = await postWebhook(payload);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true);
    assert.equal(store.grantCalls, 1);
  });

  test('transaction.paid and transaction.completed cannot grant duplicate credits', async () => {
    const paid = await postWebhook(paidEvent({
      eventId: 'evt_paid_once',
      eventType: 'transaction.paid',
      status: 'paid',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    }));
    const completed = await postWebhook(paidEvent({
      eventId: 'evt_completed_once',
      eventType: 'transaction.completed',
      status: 'completed',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    }));
    assert.equal(paid.status, 200);
    assert.equal(paid.body.action, 'single_pass_granted');
    assert.equal(completed.status, 200);
    assert.equal(completed.body.action, 'single_pass_already_granted');
    assert.equal(store.grantCalls, 1);
    assert.equal(store.grants.length, 1);
  });
});

describe('existing billing regressions', () => {
  test('rejects an unsigned webhook', async () => {
    const result = await postWebhook(paidEvent({ eventId: 'evt_unsigned' }), { signed: false });
    assert.equal(result.status, 401);
    assert.equal(store.grantCalls, 0);
  });

  test('ignores an unpaid transaction without writing a grant', async () => {
    const result = await postWebhook(paidEvent({
      eventId: 'evt_unpaid',
      status: 'ready',
      custom: { plan_id: 'single_pass', user_id: AUTH_USER.id, email: AUTH_USER.email },
    }));
    assert.equal(result.status, 200);
    assert.equal(result.body.ignored, 'transaction_not_paid');
    assert.equal(store.grantCalls, 0);
  });

  test('source no longer queries profiles by email', () => {
    const source = readFileSync(join(ROOT, 'server/_lib/billingFulfill.ts'), 'utf8');
    assert.equal(source.includes("email: `eq."), false);
    assert.equal(source.includes('profile email lookup failed'), false);
    assert.match(source, /\/auth\/v1\/admin\/users/);
  });
});
