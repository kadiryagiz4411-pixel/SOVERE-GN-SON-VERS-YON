/**
 * Credit alias, subscription status, local pause, and Price ID regressions.
 * Mocked HTTP / pure functions only. No database writes.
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
const WEBHOOK_SECRET = 'whsec_test_billing';
const PRICES = {
  single_pass: 'pri_01ma0y7yn02h9sg26m9180nnb8',
  standard_monthly: 'pri_01ma0x10qbbfkwxdfe6dnc6md0',
  pro_monthly: 'pri_01ma0xb9nv65af9vt3zjkvba59',
};
const ARCHIVED = {
  standard_annual: 'pri_01ma0x2edd8rp24pnsxpzze9m0',
  pro_annual: 'pri_01ma0xdvcx8fdme26yxs7z4ymz',
  elite_annual: 'pri_01ma0xtha80xx57jxqspr5hf7w',
  agency_annual: 'pri_01ma0y4j4nca3xg6qt1vqvf0h8',
};

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.PADDLE_PRICE_SINGLE_PASS = PRICES.single_pass;
process.env.PADDLE_PRICE_STANDARD_MONTHLY = PRICES.standard_monthly;
process.env.PADDLE_PRICE_STARTER_MONTHLY = PRICES.standard_monthly;
process.env.PADDLE_PRICE_STANDARD_ANNUAL = 'pri_01ma5zy6wgcxp173nrg0vtevv6';
process.env.PADDLE_PRICE_STARTER_ANNUAL = 'pri_01ma5zy6wgcxp173nrg0vtevv6';
process.env.PADDLE_PRICE_PRO_MONTHLY = PRICES.pro_monthly;
process.env.PADDLE_PRICE_PRO_ANNUAL = 'pri_01ma5zy71bfjjkkgtb9xzqm4vg';
process.env.PADDLE_PRICE_ELITE_MONTHLY = 'pri_01ma0xrwefaf6vpdhm45dsscft';
process.env.PADDLE_PRICE_ELITE_ANNUAL = 'pri_01ma5zy7686gys3rs0e5r1k0qn';
process.env.PADDLE_PRICE_AGENCY_MONTHLY = 'pri_01ma0y30h3qfqepverwpbnt5aq';
process.env.PADDLE_PRICE_AGENCY_ANNUAL = 'pri_01ma5zy7azwqef7fqpxq2cnj1t';

const credits = await import('../src/lib/credits.ts');
const accounting = await import('../src/lib/creditAccounting.ts');
const statuses = await import('../src/lib/subscriptionStatus.ts');
const paddle = await import('../server/_lib/paddle.ts');
const webhook = (await import('../server/billing/webhook.ts')).default;
const { emulateApply, emulateSetState } = await import('./helpers/paddleDbMock.mjs');
const ALIAS = readFileSync(join(ROOT, 'supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql'), 'utf8');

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
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      user_id: AUTH_USER.id,
      plan_type: 'pro',
      subscription_plan: 'pro',
      subscription_tier: 'pro',
      subscription_status: 'active',
      subscription_paused_at: null,
      remaining_credits: 50,
      credits_remaining: 50,
      credits_balance: 100,
      monthly_credit_limit: 2500,
      single_pass_credits: 2,
      paddle_customer_id: null,
      paddle_subscription_id: 'sub_pause',
      appsumo_tier: 0,
      appsumo_plan: 'none',
      appsumo_codes_count: 0,
    }],
    billingEvents: [],
    fulfillmentKeys: [],
    subscriptions: {},
    customers: { ctm_auth: AUTH_USER.email },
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
  return store.profiles.filter((row) => {
    if (userIdEq && row.user_id !== userIdEq) return false;
    if (or) {
      const id = (or.match(/id\.eq\.([^,)]+)/) || [])[1];
      const userId = (or.match(/user_id\.eq\.([^,)]+)/) || [])[1];
      return row.id === id || row.user_id === userId || row.id === userId || row.user_id === id;
    }
    return Boolean(userIdEq || url.searchParams.get('select'));
  });
}

async function mockFetch(input, init = {}) {
  const url = parseUrl(input);
  const method = String(init.method || 'GET').toUpperCase();

  if (url.origin === SUPABASE && url.pathname.startsWith('/auth/v1/admin/users/')) {
    const id = decodeURIComponent(url.pathname.slice('/auth/v1/admin/users/'.length));
    const user = store.users.find((row) => row.id === id);
    return user ? jsonResponse(user) : jsonResponse({ error: 'not found' }, 404);
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/profiles') {
    const rows = matchProfile(url);
    if (method === 'GET') return jsonResponse(rows.map((row) => ({ ...row })));
    if (method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      if (!rows[0]) return jsonResponse([]);
      Object.assign(rows[0], body);
      return jsonResponse([{ id: rows[0].id }]);
    }
  }

  if (url.origin === SUPABASE && url.pathname === '/rest/v1/billing_events') {
    if (method === 'GET') {
      const provider = eqParam(url, 'provider');
      const eventId = eqParam(url, 'event_id');
      return jsonResponse(store.billingEvents.filter((row) => row.provider === provider && row.event_id === eventId));
    }
    store.billingEvents.push(JSON.parse(String(init.body || '{}')));
    return jsonResponse(undefined, 201);
  }

  if (url.origin === SUPABASE && url.pathname.startsWith('/rest/v1/rpc/')) {
    const rpc = url.pathname.slice('/rest/v1/rpc/'.length);
    const body = JSON.parse(String(init.body || '{}'));
    let out = null;
    if (rpc === 'apply_subscription_entitlements') {
      out = emulateApply(store, body, ({ already, paused }) => (
        paused || already
          ? { reason: 'duplicate', monthlyCreditLimit: 2500, remainingCredits: 0 }
          : { reason: 'activation', monthlyCreditLimit: 2500, remainingCredits: 2500 }
      ));
    } else if (rpc === 'set_subscription_state') out = emulateSetState(store, body);
    if (out) return jsonResponse(out.json, out.status);
  }
  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/subscriptions/')) {
    const id = decodeURIComponent(url.pathname.slice('/subscriptions/'.length));
    const sub = store.subscriptions[id];
    return sub ? jsonResponse({ data: { updated_at: '2026-12-01T00:00:00.000000Z', ...sub } }) : jsonResponse({ error: 'missing' }, 404);
  }

  if (url.hostname === 'sandbox-api.paddle.com' && url.pathname.startsWith('/customers/')) {
    const id = decodeURIComponent(url.pathname.slice('/customers/'.length));
    const email = store.customers[id];
    return email ? jsonResponse({ data: { id, email } }) : jsonResponse({ error: 'missing' }, 404);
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

beforeEach(() => {
  store = createStore();
  globalThis.fetch = mockFetch;
});

describe('canonical credit aliases', () => {
  test('remaining_credits is canonical, including a stored zero', () => {
    assert.equal(credits.resolveRemainingCredits({
      remaining_credits: 0,
      credits_remaining: 40,
      credits_balance: 100,
    }), 0);
    assert.equal(credits.resolveRemainingCredits({
      remaining_credits: 50,
      credits_remaining: 50,
      credits_balance: 100,
    }), 50);
  });

  test('a monthly deduction writes every alias and leaves Single Pass untouched', () => {
    const next = accounting.deductMonthlyCredits({
      remaining_credits: 50,
      credits_remaining: 50,
      credits_balance: 100,
      single_pass_credits: 2,
    }, 20);
    assert.equal(next.remaining_credits, 30);
    assert.equal(next.credits_remaining, 30);
    assert.equal(next.credits_balance, 30);
    assert.equal(next.single_pass_credits, 2);
    assert.equal(credits.resolveRemainingCredits(next), 30);
    const ui = readFileSync(join(ROOT, 'src/services/creditService.ts'), 'utf8');
    assert.match(ui, /resolveRemainingCredits/);
    assert.match(ui, /credits_balance/);
    const hook = readFileSync(join(ROOT, 'src/hooks/useCredits.ts'), 'utf8');
    assert.match(hook, /fetchCreditStatus/);
  });

  test('alias migration syncs deductions and resets without rewriting existing rows', () => {
    assert.match(ALIAS, /remaining_credits is the spendable monthly/);
    assert.match(ALIAS, /This migration does not rewrite existing profile balances/);
    assert.match(ALIAS, /SET remaining_credits = _new_balance,\s+credits_remaining = _new_balance,\s+credits_balance = _new_balance/);
    assert.match(ALIAS, /SET remaining_credits = v_balance - _amount,\s+credits_remaining = v_balance - _amount,\s+credits_balance = v_balance - _amount/);
    assert.match(ALIAS, /SET remaining_credits = v_remaining - amount_input,\s+credits_remaining = v_remaining - amount_input,\s+credits_balance = v_remaining - amount_input/);
    assert.match(ALIAS, /single_pass_credits = GREATEST/);
    assert.match(ALIAS, /is_appsumo_lifetime_profile/);
    assert.match(ALIAS, /remaining_credits = v_new_balance,\s+credits_remaining = v_new_balance,\s+credits_balance\s+= v_new_balance/);
    assert.match(ALIAS, /CREATE TRIGGER trg_sync_profile_credit_aliases/);
    assert.match(ALIAS, /BEFORE INSERT OR UPDATE ON public.profiles/);
    assert.ok('trg_sync_profile_credit_aliases' < 'zz_guard_profile_entitlements');
    assert.match(ALIAS, /IF v_status = 'paused' OR COALESCE\(v_row.is_account_paused, false\) THEN[\s\S]*remaining_credits = v_remaining/);
    assert.match(ALIAS, /Paused accounts keep their current remaining balance, including AppSumo/);
    assert.ok(ALIAS.indexOf('Paused accounts keep their current remaining balance, including AppSumo') < ALIAS.indexOf('IF v_appsumo THEN'));
    assert.equal(ALIAS.includes('UPDATE public.profiles\nSET remaining_credits = credits_balance'), false);
    assert.match(ALIAS, /auth.uid\(\) IS DISTINCT FROM _user_id/);
    assert.match(ALIAS, /GRANT EXECUTE ON FUNCTION public.consume_credit\(uuid, integer, text\) TO service_role;/);
  });
});

describe('subscription status normalization', () => {
  for (const status of ['active', 'trialing', 'past_due', 'paused', 'canceled']) {
    test(`keeps ${status} distinct`, () => {
      assert.equal(statuses.normalizeSubscriptionStatus(status), status);
    });
  }

  test('does not treat past_due or trialing as active', () => {
    assert.notEqual(statuses.normalizeSubscriptionStatus('past_due'), 'active');
    assert.notEqual(statuses.normalizeSubscriptionStatus('trialing'), 'active');
    const source = readFileSync(join(ROOT, 'src/hooks/useSubscription.ts'), 'utf8');
    assert.match(source, /normalizeSubscriptionStatus/);
    assert.equal(source.includes('return "active"'), false);
  });
});

describe('local pause versus Paddle', () => {
  test('an active Paddle re-read does not undo a local pause', async () => {
    store.profiles[0].subscription_status = 'paused';
    store.profiles[0].subscription_paused_at = '2026-12-01T00:00:00Z';
    store.profiles[0].remaining_credits = 900;
    store.profiles[0].credits_remaining = 900;
    store.profiles[0].credits_balance = 900;
    store.subscriptions.sub_pause = {
      id: 'sub_pause',
      status: 'active',
      customer_id: 'ctm_auth',
      custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, plan_id: 'pro' },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-01T00:00:00Z' },
      items: [{ price: { id: PRICES.pro_monthly } }],
    };
    const result = await postWebhook({
      event_id: 'evt_local_pause',
      event_type: 'subscription.updated',
      data: { id: 'sub_pause' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.action, 'local_pause_preserved');
    assert.equal(store.profiles[0].subscription_status, 'paused');
    assert.equal(store.profiles[0].remaining_credits, 900);
    assert.equal(store.profiles[0].single_pass_credits, 2);
  });

  test('a Paddle canceled re-read still overrides a local pause', async () => {
    store.profiles[0].subscription_status = 'paused';
    store.subscriptions.sub_pause = {
      id: 'sub_pause',
      status: 'canceled',
      customer_id: 'ctm_auth',
      custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, plan_id: 'pro' },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-01T00:00:00Z' },
      items: [{ price: { id: PRICES.pro_monthly } }],
    };
    const result = await postWebhook({
      event_id: 'evt_local_pause_canceled',
      event_type: 'subscription.canceled',
      data: { id: 'sub_pause' },
    });
    assert.equal(result.status, 200);
    assert.equal(store.profiles[0].subscription_status, 'canceled');
  });

  test('pause, webhook, unpause, and retry can still activate the same grant key', async () => {
    store.profiles[0].plan_type = 'FREE';
    store.profiles[0].subscription_plan = 'basic';
    store.profiles[0].subscription_status = 'paused';
    store.profiles[0].is_account_paused = true;
    store.profiles[0].remaining_credits = 50;
    store.profiles[0].credits_remaining = 50;
    store.profiles[0].credits_balance = 50;
    store.profiles[0].monthly_credit_limit = 100;
    store.subscriptions.sub_pause = {
      id: 'sub_pause',
      status: 'active',
      customer_id: 'ctm_auth',
      custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, plan_id: 'pro' },
      billing_cycle: { interval: 'month', frequency: 1 },
      current_billing_period: { starts_at: '2026-12-01T00:00:00Z' },
      items: [{ price: { id: PRICES.pro_monthly } }],
    };

    const paused = await postWebhook({
      event_id: 'evt_pause_before_unpause',
      event_type: 'subscription.updated',
      data: { id: 'sub_pause' },
    });
    assert.equal(paused.status, 200);
    assert.equal(paused.body.action, 'local_pause_preserved');
    assert.equal(store.profiles[0].subscription_status, 'paused');
    assert.equal(store.profiles[0].remaining_credits, 50);
    assert.deepEqual(store.fulfillmentKeys, []);

    // Unpausing in the app (manage-subscription) clears both the status and the app-pause intent.
    store.profiles[0].subscription_status = 'active';
    store.profiles[0].is_account_paused = false;
    store.profiles[0].app_paused = false;
    const retried = await postWebhook({
      event_id: 'evt_retry_after_unpause',
      event_type: 'subscription.updated',
      data: { id: 'sub_pause' },
    });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.action, 'subscription_applied');
    assert.equal(store.profiles[0].subscription_status, 'active');
    assert.equal(store.profiles[0].remaining_credits, 2500);
    assert.equal(store.profiles[0].credits_remaining, 2500);
    assert.equal(store.profiles[0].credits_balance, 2500);
    assert.equal(store.fulfillmentKeys.length, 1);
  });
});

describe('Price ID validation', () => {
  test('configured Price IDs still map to the internal plans', () => {
    assert.equal(paddle.planFromPaddlePrice(PRICES.single_pass)?.tier, 'single_pass');
    assert.equal(paddle.planFromPaddlePrice(PRICES.standard_monthly)?.tier, 'standard');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma5zy6wgcxp173nrg0vtevv6')?.tier, 'standard');
    assert.equal(paddle.planFromPaddlePrice(PRICES.pro_monthly)?.tier, 'pro');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma5zy71bfjjkkgtb9xzqm4vg')?.tier, 'pro');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma0xrwefaf6vpdhm45dsscft')?.tier, 'elite');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma5zy7686gys3rs0e5r1k0qn')?.tier, 'elite');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma0y30h3qfqepverwpbnt5aq')?.tier, 'B2B_ENTERPRISE');
    assert.equal(paddle.planFromPaddlePrice('pri_01ma5zy7azwqef7fqpxq2cnj1t')?.tier, 'B2B_ENTERPRISE');
    const webhookSource = readFileSync(join(ROOT, 'server/billing/webhook.ts'), 'utf8');
    assert.equal(webhookSource.includes('planFromAmount'), false);
  });

  test('unknown Price IDs do not map, even when the amount matches a plan', async () => {
    assert.equal(paddle.planFromPaddlePrice('pri_unknown_not_configured'), null);
    const result = await postWebhook({
      event_id: 'evt_unknown_price',
      event_type: 'transaction.paid',
      data: {
        id: 'txn_unknown_price',
        status: 'paid',
        customer_id: 'ctm_auth',
        custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email, plan_id: 'pro' },
        details: { totals: { total: '1699' } },
        items: [{ price: { id: 'pri_unknown_not_configured' } }],
      },
    });
    assert.equal(result.status, 500);
    assert.equal(store.profiles[0].plan_type, 'pro');
    assert.equal(store.profiles[0].single_pass_credits, 2);
  });

  for (const [name, priceId, amount] of [
    ['standard', ARCHIVED.standard_annual, '10799'],
    ['pro', ARCHIVED.pro_annual, '19799'],
    ['elite', ARCHIVED.elite_annual, '42299'],
    ['agency', ARCHIVED.agency_annual, '171839'],
  ]) {
    test(`archived ${name} Price ID does not grant from amount`, async () => {
      assert.equal(paddle.planFromPaddlePrice(priceId), null);
      store.profiles[0].plan_type = 'FREE';
      store.profiles[0].subscription_plan = 'basic';
      const result = await postWebhook({
        event_id: `evt_archived_${name}`,
        event_type: 'transaction.completed',
        data: {
          id: `txn_archived_${name}`,
          status: 'completed',
          customer_id: 'ctm_auth',
          custom_data: { user_id: AUTH_USER.id, email: AUTH_USER.email },
          details: { totals: { total: amount } },
          items: [{ price: { id: priceId } }],
        },
      });
      assert.equal(result.status, 500);
      assert.equal(store.profiles[0].plan_type, 'FREE');
    });
  }
});
