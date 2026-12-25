/**
 * Webhook concurrency and failure-recovery tests for Single Pass fulfilment.
 * All Supabase and Paddle HTTP is mocked and every call yields to the event loop, so concurrent
 * deliveries genuinely interleave. No network, no database.
 */
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const SUPABASE = 'https://sandbox.supabase.test';
const USER_A = { id: '11111111-1111-4111-8111-111111111111', email: 'a@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const USER_B = { id: '22222222-2222-4222-8222-222222222222', email: 'b@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const PRICE_ID = 'pri_singlepass01';
const WEBHOOK_SECRET = 'whsec_test_concurrency';

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICE_ID;
process.env.PADDLE_CLIENT_SIDE_TOKEN = process.env.PADDLE_CLIENT_SIDE_TOKEN || 'test_clienttoken';

const webhook = (await import('../server/billing/webhook.ts')).default;
const portal = (await import('../server/billing/portal.ts')).default;

const res = (body, status = 200) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tick = () => new Promise((resolve) => setImmediate(resolve));

let store;
function createStore() {
  return {
    credits: new Map([[USER_A.id, 0], [USER_B.id, 0]]),
    profiles: [USER_A, USER_B].map((u) => ({ id: u.id, user_id: u.id })),
    billingEvents: [],
    grants: [],
    grantCalls: 0,
    failNextGrant: 0,
    paddleCalls: [],
    billingIds: new Map([[USER_A.id, 'ctm_user_a'], [USER_B.id, 'ctm_user_b']]),
  };
}

const q = (url, key) => {
  const raw = url.searchParams.get(key) || '';
  return raw.startsWith('eq.') ? raw.slice(3) : raw;
};

async function mockFetch(input, init = {}) {
  await tick();
  const url = new URL(String(input), SUPABASE);
  const method = String(init.method || 'GET').toUpperCase();

  if (url.pathname === '/auth/v1/user') {
    const token = String(init.headers?.Authorization || init.headers?.authorization || '');
    const user = token.includes('token-a') ? USER_A : token.includes('token-b') ? USER_B : null;
    return user ? res(user) : res({ error: 'invalid' }, 401);
  }
  if (url.hostname === 'sandbox-api.paddle.com') {
    store.paddleCalls.push({ path: url.pathname, body: String(init.body || '') });
    const m = url.pathname.match(/^\/customers\/([^/]+)\/portal-sessions$/);
    return m ? res({ data: { urls: { general: { overview: `https://portal.example.test/${m[1]}` } } } }) : res({ error: 'unmocked' }, 404);
  }
  if (url.pathname.startsWith('/auth/v1/admin/users/')) {
    const id = decodeURIComponent(url.pathname.split('/').pop());
    const user = [USER_A, USER_B].find((u) => u.id === id);
    return user ? res(user) : res({ error: 'missing' }, 404);
  }
  if (url.pathname === '/rest/v1/profiles') {
    const or = url.searchParams.get('or') || '';
    const id = (or.match(/id\.eq\.([^,)]+)/) || [])[1] || q(url, 'user_id');
    return res(store.profiles.filter((p) => p.id === id || p.user_id === id).map((p) => ({ id: p.id, user_id: p.user_id, paddle_customer_id: store.billingIds.get(p.id) || null, paddle_subscription_id: null })));
  }
  if (url.pathname === '/rest/v1/billing_events') {
    if (method === 'GET') {
      return res(store.billingEvents.filter((r) => r.provider === q(url, 'provider') && r.event_id === q(url, 'event_id')).map((r) => ({ id: r.event_id })));
    }
    const body = JSON.parse(String(init.body || '{}'));
    if (store.billingEvents.some((r) => r.provider === body.provider && r.event_id === body.event_id)) return res({ code: '23505' }, 409);
    store.billingEvents.push(body);
    return res(undefined, 201);
  }
  if (url.pathname === '/rest/v1/pending_pass_grants') {
    if (method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      if (!store.grants.some((g) => g.provider === body.provider && g.event_id === body.event_id)) {
        store.grants.push({ id: `grant_${store.grants.length + 1}`, claimed_at: null, claimed_by: null, ...body });
      }
      return res(undefined, 201);
    }
    if (method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      const id = q(url, 'id');
      const row = store.grants.find((g) => (id ? g.id === id : g.provider === q(url, 'provider') && g.event_id === q(url, 'event_id')));
      if (!row) return res([]);
      // The conditional UPDATE ... WHERE claimed_at IS NULL is atomic in the database.
      if (url.searchParams.get('claimed_at') === 'is.null' && row.claimed_at) return res([]);
      Object.assign(row, body);
      return res([{ id: row.id }]);
    }
  }
  if (url.pathname === '/rest/v1/rpc/grant_single_pass') {
    store.grantCalls += 1;
    if (store.failNextGrant > 0) { store.failNextGrant -= 1; return res({ message: 'boom' }, 500); }
    const body = JSON.parse(String(init.body || '{}'));
    store.credits.set(body.user_id_input, (store.credits.get(body.user_id_input) || 0) + 1);
    return res(1);
  }
  if (url.pathname === '/rest/v1/pending_upgrades') return res([]);
  throw new Error(`unmocked fetch ${method} ${url.href}`);
}

function signed(payload) {
  const raw = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac('sha256', WEBHOOK_SECRET).update(`${ts}:${raw}`).digest('hex');
  return new Request('https://preview.example.test/api/billing/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'paddle-signature': `ts=${ts};h1=${h1}` },
    body: raw,
  });
}

const paid = ({ eventId, eventType = 'transaction.paid', transactionId = 'txn_conc_1', user = USER_A, status = 'paid' }) => ({
  event_id: eventId,
  event_type: eventType,
  data: {
    id: transactionId,
    status,
    custom_data: { plan_id: 'single_pass', user_id: user.id, email: user.email },
    items: [{ price: { id: PRICE_ID } }],
  },
});

const deliver = async (payload) => {
  const response = await webhook.POST(signed(payload));
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  store = createStore();
  globalThis.fetch = mockFetch;
});

describe('Single Pass fulfilment under concurrency', () => {
  test('many simultaneous deliveries of the same event grant exactly one credit', async () => {
    const payload = paid({ eventId: 'evt_burst' });
    const results = await Promise.all(Array.from({ length: 8 }, () => deliver(payload)));
    for (const r of results) assert.equal(r.status, 200);
    assert.equal(store.grantCalls, 1, 'the credit is granted once');
    assert.equal(store.credits.get(USER_A.id), 1);
    assert.equal(store.grants.length, 1);
  });

  test('transaction.paid and transaction.completed arriving together grant exactly one credit', async () => {
    const results = await Promise.all([
      deliver(paid({ eventId: 'evt_p', eventType: 'transaction.paid' })),
      deliver(paid({ eventId: 'evt_c', eventType: 'transaction.completed', status: 'completed' })),
      deliver(paid({ eventId: 'evt_p', eventType: 'transaction.paid' })),
    ]);
    for (const r of results) assert.equal(r.status, 200);
    assert.equal(store.credits.get(USER_A.id), 1);
    assert.equal(store.grantCalls, 1);
  });

  test('two different purchases by two users each grant exactly one credit to their own buyer', async () => {
    await Promise.all([
      deliver(paid({ eventId: 'evt_a', transactionId: 'txn_a', user: USER_A })),
      deliver(paid({ eventId: 'evt_b', transactionId: 'txn_b', user: USER_B })),
      deliver(paid({ eventId: 'evt_a', transactionId: 'txn_a', user: USER_A })),
    ]);
    assert.equal(store.credits.get(USER_A.id), 1);
    assert.equal(store.credits.get(USER_B.id), 1);
  });

  test('a failed grant is not recorded, releases its claim, and the provider retry grants once', async () => {
    const payload = paid({ eventId: 'evt_retry' });
    store.failNextGrant = 1;
    const first = await deliver(payload);
    assert.equal(first.status, 500, 'a failure answers 5xx so Paddle retries');
    assert.equal(store.billingEvents.length, 0, 'a failed event is never recorded as processed');
    assert.equal(store.credits.get(USER_A.id), 0);
    assert.equal(store.grants[0].claimed_at, null, 'the claim was released');

    const retries = await Promise.all([deliver(payload), deliver(payload), deliver(payload)]);
    for (const r of retries) assert.equal(r.status, 200);
    assert.equal(store.credits.get(USER_A.id), 1, 'exactly one credit after the retries');
    assert.equal(store.billingEvents.length, 1);
  });

  test('an unsigned or wrongly signed delivery grants nothing, even in a burst', async () => {
    const raw = JSON.stringify(paid({ eventId: 'evt_forged' }));
    const forged = () => new Request('https://preview.example.test/api/billing/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'paddle-signature': 'ts=1;h1=deadbeef' },
      body: raw,
    });
    const results = await Promise.all(Array.from({ length: 4 }, () => webhook.POST(forged())));
    for (const r of results) assert.equal(r.status, 401);
    assert.equal(store.grantCalls, 0);
    assert.equal(store.credits.get(USER_A.id), 0);
  });
});
describe('billing portal access is bound to the signed-in user', () => {
  const openPortal = (token, body = {}) => portal.POST(new Request('https://preview.example.test/api/billing/portal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }));

  test('a user can only open the portal for their own Paddle customer, whatever the body claims', async () => {
    const response = await openPortal('token-b', { customerId: 'ctm_user_a', customer_id: 'ctm_user_a', userId: USER_A.id });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.match(body.portalUrl, /ctm_user_b$/);
    assert.ok(store.paddleCalls.every((c) => !c.path.includes('ctm_user_a')), "another customer's portal is never requested");
  });

  test('without a valid session the portal is refused and Paddle is never called', async () => {
    for (const token of [null, 'token-unknown']) {
      const response = await openPortal(token, { customerId: 'ctm_user_a' });
      assert.equal(response.status, 401);
    }
    assert.equal(store.paddleCalls.length, 0);
  });

  test('a signed-in user with no linked customer gets 409 and never inherits another account', async () => {
    store.billingIds.delete(USER_B.id);
    const response = await openPortal('token-b', { customerId: 'ctm_user_a' });
    assert.equal(response.status, 409);
    assert.equal(store.paddleCalls.length, 0);
  });
});