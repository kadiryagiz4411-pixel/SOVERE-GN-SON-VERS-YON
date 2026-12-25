/**
 * Paddle webhook (raw-body signature, the six supported events, unknown events, idempotency, ordering),
 * the central paid-access rule, and the authenticated customer portal.
 *
 * ALL Paddle and Supabase HTTP is MOCKED and the RPC semantics are emulated in memory
 * (tests/helpers/paddleDbMock.mjs). These are handler-level tests: they are NOT Paddle Sandbox/Live deliveries and
 * NOT Supabase tests. The SQL itself is exercised by supabase/migration-drafts/isolated-db/real-postgres.
 *
 * The Paddle signature is verified by the official SDK (paddle.webhooks.unmarshal, server/_lib/paddleWebhookVerify.ts)
 * over the raw text with PADDLE_WEBHOOK_SECRET.
 */
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = 'https://sandbox.supabase.test';
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const OTHER = { id: '22222222-2222-4222-8222-222222222222', email: 'other@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const SECRET = 'pdl_ntfset_current_secret';
const API_KEY = 'paddle-test-key-must-never-leak';
const PRICES = {
  single_pass: 'pri_01ma0y7yn02h9sg26m9180nnb8',
  pro_monthly: 'pri_01ma0xb9nv65af9vt3zjkvba59',
};

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.PADDLE_API_KEY = API_KEY;
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICES.single_pass;
process.env.PADDLE_PRICE_PRO_MONTHLY = PRICES.pro_monthly;
delete process.env.VERCEL_ENV;
delete process.env.VITE_PADDLE_ENV;
delete process.env.PADDLE_ENVIRONMENT;

const webhook = (await import('../server/billing/webhook.ts')).default;
const portal = (await import('../server/billing/portal.ts')).default;
const serverPolicy = await import('../server/_lib/subscriptionPolicy.ts');
const edgePolicy = await import('../supabase/functions/_shared/subscriptionPolicy.ts');
const clientPolicy = await import('../src/lib/subscriptionStatus.ts');
const { emulateApply, emulateSetState, emulateRevoke, emulateRestore } = await import('./helpers/paddleDbMock.mjs');

const V1 = '2026-12-01T10:00:00.000000Z';
const V2 = '2026-12-01T11:00:00.000000Z';
const V3 = '2026-12-01T12:00:00.000000Z';
const PERIOD_A = '2026-12-01T00:00:00Z';

const json = (body, status = 200) => new Response(body === undefined ? '' : JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

const freshProfile = (overrides = {}) => ({
  id: USER.id, user_id: USER.id, plan_type: 'FREE', subscription_plan: 'basic', subscription_tier: 'free',
  subscription_status: 'active', remaining_credits: 50, credits_remaining: 50, credits_balance: 50,
  monthly_credit_limit: 50, single_pass_credits: 0, paddle_customer_id: null, paddle_subscription_id: null,
  appsumo_tier: 0, appsumo_plan: 'none', appsumo_codes_count: 0, b2b_access: false, b2b_subscription_status: 'none',
  ...overrides,
});

let store;
const createStore = () => ({
  users: [USER, OTHER],
  profiles: [freshProfile()],
  billingEvents: [], upgrades: [], grants: [], fulfillmentKeys: [],
  subscriptions: {}, subscriptionQueue: {}, transactions: {}, adjustments: [],
  customers: { ctm_user: { id: 'ctm_user', email: USER.email, status: 'active' } },
  calls: [], writes: [], beforeApply: null,
});

const allocate = ({ already, paused }) => (paused || already
  ? { reason: 'duplicate', monthlyCreditLimit: 2500, remainingCredits: 0 }
  : { reason: 'monthly_renewal', monthlyCreditLimit: 2500, remainingCredits: 2500 });

async function mockFetch(input, init = {}) {
  const url = new URL(String(input), SUPABASE);
  const method = String(init.method || 'GET').toUpperCase();
  store.calls.push(`${method} ${url.hostname}${url.pathname}`);
  if (url.origin === SUPABASE && method !== 'GET') store.writes.push(`${method} ${url.pathname}`);

  if (url.origin === SUPABASE && url.pathname.startsWith('/auth/v1/admin/users/')) {
    const id = decodeURIComponent(url.pathname.slice('/auth/v1/admin/users/'.length));
    const user = store.users.find((row) => row.id === id);
    return user ? json(user) : json({ error: 'not found' }, 404);
  }
  if (url.origin === SUPABASE && url.pathname === '/auth/v1/admin/users') {
    const filter = (url.searchParams.get('filter') || '').toLowerCase();
    return json({ users: store.users.filter((user) => !filter || String(user.email).toLowerCase().includes(filter)) });
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/profiles' && method === 'GET') {
    const eq = (key) => (url.searchParams.get(key) || '').replace(/^eq\./, '');
    const or = url.searchParams.get('or') || '';
    const rows = store.profiles.filter((row) => {
      if (or && !or.includes(`id.eq.${row.id}`) && !or.includes(`user_id.eq.${row.user_id}`)) return false;
      if (eq('user_id') && row.user_id !== eq('user_id')) return false;
      if (eq('paddle_subscription_id') && row.paddle_subscription_id !== eq('paddle_subscription_id')) return false;
      if (eq('paddle_customer_id') && row.paddle_customer_id !== eq('paddle_customer_id')) return false;
      return true;
    });
    if (store.profileLookupStatus) return json({ message: 'boom' }, store.profileLookupStatus);
    return json(rows.map((row) => ({ ...row })));
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/billing_events') {
    if (method === 'GET') {
      const eventId = (url.searchParams.get('event_id') || '').replace(/^eq\./, '');
      return json(store.billingEvents.filter((row) => row.event_id === eventId));
    }
    const body = JSON.parse(String(init.body || '{}'));
    if (store.billingEvents.some((row) => row.event_id === body.event_id)) return json({ code: '23505' }, 409);
    store.billingEvents.push(body);
    return json(undefined, 201);
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/pending_upgrades') {
    if (method === 'GET') return json([]);
    return json(method === 'PATCH' ? [] : undefined, method === 'PATCH' ? 200 : 201);
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/pending_pass_grants') {
    if (method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      if (!store.grants.some((row) => row.event_id === body.event_id)) {
        store.grants.push({ id: `g_${store.grants.length + 1}`, claimed_at: null, ...body });
      }
      return json(undefined, 201);
    }
    const eventId = (url.searchParams.get('event_id') || '').replace(/^eq\./, '');
    const row = store.grants.find((grant) => grant.event_id === eventId);
    if (!row) return json([]);
    if (url.searchParams.get('claimed_at') === 'is.null' && row.claimed_at) return json([]);
    Object.assign(row, JSON.parse(String(init.body || '{}')));
    return json([{ id: row.id }]);
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/grant_single_pass') {
    const body = JSON.parse(String(init.body || '{}'));
    const key = `single_pass:${body.event_id_input}`;
    const profile = store.profiles[0];
    if (!store.fulfillmentKeys.includes(key)) {
      store.fulfillmentKeys.push(key);
      profile.single_pass_credits += 1;
    }
    return json(profile.single_pass_credits);
  }
  if (url.origin === SUPABASE && url.pathname === '/rest/v1/rpc/record_paddle_subscription_details') {
    // Emulates S13: only the current subscription, never an older snapshot, and 404 when the function is not installed.
    if (store.detailsFunctionMissing) return json({ code: 'PGRST202' }, 404);
    if (store.detailsFunctionFails) return json({ message: 'boom' }, 500);
    const body = JSON.parse(String(init.body || '{}'));
    store.detailCalls.push(body);
    const row = store.profiles.find((p) => p.id === body.user_id_input || p.user_id === body.user_id_input);
    if (!row) return json({ code: 'P0002' }, 400);
    if (row.paddle_subscription_id !== body.subscription_id_input) return json({ result: 'not_current_subscription' });
    if (body.version_input && row.paddle_subscription_version && Date.parse(body.version_input) < Date.parse(row.paddle_subscription_version)) {
      return json({ result: 'stale' });
    }
    const action = String(body.scheduled_action_input || '').trim().toLowerCase();
    row.paddle_price_id = body.price_id_input || null;
    row.paddle_product_id = body.product_id_input || null;
    row.paddle_scheduled_change_action = action || null;
    row.paddle_scheduled_change_at = action ? body.scheduled_at_input || null : null;
    return json({ result: 'recorded' });
  }
  if (url.origin === SUPABASE && url.pathname.startsWith('/rest/v1/rpc/')) {
    const rpc = url.pathname.slice('/rest/v1/rpc/'.length);
    const body = JSON.parse(String(init.body || '{}'));
    if (rpc === 'apply_subscription_entitlements' && store.beforeApply) await store.beforeApply(body);
    const out = rpc === 'apply_subscription_entitlements' ? emulateApply(store, body, allocate)
      : rpc === 'set_subscription_state' ? emulateSetState(store, body)
        : rpc === 'revoke_paddle_purchase' ? emulateRevoke(store, body)
          : rpc === 'restore_paddle_purchase' ? emulateRestore(store, body)
            : null;
    if (out) return json(out.json, out.status);
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/subscriptions/')) {
    const id = decodeURIComponent(url.pathname.slice('/subscriptions/'.length));
    if (store.paddleDown) return json({ error: 'down' }, 503);
    const sub = store.subscriptions[id];
    return sub ? json({ data: sub }) : json({ error: 'missing' }, 404);
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/') && url.pathname.endsWith('/portal-sessions')) {
    const customerId = decodeURIComponent(url.pathname.split('/')[2]);
    store.portalRequests.push({ customerId, auth: new Headers(init.headers).get('authorization'), body: JSON.parse(String(init.body || '{}')) });
    if (store.portalStatus) return json({ error: { detail: `secret detail ${API_KEY}` } }, store.portalStatus);
    return json({ data: { urls: { general: { overview: `https://sandbox-customer-portal.paddle.com/cpl_${customerId}` } } } });
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/')) {
    const id = decodeURIComponent(url.pathname.slice('/customers/'.length));
    const customer = store.customers[id];
    return customer ? json({ data: customer }) : json({ error: 'missing' }, 404);
  }
  if (url.origin === SUPABASE && url.pathname === '/auth/v1/user') {
    const token = (new Headers(init.headers).get('authorization') || '').replace(/^Bearer\s+/i, '');
    const user = { tok_user: USER, tok_other: OTHER }[token];
    return user ? json({ id: user.id, email: user.email, email_confirmed_at: user.email_confirmed_at }) : json({ msg: 'invalid' }, 401);
  }
  throw new Error(`unmocked fetch ${method} ${url.href}`);
}

function sign(rawBody, { secret = SECRET, ts = Math.floor(Date.now() / 1000) } = {}) {
  return `ts=${ts};h1=${createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex')}`;
}

async function postRaw(rawBody, signature) {
  const headers = { 'Content-Type': 'application/json' };
  if (signature !== null) headers['paddle-signature'] = signature;
  const res = await webhook.POST(new Request('https://preview.example.test/api/billing/webhook', { method: 'POST', headers, body: rawBody }));
  return { status: res.status, body: await res.json() };
}

let eventCounter = 0;
async function post(type, data, eventId = `evt_${++eventCounter}`) {
  const raw = JSON.stringify({ event_id: eventId, event_type: type, data });
  return postRaw(raw, sign(raw));
}

function sub(id, { status = 'active', updatedAt = V1, periodStart = PERIOD_A, scheduledChange = null } = {}) {
  return {
    id, status, customer_id: 'ctm_user', updated_at: updatedAt,
    custom_data: { user_id: USER.id, email: USER.email, plan_id: 'pro' },
    billing_cycle: { interval: 'month', frequency: 1 },
    current_billing_period: { starts_at: periodStart },
    scheduled_change: scheduledChange,
    items: [{ price: { id: PRICES.pro_monthly, product_id: 'pro_01pro' } }],
  };
}

const singlePassTxn = (id) => ({
  id, status: 'completed', customer_id: 'ctm_user',
  custom_data: { user_id: USER.id, email: USER.email, plan_id: 'single_pass' },
  items: [{ price: { id: PRICES.single_pass } }],
});

const profile = () => store.profiles[0];

beforeEach(() => {
  store = createStore();
  store.portalRequests = [];
  store.detailCalls = [];
  globalThis.fetch = mockFetch;
});

// ─── 1. Signature on the raw body ────────────────────────────────────────────

describe('webhook signature (raw body, PADDLE_WEBHOOK_SECRET only)', () => {
  const rawWithQuirks = '{ "event_id": "evt_raw",\n  "event_type": "customer.created",  "data": { "id": "ctm_user", "note": "é ü 日本 \\u00e9" } }';

  test('a valid signature over the exact raw bytes is accepted, odd whitespace and unicode included', async () => {
    const res = await postRaw(rawWithQuirks, sign(rawWithQuirks));
    assert.equal(res.status, 200);
    assert.equal(res.body.received, true);
  });

  test('a signature computed over re-serialised JSON does NOT verify the raw body (the raw text is what is signed)', async () => {
    const reserialised = JSON.stringify(JSON.parse(rawWithQuirks));
    assert.notEqual(reserialised, rawWithQuirks);
    const res = await postRaw(rawWithQuirks, sign(reserialised));
    assert.equal(res.status, 401);
    assert.deepEqual(store.calls, []);
  });

  test('an invalid, missing or malformed signature is refused with a non-2xx before any database or Paddle call', async () => {
    const raw = JSON.stringify({ event_id: 'evt_bad', event_type: 'customer.created', data: { id: 'ctm_user' } });
    for (const header of [null, '', 'garbage', `ts=${Math.floor(Date.now() / 1000)};h1=deadbeef`, sign(raw, { secret: 'whsec_wrong' })]) {
      const res = await postRaw(raw, header);
      assert.ok(res.status >= 400 && res.status < 500, String(header));
      assert.equal(res.status, 401);
    }
    assert.deepEqual(store.calls, []);
  });

  test('the Paddle API key is never accepted as the signing secret', async () => {
    const raw = JSON.stringify({ event_id: 'evt_key', event_type: 'customer.created', data: { id: 'ctm_user' } });
    const res = await postRaw(raw, sign(raw, { secret: API_KEY }));
    assert.equal(res.status, 401);
    assert.deepEqual(store.calls, []);
  });

  test('the handler reads the body once as text and verifies before parsing (source check)', () => {
    const source = readFileSync(join(ROOT, 'server/billing/webhook.ts'), 'utf8');
    assert.match(source, /const rawBody = await req\.text\(\)/);
    assert.match(source, /unmarshalPaddleWebhook\(rawBody, secret, signature\)/);
    assert.doesNotMatch(source, /JSON\.parse\(rawBody\)/);
    assert.match(source, /paddleWebhookSecret\(\)/);
    assert.doesNotMatch(source, /paddleApiKey\(\)/);
  });
});

// ─── 2. The six supported events and unknown events ──────────────────────────

describe('the six supported event types', () => {
  test('subscription.created applies the plan once', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    const res = await post('subscription.created', { id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(profile().subscription_status, 'active');
    assert.equal(profile().paddle_subscription_id, 'sub_1');
    assert.equal(profile().paddle_customer_id, 'ctm_user');
  });

  test('subscription.updated with a scheduled cancellation keeps paid access (status stays active)', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V2, scheduledChange: { action: 'cancel', effective_at: '2027-01-01T00:00:00Z' } });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.scheduledChange, 'cancel');
    assert.equal(profile().subscription_status, 'active');
    assert.equal(serverPolicy.grantsPaidAccess(profile().subscription_status), true);
  });

  test('subscription.canceled ends paid access', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    const res = await post('subscription.canceled', { id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(serverPolicy.grantsPaidAccess(profile().subscription_status), false);
  });

  test('customer.created and customer.updated are acknowledged and never write profiles', async () => {
    const before = JSON.stringify(store.profiles);
    for (const type of ['customer.created', 'customer.updated']) {
      const res = await post(type, { id: 'ctm_user' });
      assert.equal(res.status, 200, type);
      assert.equal(res.body.action, 'customer_noted', type);
    }
    assert.equal(JSON.stringify(store.profiles), before);
  });

  test('transaction.completed for a Single Pass grants exactly one credit', async () => {
    store.transactions.txn_sp = singlePassTxn('txn_sp');
    const res = await post('transaction.completed', singlePassTxn('txn_sp'));
    assert.equal(res.status, 200);
    assert.match(String(res.body.action), /^single_pass_/);
    assert.equal(profile().single_pass_credits, 1);
  });

  test('transaction.completed for a subscription transaction fulfils through the subscription (credits once)', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    const res = await post('transaction.completed', { id: 'txn_1', status: 'completed', subscription_id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(profile().remaining_credits, 2500);
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('sub:sub_1')).length, 1);
  });

  test('a transaction that is not completed changes nothing', async () => {
    const res = await post('transaction.completed', { ...singlePassTxn('txn_draft'), status: 'ready' });
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, 'transaction_not_paid');
    assert.equal(profile().single_pass_credits, 0);
  });
});

describe('unknown event types', () => {
  test('a verified but unsupported event is acknowledged (200) and writes nothing', async () => {
    const before = JSON.stringify(store.profiles);
    const res = await post('product.updated', { id: 'pro_x', name: 'Whatever' });
    assert.equal(res.status, 200);
    assert.equal(res.body.received, true);
    assert.equal(res.body.ignored, 'product.updated');
    assert.equal(JSON.stringify(store.profiles), before);
    assert.deepEqual(store.billingEvents, []);
    assert.deepEqual(store.writes, []);
    assert.equal(store.calls.some((call) => call.includes('paddle.com')), false);
  });

  test('an unsigned unknown event is still refused', async () => {
    const raw = JSON.stringify({ event_id: 'evt_u', event_type: 'product.updated', data: {} });
    assert.equal((await postRaw(raw, null)).status, 401);
  });
});

// ─── 3. Idempotency, ordering and retries ────────────────────────────────────

describe('idempotency, ordering and retry', () => {
  test('the same Paddle event delivered twice is processed once', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    const first = await post('subscription.created', { id: 'sub_1' }, 'evt_same');
    const second = await post('subscription.created', { id: 'sub_1' }, 'evt_same');
    assert.equal(first.body.action, 'subscription_applied');
    assert.equal(second.body.duplicate, true);
    assert.equal(store.billingEvents.filter((row) => row.event_id === 'evt_same').length, 1);
    assert.equal(profile().remaining_credits, 2500);
  });

  test('a Single Pass transaction delivered under two different event ids is granted once', async () => {
    store.transactions.txn_sp = singlePassTxn('txn_sp');
    await post('transaction.completed', singlePassTxn('txn_sp'), 'evt_a');
    await post('transaction.completed', singlePassTxn('txn_sp'), 'evt_b');
    await post('transaction.completed', singlePassTxn('txn_sp'), 'evt_a');
    assert.equal(profile().single_pass_credits, 1);
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('single_pass:')).length, 1);
  });

  test('a subscription period fulfilled by subscription.created, transaction.completed and subscription.updated is granted once', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' });
    await post('transaction.completed', { id: 'txn_1', status: 'completed', subscription_id: 'sub_1' });
    await post('subscription.updated', { id: 'sub_1' });
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('sub:sub_1')).length, 1);
    assert.equal(profile().remaining_credits, 2500);
  });

  test('out of order: an older subscription.updated cannot overwrite a newer cancellation', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    await post('subscription.canceled', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V2 });
    const late = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(late.status, 200);
    assert.equal(late.body.action, 'stale_ignored');
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(profile().paddle_subscription_version, V3);
  });

  test('a processing failure answers 500, records nothing, and the retry succeeds', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    store.paddleDown = true;
    const failed = await post('subscription.updated', { id: 'sub_1' }, 'evt_retry');
    assert.equal(failed.status, 500);
    assert.deepEqual(store.billingEvents, []);
    assert.equal(profile().subscription_status, 'active');
    assert.equal(profile().plan_type, 'FREE');

    store.paddleDown = false;
    const retried = await post('subscription.updated', { id: 'sub_1' }, 'evt_retry');
    assert.equal(retried.status, 200);
    assert.equal(retried.body.action, 'subscription_applied');
    assert.equal(store.billingEvents.length, 1);
  });
});

// ─── 4. Central access rule ──────────────────────────────────────────────────

describe('grantsPaidAccess (server, Edge and browser copies agree)', () => {
  const NOW = Date.parse('2026-12-20T12:00:00Z');
  const daysAgo = (days) => new Date(NOW - days * 86400000).toISOString();
  const cases = [
    ['active', undefined, true],
    ['trialing', undefined, true],
    ['canceled', undefined, false],
    ['unpaid', undefined, false],
    ['expired', undefined, false],
    ['paused', undefined, false],
    ['past_due', daysAgo(0), true],
    ['past_due', daysAgo(6.99), true],
    ['past_due', daysAgo(7), false],
    ['past_due', daysAgo(30), false],
    ['past_due', undefined, false],
  ];
  for (const [status, since, expected] of cases) {
    test(`${status}${since ? ` (since ${since.slice(0, 10)})` : ''} -> ${expected ? 'access' : 'no access'}`, () => {
      for (const copy of [serverPolicy, edgePolicy, clientPolicy]) assert.equal(copy.grantsPaidAccess(status, since, NOW), expected);
    });
  }

  test('a scheduled cancellation or pause alone does not revoke access: only the real status counts', () => {
    // Paddle reports a scheduled cancellation as status "active" + scheduled_change; the helper only sees the status.
    assert.equal(serverPolicy.grantsPaidAccess('active', null, NOW), true);
    assert.equal(serverPolicy.grantsPaidAccess('active', daysAgo(400), NOW), true);
  });
});

// ─── 5. Customer portal ──────────────────────────────────────────────────────

const callPortal = (headers = {}, body) => portal.POST(new Request('https://preview.example.test/api/billing/portal', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}));
const paddleCalls = () => store.calls.filter((call) => call.includes('paddle.com'));
const profileCalls = () => store.calls.filter((call) => call.includes('/rest/v1/profiles'));

describe('authenticated customer portal', () => {
  beforeEach(() => {
    store.profiles = [
      freshProfile({ paddle_customer_id: 'ctm_user', paddle_subscription_id: 'sub_1' }),
      freshProfile({ id: OTHER.id, user_id: OTHER.id, paddle_customer_id: 'ctm_other', paddle_subscription_id: 'sub_other' }),
    ];
  });

  test('without a session: 401, and neither the database nor Paddle is touched', async () => {
    const res = await callPortal({}, { customerId: 'ctm_other' });
    assert.equal(res.status, 401);
    assert.deepEqual(paddleCalls(), []);
    assert.deepEqual(profileCalls(), []);
  });

  test('an invalid session token: 401, no customer lookup, no Paddle call', async () => {
    const res = await callPortal({ Authorization: 'Bearer tok_forged' });
    assert.equal(res.status, 401);
    assert.deepEqual(paddleCalls(), []);
    assert.deepEqual(profileCalls(), []);
  });

  test('an unconfirmed session cannot open the billing portal', async () => {
    const saved = USER.email_confirmed_at;
    USER.email_confirmed_at = null;
    try {
      const res = await callPortal({ Authorization: 'Bearer tok_user' });
      assert.equal(res.status, 403);
      assert.equal((await res.json()).code, 'email_unconfirmed');
      assert.deepEqual(paddleCalls(), []);
      assert.deepEqual(profileCalls(), []);
    } finally {
      USER.email_confirmed_at = saved;
    }
  });

  test('the session is verified before server configuration beyond what verification needs is inspected', async () => {
    const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      const anonymous = await callPortal({});
      assert.equal(anonymous.status, 401);
      const signedIn = await callPortal({ Authorization: 'Bearer tok_user' });
      assert.equal(signedIn.status, 503);
      assert.deepEqual((await signedIn.json()).missing, ['SUPABASE_SERVICE_ROLE_KEY']);
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = saved;
    }
  });

  test('the Paddle customer is resolved server-side; a customer id sent by the browser is ignored', async () => {
    const res = await callPortal({ Authorization: 'Bearer tok_user' }, { customerId: 'ctm_other', customer_id: 'ctm_other', subscriptionId: 'sub_other' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.provider, 'paddle');
    assert.match(body.portalUrl, /^https:\/\/sandbox-customer-portal\.paddle\.com\/cpl_ctm_user$/);
    assert.equal(store.portalRequests.length, 1);
    assert.equal(store.portalRequests[0].customerId, 'ctm_user');
    assert.deepEqual(store.portalRequests[0].body, { subscription_ids: ['sub_1'] });
  });

  test('another user gets only their own customer, never the first user\'s', async () => {
    const res = await callPortal({ Authorization: 'Bearer tok_other' }, { customerId: 'ctm_user' });
    assert.equal(res.status, 200);
    assert.equal(store.portalRequests[0].customerId, 'ctm_other');
  });

  test('the server-side Paddle API key authorises the call and never appears in the response', async () => {
    const res = await callPortal({ Authorization: 'Bearer tok_user' });
    const text = await res.text();
    assert.equal(store.portalRequests[0].auth, `Bearer ${API_KEY}`);
    assert.equal(text.includes(API_KEY), false);
    assert.equal(text.includes('service-role-test'), false);
  });

  test('a signed-in user with no Paddle customer gets a clear 409 and Paddle is not called', async () => {
    store.profiles[0].paddle_customer_id = null;
    const res = await callPortal({ Authorization: 'Bearer tok_user' });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /No Paddle customer is linked/);
    assert.deepEqual(paddleCalls(), []);
  });

  test('a Paddle API error is a safe 502 that leaks no upstream detail', async () => {
    store.portalStatus = 500;
    const res = await callPortal({ Authorization: 'Bearer tok_user' });
    assert.equal(res.status, 502);
    const text = await res.text();
    assert.equal(text.includes(API_KEY), false);
    assert.equal(text.includes('secret detail'), false);
  });

  test('a failed profile lookup is a 502, not "no customer"', async () => {
    store.profileLookupStatus = 500;
    const res = await callPortal({ Authorization: 'Bearer tok_user' });
    assert.equal(res.status, 502);
    assert.deepEqual(paddleCalls(), []);
  });

  test('Paddle not configured: 503 for a signed-in user, with no Paddle call', async () => {
    const saved = process.env.PADDLE_API_KEY;
    delete process.env.PADDLE_API_KEY;
    try {
      const res = await callPortal({ Authorization: 'Bearer tok_user' });
      assert.equal(res.status, 503);
      assert.deepEqual(paddleCalls(), []);
    } finally {
      process.env.PADDLE_API_KEY = saved;
    }
  });

  test('only POST is served', async () => {
    const res = await portal.GET(new Request('https://preview.example.test/api/billing/portal'));
    assert.equal(res.status, 405);
  });

  test('the account page opens the portal through the authenticated route (source check)', () => {
    const hook = readFileSync(join(ROOT, 'src/hooks/useSubscription.ts'), 'utf8');
    assert.match(hook, /fetch\('\/api\/billing\/portal'/);
    assert.match(hook, /Authorization/);
    assert.doesNotMatch(hook, /customer_?id/i);
    const page = readFileSync(join(ROOT, 'src/pages/Billing.tsx'), 'utf8');
    assert.match(page, /subscription\.openPortal\(\)/);
  });
});

// ─── 6. Verification through the official SDK (paddle.webhooks.unmarshal) ────

const { unmarshalPaddleWebhook } = await import('../server/_lib/paddleWebhookVerify.ts');

const fullSubscriptionEvent = (overrides = {}) => JSON.stringify({
  event_id: 'evt_full',
  event_type: 'subscription.created',
  occurred_at: '2026-12-01T10:00:00.000000Z',
  notification_id: 'ntf_1',
  data: {
    id: 'sub_full', status: 'active', customer_id: 'ctm_user', address_id: 'add_1', business_id: null, currency_code: 'USD',
    created_at: V1, updated_at: V1, started_at: V1, first_billed_at: V1, next_billed_at: '2027-01-01T00:00:00Z', paused_at: null,
    canceled_at: null, collection_mode: 'automatic', billing_details: null, current_billing_period: { starts_at: PERIOD_A, ends_at: '2027-01-01T00:00:00Z' },
    billing_cycle: { interval: 'month', frequency: 1 }, scheduled_change: null, items: [{ status: 'active', quantity: 1, recurring: true, created_at: V1, updated_at: V1,
      previously_billed_at: V1, next_billed_at: '2027-01-01T00:00:00Z', trial_dates: null, price: { id: PRICES.pro_monthly, product_id: 'pro_01pro' } }],
    custom_data: { user_id: USER.id }, management_urls: null, discount: null, import_meta: null,
    ...overrides,
  },
});

describe('webhook verification goes through the official Paddle SDK', () => {
  const header = (raw, { secret = SECRET, ts = Math.floor(Date.now() / 1000) } = {}) => sign(raw, { secret, ts });

  test('a valid signature over a full subscription payload is accepted and typed by the SDK', async () => {
    const raw = fullSubscriptionEvent();
    const out = await unmarshalPaddleWebhook(raw, SECRET, header(raw));
    assert.equal(out.ok, true);
    assert.equal(out.eventId, 'evt_full');
    assert.equal(out.eventType, 'subscription.created');
    assert.equal(out.payload.data.id, 'sub_full');
    assert.equal(out.payload.data.custom_data.user_id, USER.id, 'handlers still see the raw snake_case payload');
  });

  test('the same notification through the handler is processed', async () => {
    store.subscriptions.sub_full = sub('sub_full');
    const raw = fullSubscriptionEvent();
    const res = await postRaw(raw, header(raw));
    assert.equal(res.status, 200);
    assert.equal(res.body.action, 'subscription_applied');
  });

  test('a payload the SDK cannot turn into a typed entity is still accepted when the signature is valid', async () => {
    const raw = JSON.stringify({ event_id: 'evt_min', event_type: 'subscription.updated', data: { id: 'sub_1' } });
    const out = await unmarshalPaddleWebhook(raw, SECRET, header(raw));
    assert.equal(out.ok, true);
    assert.equal(out.eventType, 'subscription.updated');
  });

  test('wrong secret, the API key as secret, a tampered body and a missing header are all refused', async () => {
    const raw = fullSubscriptionEvent();
    for (const bad of [header(raw, { secret: 'whsec_wrong' }), header(raw, { secret: API_KEY }), '', 'ts=abc;h1=', 'h1=deadbeef', `ts=${Math.floor(Date.now() / 1000)}`]) {
      assert.deepEqual(await unmarshalPaddleWebhook(raw, SECRET, bad), { ok: false, reason: 'invalid_signature' }, bad);
    }
    assert.deepEqual(await unmarshalPaddleWebhook(raw.replace('sub_full', 'sub_evil'), SECRET, header(raw)), { ok: false, reason: 'invalid_signature' });
    assert.deepEqual(await unmarshalPaddleWebhook(raw, '', header(raw)), { ok: false, reason: 'invalid_signature' });
    assert.deepEqual(await unmarshalPaddleWebhook('', SECRET, header(raw)), { ok: false, reason: 'invalid_signature' });
  });

  test('a signature over bytes that differ from the raw body (re-serialised JSON) is refused', async () => {
    const raw = `{"event_id": "evt_ws",  "event_type": "customer.created", "data": {"id": "ctm_user"}}`;
    const compact = JSON.stringify(JSON.parse(raw));
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, header(raw))).ok, true);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, header(compact))).ok, false);
  });

  test('during secret rotation every h1 of the header is tried, in either order', async () => {
    const raw = fullSubscriptionEvent();
    const ts = Math.floor(Date.now() / 1000);
    const h = (secret) => createHmac('sha256', secret).update(`${ts}:${raw}`).digest('hex');
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, `ts=${ts};h1=${h('old')};h1=${h(SECRET)}`)).ok, true);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, `ts=${ts};h1=${h(SECRET)};h1=${h('old')}`)).ok, true);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, `ts=${ts};h1=${h('old')};h1=${h('older')}`)).ok, false);
  });

  test('the SDK timestamp window (5 seconds) applies in both directions', async () => {
    const raw = fullSubscriptionEvent();
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, header(raw, { ts: now - 2 }))).ok, true);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, header(raw, { ts: now - 60 }))).ok, false);
    assert.equal((await unmarshalPaddleWebhook(raw, SECRET, header(raw, { ts: now + 60 }))).ok, false);
  });

  test('a validly signed body that is not JSON is a 400, not a 401 and not processed', async () => {
    const raw = 'this is not json';
    assert.deepEqual(await unmarshalPaddleWebhook(raw, SECRET, header(raw)), { ok: false, reason: 'invalid_json' });
    const res = await postRaw(raw, header(raw));
    assert.equal(res.status, 400);
    assert.deepEqual(store.calls, []);
  });

  test('the SDK is a server-only dependency: declared once, imported only by the verifier, never by browser code', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.match(pkg.dependencies['@paddle/paddle-node-sdk'], /^\^?3\./);
    const verifier = readFileSync(join(ROOT, 'server/_lib/paddleWebhookVerify.ts'), 'utf8');
    assert.match(verifier, /from '@paddle\/paddle-node-sdk'/);
    const verifierCode = verifier.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(verifierCode, /PADDLE_API_KEY|paddleApiKey|env\(/, 'the verifier takes the signing secret as an argument and reads no API key');
    const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
    for (const file of walk('src').filter((f) => /\.(ts|tsx|js|jsx)$/.test(f))) {
      assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /paddle-node-sdk/, file);
    }
    const importers = ['server', 'api', 'supabase/functions'].flatMap((dir) => walk(dir)).filter((f) => /\.(ts|js|mjs)$/.test(f))
      .filter((f) => /paddle-node-sdk/.test(readFileSync(join(ROOT, f), 'utf8')));
    assert.deepEqual(importers, ['server/_lib/paddleWebhookVerify.ts']);
  });
});

// ─── 7. Persisted subscription fields (migration S13) ────────────────────────

describe('subscription price, product and scheduled change are persisted', () => {
  test('subscription.created stores the price id and product id and no scheduled change', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' });
    assert.equal(profile().paddle_price_id, PRICES.pro_monthly);
    assert.equal(profile().paddle_product_id, 'pro_01pro');
    assert.equal(profile().paddle_scheduled_change_action, null);
    assert.equal(profile().paddle_scheduled_change_at, null);
  });

  test('a scheduled cancellation is stored AND access is untouched: status stays active', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' });
    const credits = profile().remaining_credits;
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V2, scheduledChange: { action: 'cancel', effective_at: '2027-01-01T00:00:00Z' } });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(profile().paddle_scheduled_change_action, 'cancel');
    assert.equal(profile().paddle_scheduled_change_at, '2027-01-01T00:00:00Z');
    assert.equal(profile().subscription_status, 'active');
    assert.equal(serverPolicy.grantsPaidAccess(profile().subscription_status), true);
    assert.equal(profile().remaining_credits, credits);
  });

  test('a scheduled pause is stored with its date, and removing the schedule clears it', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { scheduledChange: { action: 'pause', effective_at: '2027-02-01T00:00:00Z', resumes_at: '2027-03-01T00:00:00Z' } });
    await post('subscription.updated', { id: 'sub_1' });
    assert.equal(profile().paddle_scheduled_change_action, 'pause');
    assert.equal(profile().paddle_scheduled_change_at, '2027-02-01T00:00:00Z');
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V2, scheduledChange: null });
    await post('subscription.updated', { id: 'sub_1' });
    assert.equal(profile().paddle_scheduled_change_action, null);
    assert.equal(profile().paddle_scheduled_change_at, null);
    assert.equal(profile().paddle_price_id, PRICES.pro_monthly, 'the price stays');
  });

  test('subscription.canceled keeps the price and product, clears the schedule and ends access', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { scheduledChange: { action: 'cancel', effective_at: '2027-01-01T00:00:00Z' } });
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    await post('subscription.canceled', { id: 'sub_1' });
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(serverPolicy.grantsPaidAccess(profile().subscription_status), false);
    assert.equal(profile().paddle_scheduled_change_action, null);
    assert.equal(profile().paddle_price_id, PRICES.pro_monthly);
    assert.equal(profile().paddle_product_id, 'pro_01pro');
  });

  test('an older snapshot cannot overwrite newer details', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V3, scheduledChange: { action: 'cancel', effective_at: '2027-01-01T00:00:00Z' } });
    await post('subscription.updated', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1, scheduledChange: null });
    await post('subscription.updated', { id: 'sub_1' });
    assert.equal(profile().paddle_scheduled_change_action, 'cancel');
    assert.equal(profile().paddle_subscription_version, V3);
  });

  test('a late event for a replaced subscription writes nothing to the current profile', async () => {
    store.subscriptions.sub_new = sub('sub_new', { updatedAt: V2 });
    await post('subscription.created', { id: 'sub_new' });
    const before = JSON.stringify(profile());
    store.subscriptions.sub_old = sub('sub_old', { status: 'canceled', updatedAt: V3 });
    await post('subscription.canceled', { id: 'sub_old' });
    assert.equal(JSON.stringify(profile()), before);
  });

  test('a duplicate delivery does not write the details again', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    await post('subscription.created', { id: 'sub_1' }, 'evt_dup');
    await post('subscription.created', { id: 'sub_1' }, 'evt_dup');
    assert.equal(store.detailCalls.length, 1);
  });

  test('the Paddle customer and subscription ids come from Paddle and the buyer from the server, never from a client field', async () => {
    store.subscriptions.sub_1 = sub('sub_1');
    const raw = JSON.stringify({ event_id: 'evt_forge', event_type: 'subscription.updated', data: { id: 'sub_1', customer_id: 'ctm_forged', price_id: 'pri_forged', product_id: 'pro_forged' } });
    await postRaw(raw, sign(raw));
    assert.equal(profile().paddle_customer_id, 'ctm_user');
    assert.equal(profile().paddle_price_id, PRICES.pro_monthly);
    assert.equal(profile().paddle_product_id, 'pro_01pro');
  });

  test('before S13 is applied (function missing) the event is still fulfilled, answered 200 and recorded', async () => {
    store.detailsFunctionMissing = true;
    store.subscriptions.sub_1 = sub('sub_1');
    const res = await post('subscription.created', { id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(profile().subscription_status, 'active');
    assert.equal(profile().remaining_credits, 2500);
    assert.equal(store.billingEvents.length, 1);
  });

  test('a failing details write never turns a fulfilled event into a retry', async () => {
    store.detailsFunctionFails = true;
    store.subscriptions.sub_1 = sub('sub_1');
    const res = await post('subscription.created', { id: 'sub_1' });
    assert.equal(res.status, 200);
    assert.equal(profile().remaining_credits, 2500);
  });
});
