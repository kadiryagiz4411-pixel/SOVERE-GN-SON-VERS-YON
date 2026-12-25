/**
 * Paddle fulfillment, phase 2: stale-state protection, pause/resume, refunds and chargebacks,
 * customer events, guest mapping, environment safety and the webhook signature.
 *
 * ALL Paddle and Supabase HTTP is MOCKED and the RPC semantics are emulated in memory
 * (tests/helpers/paddleDbMock.mjs). These are handler-level tests, NOT Paddle Sandbox tests and NOT
 * Supabase Sandbox tests. The SQL itself is exercised by the isolated PGlite scripts in
 * supabase/migration-drafts/isolated-db (also not the Sandbox).
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE = 'https://sandbox.supabase.test';
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const GUEST_EMAIL = 'guest@example.test';
const SECRET = 'pdl_ntfset_current_secret';
const OLD_SECRET = 'pdl_ntfset_previous_secret';
const PRICES = {
  single_pass: 'pri_01ma0y7yn02h9sg26m9180nnb8',
  pro_monthly: 'pri_01ma0xb9nv65af9vt3zjkvba59',
  agency_monthly: 'pri_01ma0y30h3qfqepverwpbnt5aq',
};

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICES.single_pass;
process.env.PADDLE_PRICE_PRO_MONTHLY = PRICES.pro_monthly;
process.env.PADDLE_PRICE_AGENCY_MONTHLY = PRICES.agency_monthly;
delete process.env.VERCEL_ENV;
delete process.env.VITE_PADDLE_ENV;
delete process.env.PADDLE_ENVIRONMENT;

const paddle = await import('../server/_lib/paddle.ts');
const paddleEnv = await import('../server/_lib/paddleEnv.ts');
const planCredits = await import('../server/_lib/planCredits.ts');
const webhook = (await import('../server/billing/webhook.ts')).default;
const clientConfig = await import('../src/lib/paddleClientConfig.ts');
const { emulateApply, emulateSetState, emulateRevoke, emulateRestore } = await import('./helpers/paddleDbMock.mjs');

const V1 = '2026-12-01T10:00:00.000000Z';
const V2 = '2026-12-01T11:00:00.000000Z';
const V3 = '2026-12-01T12:00:00.000000Z';
const PERIOD_A = '2026-12-01T00:00:00Z';
const PERIOD_B = '2027-01-01T00:00:00Z';

const json = (body, status = 200) => new Response(body === undefined ? '' : JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

function freshProfile(overrides = {}) {
  return {
    id: USER.id,
    user_id: USER.id,
    plan_type: 'FREE',
    subscription_plan: 'basic',
    subscription_tier: 'free',
    subscription_status: 'active',
    remaining_credits: 50,
    credits_remaining: 50,
    credits_balance: 50,
    monthly_credit_limit: 50,
    single_pass_credits: 0,
    paddle_customer_id: null,
    paddle_subscription_id: null,
    appsumo_tier: 0,
    appsumo_plan: 'none',
    appsumo_codes_count: 0,
    b2b_access: false,
    b2b_subscription_status: 'none',
    ...overrides,
  };
}

let store;
function createStore() {
  return {
    users: [USER],
    profiles: [freshProfile()],
    billingEvents: [],
    upgrades: [],
    grants: [],
    fulfillmentKeys: [],
    subscriptions: {},
    subscriptionQueue: {},
    transactions: {},
    adjustments: [],
    customers: { ctm_user: { id: 'ctm_user', email: USER.email, status: 'active' } },
    calls: [],
    beforeApply: null,
  };
}

const allocate = ({ already, paused }) => (paused || already
  ? { reason: 'duplicate', monthlyCreditLimit: 2500, remainingCredits: 0 }
  : { reason: 'monthly_renewal', monthlyCreditLimit: 2500, remainingCredits: 2500 });

async function mockFetch(input, init = {}) {
  const url = new URL(String(input), SUPABASE);
  const method = String(init.method || 'GET').toUpperCase();
  store.calls.push(`${method} ${url.hostname}${url.pathname}`);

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
    const rows = store.profiles.filter((row) => {
      if (eq('user_id') && row.user_id !== eq('user_id')) return false;
      if (eq('paddle_subscription_id') && row.paddle_subscription_id !== eq('paddle_subscription_id')) return false;
      if (eq('paddle_customer_id') && row.paddle_customer_id !== eq('paddle_customer_id')) return false;
      return true;
    });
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
    const saleId = (url.searchParams.get('sale_id') || '').replace(/^eq\./, '');
    const id = (url.searchParams.get('id') || '').replace(/^eq\./, '');
    const onlyOpen = url.searchParams.get('processed') === 'eq.false';
    const customerId = (url.searchParams.get('payment_data->>customerId') || '').replace(/^eq\./, '');
    if (method === 'GET') {
      return json(store.upgrades
        .filter((row) => (!saleId || row.sale_id === saleId) && (!onlyOpen || !row.processed))
        .map((row) => ({ id: row.id, payment_data: row.payment_data })));
    }
    if (method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      const hit = store.upgrades.filter((row) => (!id || row.id === id) && (!saleId || row.sale_id === saleId)
        && (!onlyOpen || !row.processed) && (!customerId || row.payment_data?.customerId === customerId));
      for (const row of hit) Object.assign(row, body);
      return json(hit.map((row) => ({ id: row.id })));
    }
    const body = JSON.parse(String(init.body || '{}'));
    store.upgrades.push({ id: `up_${store.upgrades.length + 1}`, processed: false, ...body });
    return json(undefined, 201);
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
    const row = store.grants.find((grant) => grant.event_id === eventId || grant.id === (url.searchParams.get('id') || '').replace(/^eq\./, ''));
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
    const queued = store.subscriptionQueue[id];
    const sub = queued?.length ? queued.shift() : store.subscriptions[id];
    return sub ? json({ data: sub }) : json({ error: 'missing' }, 404);
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname === '/adjustments') {
    const txnId = url.searchParams.get('transaction_id');
    return json({ data: store.adjustments.filter((item) => item.transaction_id === txnId) });
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/transactions/')) {
    const id = decodeURIComponent(url.pathname.slice('/transactions/'.length));
    const txn = store.transactions[id];
    return txn ? json({ data: txn }) : json({ error: 'missing' }, 404);
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/')) {
    const id = decodeURIComponent(url.pathname.slice('/customers/'.length));
    const customer = store.customers[id];
    return customer ? json({ data: customer }) : json({ error: 'missing' }, 404);
  }
  throw new Error(`unmocked fetch ${method} ${url.href}`);
}

function sign(rawBody, { secret = SECRET, ts = Math.floor(Date.now() / 1000), extra = '' } = {}) {
  const h1 = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  return `ts=${ts};h1=${h1}${extra}`;
}

async function postRaw(rawBody, signature) {
  const headers = { 'Content-Type': 'application/json' };
  if (signature !== null) headers['paddle-signature'] = signature;
  const res = await webhook.POST(new Request('https://preview.example.test/api/billing/webhook', {
    method: 'POST',
    headers,
    body: rawBody,
  }));
  return { status: res.status, body: await res.json() };
}

let eventCounter = 0;
async function post(type, data, eventId = `evt_${++eventCounter}`) {
  const raw = JSON.stringify({ event_id: eventId, event_type: type, data });
  return postRaw(raw, sign(raw));
}

function sub(id, { status = 'active', updatedAt = V1, periodStart = PERIOD_A, customer = 'ctm_user', price = PRICES.pro_monthly, scheduledChange = null, custom } = {}) {
  return {
    id,
    status,
    customer_id: customer,
    updated_at: updatedAt,
    custom_data: custom || { user_id: USER.id, email: USER.email, plan_id: 'pro' },
    billing_cycle: { interval: 'month', frequency: 1 },
    current_billing_period: { starts_at: periodStart },
    scheduled_change: scheduledChange,
    items: [{ price: { id: price } }],
  };
}

const profile = () => store.profiles[0];
const grantKeyFor = (subscriptionId, periodStart = PERIOD_A) => planCredits.subscriptionGrantKey({
  subscriptionId, periodStart, plan: 'pro', period: 'monthly',
});

beforeEach(() => {
  store = createStore();
  globalThis.fetch = mockFetch;
});

// ─── Webhook signature (handler level) ───────────────────────────────────────

describe('webhook signature at the handler', () => {
  const body = () => JSON.stringify({ event_id: 'evt_sig', event_type: 'customer.created', data: { id: 'ctm_user' } });

  test('a valid signature is accepted', async () => {
    const raw = body();
    const res = await postRaw(raw, sign(raw));
    assert.equal(res.status, 200);
  });

  test('an invalid signature is rejected before any database or Paddle call', async () => {
    const raw = body();
    const res = await postRaw(raw, sign(raw, { secret: 'pdl_ntfset_wrong' }));
    assert.equal(res.status, 401);
    assert.deepEqual(store.calls, []);
    assert.deepEqual(store.billingEvents, []);
  });

  test('a missing or malformed header is rejected without side effects', async () => {
    const raw = body();
    for (const header of [null, '', 'garbage', 'ts=abc;h1=00', `h1=${'0'.repeat(64)}`, `ts=${Math.floor(Date.now() / 1000)}`]) {
      const res = await postRaw(raw, header);
      assert.equal(res.status, 401, String(header));
    }
    assert.deepEqual(store.calls, []);
  });

  test('a tampered body does not verify', async () => {
    const raw = body();
    const res = await postRaw(raw.replace('ctm_user', 'ctm_other'), sign(raw));
    assert.equal(res.status, 401);
    assert.deepEqual(store.calls, []);
  });

  test('the timestamp window is the SDK\'s (5 seconds) in both directions', async () => {
    // paddle.webhooks.unmarshal rejects a signature whose timestamp is more than 5 seconds from now.
    const raw = body();
    const now = Math.floor(Date.now() / 1000);
    assert.equal((await postRaw(raw, sign(raw, { ts: now - 2 }))).status, 200);
    store = createStore();
    assert.equal((await postRaw(raw, sign(raw, { ts: now - 30 }))).status, 401);
    assert.equal((await postRaw(raw, sign(raw, { ts: now + 30 }))).status, 401);
    assert.deepEqual(store.calls, []);
  });

  test('secret rotation: a header carrying both secrets verifies with the current one', async () => {
    const raw = body();
    const ts = Math.floor(Date.now() / 1000);
    const oldHash = createHmac('sha256', OLD_SECRET).update(`${ts}:${raw}`).digest('hex');
    const res = await postRaw(raw, `${sign(raw, { ts })};h1=${oldHash}`);
    assert.equal(res.status, 200);
    store = createStore();
    const reversed = `ts=${ts};h1=${oldHash};h1=${createHmac('sha256', SECRET).update(`${ts}:${raw}`).digest('hex')}`;
    assert.equal((await postRaw(raw, reversed)).status, 200);
  });

  test('secret rotation: a signature made only with the retired secret is rejected', async () => {
    const raw = body();
    const res = await postRaw(raw, sign(raw, { secret: OLD_SECRET }));
    assert.equal(res.status, 401);
    assert.deepEqual(store.calls, []);
  });

  test('without a configured secret every request is rejected', async () => {
    const previous = process.env.PADDLE_WEBHOOK_SECRET;
    process.env.PADDLE_WEBHOOK_SECRET = '';
    try {
      const raw = body();
      assert.equal((await postRaw(raw, sign(raw))).status, 401);
    } finally {
      process.env.PADDLE_WEBHOOK_SECRET = previous;
    }
    assert.deepEqual(store.calls, []);
  });

  test('verification goes through the SDK on the raw body, trying every h1 of a rotating header (spec check)', () => {
    const src = readFileSync(join(ROOT, 'server/_lib/paddleWebhookVerify.ts'), 'utf8');
    assert.match(src, /webhooks\.unmarshal\(rawBody, signingSecret, candidate\)/);
    assert.match(src, /key === 'h1'/);
    assert.doesNotMatch(src, /createHmac|timingSafeEqual/);
  });
});

// ─── Stale state, ordering, duplicates, simultaneous deliveries ──────────────

describe('stale-state protection (mocked database semantics)', () => {
  test('a newer canceled state is not overwritten by an older active snapshot', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V1 });
    assert.equal((await post('subscription.created', { id: 'sub_1' })).body.action, 'subscription_applied');
    assert.equal(profile().subscription_status, 'active');

    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    assert.equal((await post('subscription.canceled', { id: 'sub_1' })).body.action, 'updated');
    assert.equal(profile().subscription_status, 'canceled');

    // A delayed older snapshot arrives afterwards.
    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V2 });
    const late = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(late.status, 200);
    assert.equal(late.body.action, 'stale_ignored');
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(profile().paddle_subscription_version, V3);
  });

  test('an older past_due or canceled snapshot cannot overwrite a newer active one', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V3 });
    await post('subscription.updated', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'past_due', updatedAt: V1 });
    const res = await post('transaction.payment_failed', { id: 'txn_x', subscription_id: 'sub_1' });
    assert.equal(res.body.action, 'stale');
    assert.equal(profile().subscription_status, 'active');
  });

  test('a duplicate event id is answered without rewriting anything', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    const first = await post('subscription.created', { id: 'sub_1' }, 'evt_dup');
    assert.equal(first.body.action, 'subscription_applied');
    const keysBefore = [...store.fulfillmentKeys];
    const creditsBefore = profile().remaining_credits;

    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    const second = await post('subscription.created', { id: 'sub_1' }, 'evt_dup');
    assert.equal(second.body.duplicate, true);
    assert.equal(profile().subscription_status, 'active');
    assert.deepEqual(store.fulfillmentKeys, keysBefore);
    assert.equal(profile().remaining_credits, creditsBefore);
  });

  test('the same period delivered by different events grants entitlements exactly once', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    await post('transaction.paid', { id: 'txn_1', status: 'paid', subscription_id: 'sub_1' });
    await post('subscription.updated', { id: 'sub_1' });
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('sub:sub_1')).length, 1);
    assert.equal(profile().remaining_credits, 2500);
  });

  test('simulated interleaving: a delayed older apply loses against a newer canceled state', async () => {
    store.profiles[0] = freshProfile({ plan_type: 'pro', subscription_plan: 'pro', subscription_tier: 'pro', paddle_subscription_id: 'sub_1' });
    // Request A reads the OLD active snapshot, request B reads the NEW canceled one.
    store.subscriptionQueue.sub_1 = [sub('sub_1', { status: 'active', updatedAt: V1 }), sub('sub_1', { status: 'canceled', updatedAt: V2 })];
    store.beforeApply = async (body) => {
      if (body.version_input === V1) await new Promise((resolve) => setTimeout(resolve, 40));
    };
    const [a, b] = await Promise.all([
      post('subscription.updated', { id: 'sub_1' }, 'evt_a'),
      post('subscription.canceled', { id: 'sub_1' }, 'evt_b'),
    ]);
    assert.equal(b.body.action, 'updated');
    assert.equal(a.body.action, 'stale_ignored');
    assert.equal(profile().subscription_status, 'canceled');
  });

  test('simulated interleaving: two identical deliveries do not double-grant', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    store.beforeApply = async () => new Promise((resolve) => setTimeout(resolve, 10));
    const [a, b] = await Promise.all([
      post('subscription.created', { id: 'sub_1' }, 'evt_x'),
      post('subscription.updated', { id: 'sub_1' }, 'evt_y'),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('sub:sub_1')).length, 1);
    assert.equal(profile().remaining_credits, 2500);
  });

  test('a late event for a replaced subscription cannot change the current subscription', async () => {
    store.subscriptions.sub_new = sub('sub_new', { updatedAt: V2, periodStart: PERIOD_B });
    await post('subscription.created', { id: 'sub_new' });
    store.subscriptions.sub_old = sub('sub_old', { status: 'canceled', updatedAt: V3 });
    const res = await post('subscription.canceled', { id: 'sub_old' });
    assert.equal(res.body.action, 'not_current_subscription');
    assert.equal(profile().subscription_status, 'active');
    assert.equal(profile().paddle_subscription_id, 'sub_new');
  });

  test('a snapshot without updated_at is refused (cannot be ordered), the event stays retryable', async () => {
    const broken = sub('sub_1');
    delete broken.updated_at;
    store.subscriptions.sub_1 = broken;
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.status, 500);
    assert.deepEqual(store.billingEvents, []);
  });

  test('a scheduled cancellation keeps access until Paddle reports canceled', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1, scheduledChange: { action: 'cancel', effective_at: '2027-01-01T00:00:00Z' } });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(res.body.scheduledChange, 'cancel');
    assert.equal(profile().subscription_status, 'active');
    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V2 });
    await post('subscription.canceled', { id: 'sub_1' });
    assert.equal(profile().subscription_status, 'canceled');
  });

  test('trialing is entitled; past_due follows the lapsed policy', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { status: 'trialing', updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    assert.equal(profile().subscription_status, 'trialing');
    store.subscriptions.sub_1 = sub('sub_1', { status: 'past_due', updatedAt: V2 });
    await post('subscription.past_due', { id: 'sub_1' });
    assert.equal(profile().subscription_status, 'past_due');
  });
});

// ─── Pause and resume ────────────────────────────────────────────────────────

describe('pause and resume', () => {
  test('a Paddle pause, then a Paddle resume, restores access', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'paused', updatedAt: V2 });
    assert.equal((await post('subscription.paused', { id: 'sub_1' })).body.action, 'updated');
    assert.equal(profile().subscription_status, 'paused');
    assert.equal(profile().app_paused, false, 'a Paddle pause is not an app pause');

    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V3 });
    const resumed = await post('subscription.resumed', { id: 'sub_1' });
    assert.equal(resumed.body.action, 'subscription_applied');
    assert.equal(profile().subscription_status, 'active');
  });

  test('an app pause survives a Paddle active re-read', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    Object.assign(profile(), { subscription_status: 'paused', is_account_paused: true, app_paused: true });
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V2 });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.body.action, 'local_pause_preserved');
    assert.equal(profile().subscription_status, 'paused');
  });

  test('a Paddle pause on top of an app pause: the Paddle resume does not lift the app pause', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    Object.assign(profile(), { subscription_status: 'paused', is_account_paused: true, app_paused: true });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'paused', updatedAt: V2 });
    await post('subscription.paused', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'active', updatedAt: V3 });
    const res = await post('subscription.resumed', { id: 'sub_1' });
    assert.equal(res.body.action, 'local_pause_preserved');
    assert.equal(profile().subscription_status, 'paused');
  });

  test('canceling while paused ends the pause and the access', async () => {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1 });
    await post('subscription.created', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'paused', updatedAt: V2 });
    await post('subscription.paused', { id: 'sub_1' });
    store.subscriptions.sub_1 = sub('sub_1', { status: 'canceled', updatedAt: V3 });
    await post('subscription.canceled', { id: 'sub_1' });
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(profile().is_account_paused, false);
  });

  test('manage-subscription cannot reactivate a Paddle hold or a canceled account', () => {
    const src = readFileSync(join(ROOT, 'supabase/functions/manage-subscription/index.ts'), 'utf8');
    assert.match(src, /paddleHold/);
    assert.match(src, /\["paused", "past_due", "canceled", "refunded"\]/);
    assert.match(src, /status !== "active" && status !== "trialing"/);
    assert.match(src, /app_paused: true/);
    assert.match(src, /app_paused: false/);
    assert.equal(/Billing frozen/i.test(src), false, 'an app pause does not freeze Paddle billing');
  });
});

// ─── Guest purchases and the customer mapping ────────────────────────────────

describe('guest purchases', () => {
  const guestSub = (overrides = {}) => sub('sub_guest', {
    customer: 'ctm_guest',
    custom: { email: GUEST_EMAIL, plan_id: 'pro' },
    ...overrides,
  });

  beforeEach(() => {
    store.customers.ctm_guest = { id: 'ctm_guest', email: GUEST_EMAIL, status: 'active' };
  });

  test('a verified guest purchase is queued with its Paddle customer id and version', async () => {
    store.subscriptions.sub_guest = guestSub({ updatedAt: V1 });
    const res = await post('subscription.created', { id: 'sub_guest' });
    assert.equal(res.body.action, 'pending_upgrade');
    assert.equal(store.upgrades.length, 1);
    assert.equal(store.upgrades[0].email, GUEST_EMAIL);
    assert.equal(store.upgrades[0].payment_data.customerId, 'ctm_guest');
    assert.equal(store.upgrades[0].payment_data.version, V1);
    assert.equal(profile().paddle_customer_id, null, 'nobody is linked before a confirmed signup');
  });

  test('a client-supplied user id for somebody else does not link the purchase to that user', async () => {
    store.subscriptions.sub_guest = guestSub({
      updatedAt: V1,
      custom: { email: GUEST_EMAIL, user_id: USER.id, plan_id: 'pro' },
    });
    const res = await post('subscription.created', { id: 'sub_guest' });
    assert.equal(res.body.action, 'pending_upgrade', 'the buyer email differs from the claimed user');
    assert.equal(profile().plan_type, 'FREE');
  });

  test('an older active snapshot cannot reopen a guest purchase closed by a newer cancellation', async () => {
    store.subscriptions.sub_guest = guestSub({ updatedAt: V1 });
    await post('subscription.created', { id: 'sub_guest' });
    store.subscriptions.sub_guest = guestSub({ status: 'canceled', updatedAt: V3 });
    assert.equal((await post('subscription.canceled', { id: 'sub_guest' })).body.action, 'pending_upgrade_closed');
    assert.equal(store.upgrades[0].processed, true);
    store.subscriptions.sub_guest = guestSub({ updatedAt: V2 });
    const late = await post('subscription.updated', { id: 'sub_guest' });
    assert.equal(late.body.action, 'stale_ignored');
    assert.equal(store.upgrades[0].processed, true);
  });

  test('a newer renewal updates the queued purchase', async () => {
    store.subscriptions.sub_guest = guestSub({ updatedAt: V1 });
    await post('subscription.created', { id: 'sub_guest' });
    store.subscriptions.sub_guest = guestSub({ updatedAt: V2, periodStart: PERIOD_B });
    await post('subscription.updated', { id: 'sub_guest' });
    assert.equal(store.upgrades.length, 1);
    assert.equal(store.upgrades[0].payment_data.periodStart, PERIOD_B);
    assert.equal(store.upgrades[0].payment_data.version, V2);
  });

  test('the claim is bound to the confirmed Auth email and links the customer for the portal (SQL, source check)', () => {
    const sql = readFileSync(join(ROOT, 'supabase/migration-drafts/20261220120000_paddle_state_integrity.sql'), 'utf8');
    assert.match(sql, /email_confirmed_at IS NOT NULL/);
    assert.match(sql, /payment_data ->> 'customerId'/);
    const portal = readFileSync(join(ROOT, 'server/billing/portal.ts'), 'utf8');
    assert.match(portal, /paddle_customer_id/);
  });
});

// ─── Customer events ─────────────────────────────────────────────────────────

describe('customer.created / customer.updated', () => {
  test('the pending guest purchase email follows the Paddle customer; profiles are never touched', async () => {
    store.upgrades.push({
      id: 'up_1', sale_id: 'sub_g', email: 'old@example.test', plan: 'pro', processed: false,
      payment_data: { provider: 'paddle', customerId: 'ctm_g', version: V1 },
    });
    store.customers.ctm_g = { id: 'ctm_g', email: 'New@Example.test', status: 'active' };
    const before = JSON.stringify(profile());
    const res = await post('customer.updated', { id: 'ctm_g' });
    assert.equal(res.body.action, 'customer_noted');
    assert.equal(res.body.pendingPurchasesUpdated, 1);
    assert.equal(store.upgrades[0].email, 'new@example.test');
    assert.equal(JSON.stringify(profile()), before);
    assert.equal(store.users[0].email, USER.email, 'Auth is never changed');
  });

  test('claimed or foreign purchases are not touched, and archived or unknown customers are ignored', async () => {
    store.upgrades.push({ id: 'up_2', sale_id: 'sub_h', email: 'keep@example.test', plan: 'pro', processed: true, payment_data: { customerId: 'ctm_h' } });
    store.customers.ctm_h = { id: 'ctm_h', email: 'changed@example.test', status: 'active' };
    await post('customer.updated', { id: 'ctm_h' });
    assert.equal(store.upgrades[0].email, 'keep@example.test');
    store.customers.ctm_arch = { id: 'ctm_arch', email: 'a@example.test', status: 'archived' };
    assert.equal((await post('customer.updated', { id: 'ctm_arch' })).body.ignored, 'customer_archived');
    assert.equal((await post('customer.created', { id: 'ctm_missing' })).body.ignored, 'customer_not_found');
  });

  test('customer events never link an account by a Paddle email', async () => {
    store.customers.ctm_new = { id: 'ctm_new', email: USER.email, status: 'active' };
    await post('customer.created', { id: 'ctm_new' });
    assert.equal(profile().paddle_customer_id, null);
  });
});

// ─── Refunds and chargebacks ─────────────────────────────────────────────────

describe('adjustments: refunds and chargebacks', () => {
  function givenActiveSubscription() {
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V1, periodStart: PERIOD_B });
    store.transactions.txn_cur = {
      id: 'txn_cur', subscription_id: 'sub_1', customer_id: 'ctm_user', status: 'completed',
      billing_period: { starts_at: PERIOD_B }, items: [{ price: { id: PRICES.pro_monthly } }],
    };
    store.transactions.txn_old = {
      id: 'txn_old', subscription_id: 'sub_1', customer_id: 'ctm_user', status: 'completed',
      billing_period: { starts_at: PERIOD_A }, items: [{ price: { id: PRICES.pro_monthly } }],
    };
    return post('subscription.created', { id: 'sub_1' });
  }
  const adjustment = (overrides = {}) => ({
    id: 'adj_1', action: 'refund', type: 'full', status: 'approved', transaction_id: 'txn_cur',
    subscription_id: 'sub_1', customer_id: 'ctm_user', ...overrides,
  });

  test('an approved full refund of the current period removes that purchase\'s access', async () => {
    await givenActiveSubscription();
    const creditsBefore = profile().remaining_credits;
    const res = await post('adjustment.updated', adjustment());
    assert.equal(res.body.action, 'purchase_revoked');
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(profile().remaining_credits, creditsBefore, 'credits already granted are not clawed back');
    assert.ok(store.fulfillmentKeys.includes(`refund:${grantKeyFor('sub_1', PERIOD_B)}`));
  });

  test('re-reading the refunded period afterwards grants nothing', async () => {
    await givenActiveSubscription();
    await post('adjustment.updated', adjustment());
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V3, periodStart: PERIOD_B });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.body.action, 'refunded_period_ignored');
    assert.equal(profile().subscription_status, 'canceled');
  });

  test('a later paid period is a new purchase and activates normally', async () => {
    await givenActiveSubscription();
    await post('adjustment.updated', adjustment());
    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V3, periodStart: '2027-02-01T00:00:00Z' });
    const res = await post('subscription.updated', { id: 'sub_1' });
    assert.equal(res.body.action, 'subscription_applied');
    assert.equal(profile().subscription_status, 'active');
  });

  test('refunding an older period does not touch the current access', async () => {
    await givenActiveSubscription();
    const res = await post('adjustment.updated', adjustment({ id: 'adj_old', transaction_id: 'txn_old' }));
    assert.equal(res.body.action, 'purchase_recorded');
    assert.equal(profile().subscription_status, 'active');
  });

  test('a duplicate refund event is a no-op', async () => {
    await givenActiveSubscription();
    await post('adjustment.updated', adjustment(), 'evt_adj_a');
    const again = await post('adjustment.updated', adjustment(), 'evt_adj_b');
    assert.equal(again.body.action, 'purchase_already_recorded');
    assert.equal(profile().subscription_status, 'canceled');
    assert.equal(store.fulfillmentKeys.filter((key) => key.startsWith('refund:')).length, 1);
  });

  test('pending, rejected, partial, credit and warning adjustments keep access', async () => {
    await givenActiveSubscription();
    const cases = [
      adjustment({ status: 'pending_approval' }),
      adjustment({ status: 'rejected' }),
      adjustment({ type: 'partial' }),
      adjustment({ action: 'credit' }),
      adjustment({ action: 'chargeback_warning' }),
      adjustment({ action: 'chargeback_warning_reverse' }),
    ];
    for (const data of cases) {
      const res = await post('adjustment.updated', data);
      assert.equal(res.status, 200);
      assert.ok(res.body.ignored, JSON.stringify(data));
    }
    assert.equal(profile().subscription_status, 'active');
    assert.deepEqual(store.fulfillmentKeys.filter((key) => key.startsWith('refund:')), []);
  });

  test('an approved chargeback revokes, and a won chargeback restores the period', async () => {
    await givenActiveSubscription();
    const lost = await post('adjustment.created', adjustment({ action: 'chargeback', type: 'full' }));
    assert.equal(lost.body.action, 'purchase_revoked');
    assert.equal(profile().subscription_status, 'canceled');

    store.subscriptions.sub_1 = sub('sub_1', { updatedAt: V3, periodStart: PERIOD_B });
    const won = await post('adjustment.updated', adjustment({ id: 'adj_rev', action: 'chargeback_reverse' }));
    assert.equal(won.body.action, 'chargeback_reversed');
    assert.equal(profile().subscription_status, 'active');
    assert.deepEqual(store.fulfillmentKeys.filter((key) => key.startsWith('refund:')), []);
  });

  test('a late replay of a chargeback that Paddle has since reversed does not take access away', async () => {
    await givenActiveSubscription();
    store.adjustments.push(
      adjustment({ id: 'adj_cb', action: 'chargeback' }),
      adjustment({ id: 'adj_rev', action: 'chargeback_reverse' }),
    );
    const late = await post('adjustment.updated', adjustment({ id: 'adj_cb', action: 'chargeback' }));
    assert.equal(late.body.ignored, 'chargeback_already_reversed');
    assert.equal(profile().subscription_status, 'active');
    assert.deepEqual(store.fulfillmentKeys.filter((key) => key.startsWith('refund:')), []);
  });

  test('a Single Pass refund takes back exactly one credit; a refund before the grant blocks it', async () => {
    store.transactions.txn_pass = {
      id: 'txn_pass', customer_id: 'ctm_user', status: 'completed', custom_data: { user_id: USER.id, email: USER.email },
      items: [{ price: { id: PRICES.single_pass } }],
    };
    await post('transaction.paid', { id: 'txn_pass', status: 'paid', customer_id: 'ctm_user', custom_data: { user_id: USER.id, email: USER.email }, items: [{ price: { id: PRICES.single_pass } }] });
    assert.equal(profile().single_pass_credits, 1);
    const res = await post('adjustment.updated', { id: 'adj_p', action: 'refund', type: 'full', status: 'approved', transaction_id: 'txn_pass', customer_id: 'ctm_user' });
    assert.equal(res.body.action, 'single_pass_revoked');
    assert.equal(profile().single_pass_credits, 0);

    store.transactions.txn_pass2 = { ...store.transactions.txn_pass, id: 'txn_pass2' };
    const early = await post('adjustment.updated', { id: 'adj_p2', action: 'refund', type: 'full', status: 'approved', transaction_id: 'txn_pass2', customer_id: 'ctm_user' });
    assert.equal(early.body.action, 'single_pass_blocked_before_grant');
    await post('transaction.paid', { id: 'txn_pass2', status: 'paid', customer_id: 'ctm_user', custom_data: { user_id: USER.id, email: USER.email }, items: [{ price: { id: PRICES.single_pass } }] });
    assert.equal(profile().single_pass_credits, 0, 'the refunded pass is never granted');
  });

  test('a refund the handler cannot read from Paddle stays retryable', async () => {
    const res = await post('adjustment.updated', adjustment({ transaction_id: 'txn_unknown' }));
    assert.equal(res.status, 500);
    assert.deepEqual(store.billingEvents, []);
  });
});

// ─── Environment safety ──────────────────────────────────────────────────────

describe('Paddle environment safety (fails closed)', () => {
  const KEYS = ['PADDLE_ENV', 'PADDLE_ENVIRONMENT', 'VITE_PADDLE_ENV', 'VERCEL_ENV', 'PADDLE_API_KEY'];
  let saved;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  });
  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  const setEnv = (values) => {
    for (const key of KEYS) delete process.env[key];
    Object.assign(process.env, values);
  };

  test('a missing environment is refused, never treated as production', () => {
    setEnv({ PADDLE_API_KEY: 'k' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    assert.equal(paddle.paddleConfigured(), false);
    assert.throws(() => paddle.paddleApiBase());
  });

  test('unknown and conflicting values are refused', () => {
    setEnv({ PADDLE_ENV: 'staging', PADDLE_API_KEY: 'k' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    setEnv({ PADDLE_ENV: 'sandbox', VITE_PADDLE_ENV: 'production', PADDLE_API_KEY: 'k' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    setEnv({ PADDLE_ENV: 'sandbox', VITE_PADDLE_ENV: 'sandbox', PADDLE_API_KEY: 'k' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, true);
  });

  test('a Preview or development deployment can only use the sandbox', () => {
    for (const vercelEnv of ['preview', 'development']) {
      setEnv({ PADDLE_ENV: 'production', VERCEL_ENV: vercelEnv, PADDLE_API_KEY: 'k' });
      const check = paddleEnv.checkPaddleEnvironment();
      assert.equal(check.ok, false, vercelEnv);
      assert.equal(paddle.paddleConfigured(), false);
    }
    setEnv({ PADDLE_ENV: 'sandbox', VERCEL_ENV: 'preview', PADDLE_API_KEY: 'k' });
    assert.equal(paddleEnv.checkPaddleEnvironment().env, 'sandbox');
    assert.equal(paddle.paddleApiBase(), 'https://sandbox-api.paddle.com');
    setEnv({ PADDLE_ENV: 'production', VERCEL_ENV: 'production', PADDLE_API_KEY: 'k' });
    assert.equal(paddle.paddleApiBase(), 'https://api.paddle.com');
  });

  test('a recognizable API key must match the declared environment', () => {
    setEnv({ PADDLE_ENV: 'production', PADDLE_API_KEY: 'pdl_sdbx_apikey_abc' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    setEnv({ PADDLE_ENV: 'sandbox', PADDLE_API_KEY: 'pdl_live_apikey_abc' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, false);
    setEnv({ PADDLE_ENV: 'sandbox', PADDLE_API_KEY: 'pdl_sdbx_apikey_abc' });
    assert.equal(paddleEnv.checkPaddleEnvironment().ok, true);
  });

  test('a refused configuration never reaches the network and never leaks the key', async () => {
    setEnv({ PADDLE_ENV: 'production', VERCEL_ENV: 'preview', PADDLE_API_KEY: 'pdl_live_apikey_SECRET123' });
    let networkCalls = 0;
    globalThis.fetch = async () => { networkCalls += 1; return json({}); };
    await assert.rejects(() => paddle.fetchPaddleSubscription('sub_1'));
    const result = await paddle.createPaddleCheckout({ priceId: PRICES.pro_monthly });
    assert.ok(result.error);
    assert.equal(networkCalls, 0);
    assert.equal(JSON.stringify(result).includes('SECRET123'), false);
    assert.equal(String(paddleEnv.paddleEnvironmentProblem()).includes('SECRET123'), false);
  });

  test('the browser configuration is explicit and its token must match the environment', () => {
    const ok = clientConfig.resolvePaddleClientConfig('sandbox', 'test_abc');
    assert.equal(ok.ok, true);
    assert.equal(clientConfig.resolvePaddleClientConfig('', 'test_abc').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig(undefined, 'live_abc').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('sandbox', '').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'test_abc').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('sandbox', 'live_abc').ok, false);
    assert.equal(clientConfig.resolvePaddleClientConfig('production', 'live_abc').ok, true);
    const src = readFileSync(join(ROOT, 'src/lib/paddleClient.ts'), 'utf8');
    assert.equal(/\? 'sandbox'\s*:\s*'production'/.test(src), false, 'no silent production default');
  });
});
