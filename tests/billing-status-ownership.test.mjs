/**
 * Billing status must not reveal another buyer's Paddle transaction.
 * Paddle and Supabase HTTP are mocked. This is not a live payment check.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const SUPABASE = 'https://sandbox.supabase.test';
const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'buyer@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
const OTHER = { id: '22222222-2222-4222-8222-222222222222', email: 'other@example.test' };

process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
process.env.PADDLE_API_KEY = 'paddle-test-key';
process.env.PADDLE_ENV = 'sandbox';
process.env.PADDLE_WEBHOOK_SECRET = 'whsec_test_status';

const status = (await import('../server/billing/status.ts')).default;
const { __resetRateLimits } = await import('../server/_lib/rateLimit.ts');

const json = (body, statusCode = 200) => new Response(JSON.stringify(body), {
  status: statusCode,
  headers: { 'Content-Type': 'application/json' },
});

let paddleCalls = [];

beforeEach(() => {
  paddleCalls = [];
  __resetRateLimits();
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const auth = String(init.headers?.Authorization || init.headers?.authorization || '');
    if (url.includes('/auth/v1/user')) {
      if (auth.includes('tok_user')) return json(USER);
      return json({ error: 'invalid' }, 401);
    }
    if (url.includes('/rest/v1/rpc/claim_pending_pass_grants')) return json({});
    if (url.includes('/rest/v1/profiles')) {
      return json([{
        plan_type: 'FREE',
        subscription_plan: 'free',
        subscription_status: 'active',
        remaining_credits: 50,
        credits_remaining: 50,
        credits_balance: 50,
        single_pass_credits: 0,
      }]);
    }
    if (url.includes('sandbox-api.paddle.com/transactions/')) {
      paddleCalls.push(url);
      const id = url.split('/transactions/')[1];
      if (id === 'txn_own') {
        return json({ data: { id, status: 'completed', custom_data: { user_id: USER.id, email: USER.email } } });
      }
      if (id === 'txn_other') {
        return json({ data: { id, status: 'completed', custom_data: { user_id: OTHER.id, email: OTHER.email } } });
      }
      if (id === 'txn_email') {
        return json({ data: { id, status: 'paid', custom_data: { email: USER.email } } });
      }
      return json({ error: { detail: 'missing' } }, 404);
    }
    return json({ error: 'unexpected' }, 500);
  };
});

async function call(query, token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await status.GET(new Request(`https://preview.example.test/api/billing/status${query}`, { headers }));
  return { status: res.status, body: await res.json() };
}

describe('billing status transaction ownership', () => {
  test('an unsigned caller never triggers a Paddle lookup', async () => {
    const result = await call('?checkout_id=txn_other');
    assert.equal(result.status, 200);
    assert.equal(result.body.signedIn, false);
    assert.equal(result.body.transactionStatus, null);
    assert.equal(paddleCalls.length, 0);
  });

  test('a signed-in caller sees only a transaction bound to their account', async () => {
    const own = await call('?checkout_id=txn_own', 'tok_user');
    assert.equal(own.body.signedIn, true);
    assert.equal(own.body.transactionStatus, 'completed');
    assert.equal(own.body.transactionPaid, true);

    const other = await call('?checkout_id=txn_other', 'tok_user');
    assert.equal(other.body.signedIn, true);
    assert.equal(other.body.transactionStatus, null);
    assert.equal(other.body.transactionPaid, false);
    assert.equal(other.body.remainingCredits, 50);
  });

  test('an email-bound guest transaction is visible only to that email', async () => {
    const own = await call('?checkout_id=txn_email', 'tok_user');
    assert.equal(own.body.transactionStatus, 'paid');
    assert.equal(own.body.transactionPaid, true);
  });
});
