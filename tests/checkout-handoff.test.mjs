/**
 * Security & functional verification for cross-origin checkout handoff.
 *
 * Tests:
 * - Immutable Vercel deployment rejection (cannot assume new code deploys there)
 * - Short-lived, signed, single-use handoff token minting & redemption
 * - Absence of Supabase JWTs, access tokens, refresh tokens or passwords in URLs
 * - Expiration and atomic replay rejection
 * - Invalid user, unconfirmed email, invalid plan, billing cycle, currency & consent rejection
 * - Cross-user isolation on both mint and redeem
 * - Server-side transaction & Price ID validation, CSRF/host enforcement, Paddle approval gate
 * - Return URL restriction to https://sovereignapp.pro (success, failed, cancelled, abandoned)
 * - Webhook signature verification, idempotency & no credit grant on browser redirect
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, test } from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_A_EMAIL = 'alice@example.com';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const USER_B_EMAIL = 'bob@example.com';
const USER_A_ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.super-secret-supabase-jwt-alice.sig';
const USER_B_ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.super-secret-supabase-jwt-bob.sig';
const HANDOFF_SECRET = 'test-handoff-signing-secret-at-least-32-bytes-long-0123456789';
const MUTABLE_CHECKOUT_ORIGIN = 'https://pay.sovereignapp.pro';
const MUTABLE_VERCEL_ALIAS_HOST = 'sovere-gn-son-vers-yon-kadiryagiz4411-2809s-projects.vercel.app';
const MUTABLE_VERCEL_ALIAS_ORIGIN = `https://${MUTABLE_VERCEL_ALIAS_HOST}`;
const IMMUTABLE_APPROVED_HOST = 'sovere-gn-son-vers-chml46895-kadiryagiz4411-2809s-projects.vercel.app';
const IMMUTABLE_B9R_HOST = 'sovere-gn-son-vers-b9rvd8u4q-kadiryagiz4411-2809s-projects.vercel.app';
const WEBHOOK_SECRET = 'pdl_ntfset_test_handoff_webhook_secret_0123456789abcdef';

const VALID_CONSENT = {
  termsAccepted: true,
  refundPolicyAccepted: true,
  version: 'checkout-consent-2026-12-25',
};

const ENV_KEYS = [
  'PADDLE_ENV',
  'VITE_PADDLE_ENV',
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_PRICE_PRO_MONTHLY',
  'PADDLE_PRICE_SINGLE_PASS',
  'CHECKOUT_HANDOFF_ORIGIN',
  'CHECKOUT_HANDOFF_SECRET',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
];

const savedEnv = {};
const originalFetch = globalThis.fetch;

const handoffLib = await import('../server/_lib/checkoutHandoff.ts');
const paddleClientCfg = await import('../src/lib/paddleClientConfig.ts');
const paddleLib = await import('../server/_lib/paddle.ts');
const { handleHandoffRequest } = await import('../server/billing/handoff.ts');
const { handleHandoffRedeemRequest } = await import('../server/billing/handoff-redeem.ts');
const webhookApi = (await import('../server/billing/webhook.ts')).default;
const configCheckApi = (await import('../server/billing/config-check.ts')).default;
const apiIndex = (await import('../api/index.ts')).default;

function setBaseEnv(overrides = {}) {
  Object.assign(process.env, {
    PADDLE_ENV: 'production',
    VITE_PADDLE_ENV: 'production',
    PADDLE_API_KEY: 'pdl_live_apikey_test_only_value',
    PADDLE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    PADDLE_PRICE_PRO_MONTHLY: 'pri_01promonthlylivetest',
    PADDLE_PRICE_SINGLE_PASS: 'pri_01singlepasslivetest',
    CHECKOUT_HANDOFF_ORIGIN: MUTABLE_CHECKOUT_ORIGIN,
    CHECKOUT_HANDOFF_SECRET: HANDOFF_SECRET,
    SUPABASE_URL: 'https://test.supabase.local',
    SUPABASE_ANON_KEY: 'anon-key-test',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    ...overrides,
  });
}

function mockSupabaseAuthFetch(extraHandler) {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith('/auth/v1/user')) {
      const auth = new Headers(init?.headers).get('authorization') || '';
      if (auth === `Bearer ${USER_A_ACCESS_TOKEN}`) {
        return new Response(JSON.stringify({
          id: USER_A_ID,
          email: USER_A_EMAIL,
          email_confirmed_at: '2026-12-01T00:00:00Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (auth === `Bearer ${USER_B_ACCESS_TOKEN}`) {
        return new Response(JSON.stringify({
          id: USER_B_ID,
          email: USER_B_EMAIL,
          email_confirmed_at: '2026-12-01T00:00:00Z',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (auth === 'Bearer unconfirmed-user-token') {
        return new Response(JSON.stringify({
          id: USER_A_ID,
          email: USER_A_EMAIL,
          email_confirmed_at: null,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401 });
    }
    if (extraHandler) return extraHandler(url, init);
    throw new Error(`Unexpected fetch in test: ${url}`);
  };
}

function signPaddleWebhook(rawBody, secret, ts = Math.floor(Date.now() / 1000)) {
  const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  setBaseEnv();
  mockSupabaseAuthFetch();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('immutable deployment guard & origin validation', () => {
  test('explicitly detects and rejects the immutable approved Vercel deployment hostname', async () => {
    assert.equal(handoffLib.isImmutableDeploymentHost(IMMUTABLE_APPROVED_HOST), true);
    const resolved = handoffLib.resolveCheckoutHandoffOrigin(`https://${IMMUTABLE_APPROVED_HOST}`);
    assert.equal(resolved.ok, false);
    assert.equal(resolved.immutableDeployment, true);

    process.env.CHECKOUT_HANDOFF_ORIGIN = `https://${IMMUTABLE_APPROVED_HOST}`;
    const res = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async () => true },
    );
    assert.equal(res.status, 503);
    const data = await res.json();
    assert.equal(data.code, 'immutable_checkout_host');
  });

  test('accepts a mutable HTTPS checkout origin and rejects HTTP or credentials', () => {
    assert.equal(handoffLib.resolveCheckoutHandoffOrigin(MUTABLE_CHECKOUT_ORIGIN).ok, true);
    assert.equal(handoffLib.resolveCheckoutHandoffOrigin('http://pay.sovereignapp.pro').ok, false);
    assert.equal(handoffLib.resolveCheckoutHandoffOrigin('https://user:pass@pay.sovereignapp.pro').ok, false);
    assert.equal(handoffLib.resolveCheckoutHandoffOrigin('https://pay.sovereignapp.pro/extra').ok, false);
  });
});

describe('handoff token security, expiration, replay & secret exclusion', () => {
  test('minted token & URL never contain Supabase access tokens, refresh tokens, JWTs or passwords', async () => {
    const res = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', currency: 'USD', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async () => true, nowSeconds: 1_800_000_000 },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, max-age=0');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://sovereignapp.pro');

    const data = await res.json();
    assert.ok(data.handoffUrl.startsWith(`${MUTABLE_CHECKOUT_ORIGIN}/pay?handoff=v1.`));
    assert.equal(data.expiresInSeconds, 120);
    assert.equal(data.handoffUrl.includes(USER_A_ACCESS_TOKEN), false);
    assert.equal(data.handoffToken.includes('super-secret-supabase-jwt'), false);
    const decodedPayload = Buffer.from(data.handoffToken.split('.')[1], 'base64url').toString('utf8');
    assert.equal(/access_token|refresh_token|password|jwt/i.test(decodedPayload), false);
  });

  test('rejects expired and tampered tokens', () => {
    const issuedAt = 1_800_000_000;
    const { token } = handoffLib.signCheckoutHandoffToken({
      audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      priceId: 'pri_01promonthlylivetest',
      currency: 'USD',
      consentVersion: VALID_CONSENT.version,
      nowSeconds: issuedAt,
    });

    const expired = handoffLib.verifyCheckoutHandoffToken(token, {
      expectedAudienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      nowSeconds: issuedAt + 121,
    });
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.code, 'expired');

    const parts = token.split('.');
    const flippedFirst = parts[2].startsWith('A') ? 'B' : 'A';
    const tampered = `${parts[0]}.${parts[1]}.${flippedFirst}${parts[2].slice(1)}`;
    const badSig = handoffLib.verifyCheckoutHandoffToken(tampered, {
      expectedAudienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      nowSeconds: issuedAt + 10,
    });
    assert.equal(badSig.ok, false);
    if (!badSig.ok) assert.equal(badSig.code, 'invalid_token');

    // Non-canonical trailing base64url padding bit tampering is also rejected
    const flippedLast = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}${parts[2].endsWith('a') ? 'b' : 'a'}`;
    assert.equal(handoffLib.verifyCheckoutHandoffToken(flippedLast, {
      expectedAudienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      nowSeconds: issuedAt + 10,
    }).ok, false);
  });

  test('enforces single-use atomic replay rejection and creates Paddle transaction strictly once', async () => {
    const issuedAt = 1_800_000_000;
    const { token } = handoffLib.signCheckoutHandoffToken({
      audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      priceId: 'pri_01promonthlylivetest',
      currency: 'USD',
      consentVersion: VALID_CONSENT.version,
      nowSeconds: issuedAt,
    });

    const replayStore = handoffLib.createMemoryReplayStore();
    let paddleCalls = 0;
    let capturedArgs = null;
    const deps = {
      replayStore,
      nowSeconds: issuedAt + 15,
      isHostApproved: async (host) => host === 'pay.sovereignapp.pro',
      lookupAdminUser: async (id) => (id === USER_A_ID ? { id: USER_A_ID, email: USER_A_EMAIL, emailConfirmed: true } : null),
      createTransaction: async (opts) => {
        paddleCalls += 1;
        capturedArgs = opts;
        return { id: 'txn_01handofftest123456', url: `${MUTABLE_CHECKOUT_ORIGIN}/?_ptxn=txn_01handofftest123456`, priceId: opts.priceId };
      },
    };

    const makeRedeemReq = () => new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
      method: 'POST',
      headers: {
        host: 'pay.sovereignapp.pro',
        origin: MUTABLE_CHECKOUT_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ handoffToken: token }),
    });

    const first = await handleHandoffRedeemRequest(makeRedeemReq(), deps);
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.transactionId, 'txn_01handofftest123456');
    assert.equal(firstBody.priceId, 'pri_01promonthlylivetest');
    assert.equal(firstBody.currency, 'USD');
    assert.equal(firstBody.returnUrls.success, 'https://sovereignapp.pro/welcome?payment=success&plan=pro&checkout_id=txn_01handofftest123456');
    assert.equal(firstBody.returnUrls.cancelled, 'https://sovereignapp.pro/pricing?payment=cancelled&plan=pro');
    assert.equal(firstBody.returnUrls.failed, 'https://sovereignapp.pro/pricing?payment=failed&plan=pro');
    assert.equal(firstBody.returnUrls.abandoned, 'https://sovereignapp.pro/pricing?payment=abandoned&plan=pro');
    assert.equal(capturedArgs.userId, USER_A_ID);
    assert.equal(capturedArgs.email, USER_A_EMAIL);
    assert.equal(capturedArgs.priceId, 'pri_01promonthlylivetest');
    assert.equal(capturedArgs.checkoutUrl, `${MUTABLE_CHECKOUT_ORIGIN}/pay`);
    assert.equal(paddleCalls, 1);

    const replay = await handleHandoffRedeemRequest(makeRedeemReq(), deps);
    assert.equal(replay.status, 409);
    const replayBody = await replay.json();
    assert.equal(replayBody.code, 'token_replayed');
    assert.equal(paddleCalls, 1, 'replayed token must never create a second Paddle transaction');
  });
});

describe('Paddle transaction creation & overlay compatibility when default_url is null', () => {
  test('createPaddleCheckout succeeds with both valid txn_ ID and checkout.url and sends checkout.url when supplied', async () => {
    let capturedBody = null;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      assert.equal(url, 'https://api.paddle.com/transactions');
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({
        data: {
          id: 'txn_01validwithurl123456',
          checkout: { url: 'https://pay.sovereignapp.pro/pay?_ptxn=txn_01validwithurl123456' },
        },
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    };

    const res = await paddleLib.createPaddleCheckout({
      priceId: 'pri_01promonthlylivetest',
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      checkoutUrl: 'https://pay.sovereignapp.pro/pay',
    });

    assert.equal('error' in res, false);
    if (!('error' in res)) {
      assert.equal(res.id, 'txn_01validwithurl123456');
      assert.equal(res.url, 'https://pay.sovereignapp.pro/pay?_ptxn=txn_01validwithurl123456');
      assert.equal(res.priceId, 'pri_01promonthlylivetest');
    }
    assert.deepEqual(capturedBody.checkout, { url: 'https://pay.sovereignapp.pro/pay' });
  });

  test('createPaddleCheckout succeeds with valid txn_ ID even when returned checkout.url is null/empty', async () => {
    let capturedBody = null;
    globalThis.fetch = async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({
        data: {
          id: 'txn_01validemptyurl12345',
          checkout: { url: null },
        },
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    };

    const res = await paddleLib.createPaddleCheckout({
      priceId: 'pri_01promonthlylivetest',
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
    });

    assert.equal('error' in res, false);
    if (!('error' in res)) {
      assert.equal(res.id, 'txn_01validemptyurl12345');
      assert.equal(res.url, '');
      assert.equal(res.priceId, 'pri_01promonthlylivetest');
    }
    assert.equal('checkout' in capturedBody, false, 'checkout key is omitted when checkoutUrl is not supplied');
  });

  test('createPaddleCheckout rejects missing or invalid transaction ID even if HTTP 200 and checkout.url is present', async () => {
    for (const badId of ['', 'not_a_txn', 'pro_01wrongprefix123456']) {
      globalThis.fetch = async () => new Response(JSON.stringify({
        data: {
          id: badId,
          checkout: { url: 'https://pay.sovereignapp.pro/pay?_ptxn=txn_fake' },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });

      const res = await paddleLib.createPaddleCheckout({
        priceId: 'pri_01promonthlylivetest',
        checkoutUrl: 'https://pay.sovereignapp.pro/pay',
      });
      assert.equal('error' in res, true, `expected error for invalid id "${badId}"`);
    }
  });

  test('handoff-redeem passes validated origin /pay checkoutUrl and succeeds when Paddle returns empty checkout.url', async () => {
    const issuedAt = 1_800_000_000;
    const { token } = handoffLib.signCheckoutHandoffToken({
      audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      priceId: 'pri_01promonthlylivetest',
      currency: 'USD',
      consentVersion: VALID_CONSENT.version,
      nowSeconds: issuedAt,
    });

    let capturedCheckoutUrl = null;
    const res = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: 'pay.sovereignapp.pro',
          origin: MUTABLE_CHECKOUT_ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: token }),
      }),
      {
        replayStore: handoffLib.createMemoryReplayStore(),
        nowSeconds: issuedAt + 10,
        isHostApproved: async (host) => host === 'pay.sovereignapp.pro',
        lookupAdminUser: async () => ({ id: USER_A_ID, email: USER_A_EMAIL, emailConfirmed: true }),
        createTransaction: async (opts) => {
          capturedCheckoutUrl = opts.checkoutUrl;
          return { id: 'txn_01emptyurloverlay999', url: '', priceId: opts.priceId };
        },
      },
    );

    assert.equal(res.status, 200);
    assert.equal(capturedCheckoutUrl, 'https://pay.sovereignapp.pro/pay');
    const data = await res.json();
    assert.equal(data.transactionId, 'txn_01emptyurloverlay999');
    assert.equal(data.checkoutUrl, '');
    assert.equal(data.priceId, 'pri_01promonthlylivetest');
    assert.equal(
      data.returnUrls.success,
      'https://sovereignapp.pro/welcome?payment=success&plan=pro&checkout_id=txn_01emptyurloverlay999',
    );
  });

  test('handoff-redeem returns 502 with safe returnUrls.failed when Paddle returns missing or invalid transaction ID', async () => {
    for (const badId of ['', 'invalid_txn_id']) {
      const issuedAt = 1_800_000_000;
      const { token } = handoffLib.signCheckoutHandoffToken({
        audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
        userId: USER_A_ID,
        email: USER_A_EMAIL,
        planId: 'pro',
        billingCycle: 'monthly',
        priceId: 'pri_01promonthlylivetest',
        currency: 'USD',
        consentVersion: VALID_CONSENT.version,
        nowSeconds: issuedAt,
      });

      const res = await handleHandoffRedeemRequest(
        new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
          method: 'POST',
          headers: {
            host: 'pay.sovereignapp.pro',
            origin: MUTABLE_CHECKOUT_ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ handoffToken: token }),
        }),
        {
          replayStore: handoffLib.createMemoryReplayStore(),
          nowSeconds: issuedAt + 10,
          isHostApproved: async () => true,
          lookupAdminUser: async () => ({ id: USER_A_ID, email: USER_A_EMAIL, emailConfirmed: true }),
          createTransaction: async (opts) => ({ id: badId, url: 'https://pay.sovereignapp.pro/pay', priceId: opts.priceId }),
        },
      );

      assert.equal(res.status, 502);
      const data = await res.json();
      assert.equal(data.returnUrls.failed, 'https://sovereignapp.pro/pricing?payment=failed&plan=pro');
    }
  });
});

describe('invalid user, invalid plan, cross-user isolation & CSRF/approval gates', () => {
  test('rejects unauthenticated, invalid-session, unconfirmed-email, invalid-plan and invalid-currency requests', async () => {
    const post = (body, auth) => handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      { isHostApproved: async () => true },
    );

    assert.equal((await post({ planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT })).status, 401);
    assert.equal((await post({ planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT }, 'bad-token')).status, 401);
    assert.equal((await post({ planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT }, 'unconfirmed-user-token')).status, 403);
    assert.equal((await post({ planId: 'unknown_plan', billingCycle: 'monthly', consent: VALID_CONSENT }, USER_A_ACCESS_TOKEN)).status, 400);
    assert.equal((await post({ planId: 'pro', billingCycle: 'once', consent: VALID_CONSENT }, USER_A_ACCESS_TOKEN)).status, 400);
    assert.equal((await post({ planId: 'pro', billingCycle: 'monthly', currency: 'EUR', consent: VALID_CONSENT }, USER_A_ACCESS_TOKEN)).status, 400);
    assert.equal((await post({ planId: 'pro', billingCycle: 'monthly' }, USER_A_ACCESS_TOKEN)).status, 400);
  });

  test('prevents cross-user session access on both handoff creation and redemption', async () => {
    // User A tries to mint a handoff for User B
    const badMint = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ userId: USER_B_ID, planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async () => true },
    );
    assert.equal(badMint.status, 403);

    // Token minted for User A, User B attempts to redeem it with User B's Bearer token or userId override
    const issuedAt = 1_800_000_000;
    const { token } = handoffLib.signCheckoutHandoffToken({
      audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      priceId: 'pri_01promonthlylivetest',
      currency: 'USD',
      consentVersion: VALID_CONSENT.version,
      nowSeconds: issuedAt,
    });

    const replayStore = handoffLib.createMemoryReplayStore();
    const deps = {
      replayStore,
      nowSeconds: issuedAt + 5,
      isHostApproved: async () => true,
      lookupAdminUser: async () => ({ id: USER_A_ID, email: USER_A_EMAIL, emailConfirmed: true }),
      createTransaction: async () => { throw new Error('must not create transaction on cross-user attempt'); },
    };

    const crossBearer = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: 'pay.sovereignapp.pro',
          origin: MUTABLE_CHECKOUT_ORIGIN,
          authorization: `Bearer ${USER_B_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: token }),
      }),
      deps,
    );
    assert.equal(crossBearer.status, 403);

    const crossBody = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: 'pay.sovereignapp.pro',
          origin: MUTABLE_CHECKOUT_ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: token, userId: USER_B_ID }),
      }),
      deps,
    );
    assert.equal(crossBody.status, 403);
  });

  test('enforces CSRF Origin, Host matching and Paddle Live domain approval gate', async () => {
    const issuedAt = 1_800_000_000;
    const { token } = handoffLib.signCheckoutHandoffToken({
      audienceOrigin: MUTABLE_CHECKOUT_ORIGIN,
      userId: USER_A_ID,
      email: USER_A_EMAIL,
      planId: 'pro',
      billingCycle: 'monthly',
      priceId: 'pri_01promonthlylivetest',
      currency: 'USD',
      consentVersion: VALID_CONSENT.version,
      nowSeconds: issuedAt,
    });

    // Wrong CSRF Origin
    const badOrigin = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: { host: 'pay.sovereignapp.pro', origin: 'https://evil.example', 'content-type': 'application/json' },
        body: JSON.stringify({ handoffToken: token }),
      }),
      { replayStore: handoffLib.createMemoryReplayStore(), nowSeconds: issuedAt + 5, isHostApproved: async () => true },
    );
    assert.equal(badOrigin.status, 403);

    // Wrong Host header
    const badHost = await handleHandoffRedeemRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff/redeem', {
        method: 'POST',
        headers: { host: 'sovereignapp.pro', origin: MUTABLE_CHECKOUT_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ handoffToken: token }),
      }),
      { replayStore: handoffLib.createMemoryReplayStore(), nowSeconds: issuedAt + 5, isHostApproved: async () => true },
    );
    assert.equal(badHost.status, 403);

    // Unapproved domain in Paddle Live -> fail closed 503
    const unapproved = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_CHECKOUT_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: { host: 'pay.sovereignapp.pro', origin: MUTABLE_CHECKOUT_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ handoffToken: token }),
      }),
      { replayStore: handoffLib.createMemoryReplayStore(), nowSeconds: issuedAt + 5, isHostApproved: async () => false },
    );
    assert.equal(unapproved.status, 503);
  });
});

describe('return URL restriction & webhook-only fulfillment', () => {
  test('restricts return URLs strictly to https://sovereignapp.pro', () => {
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('https://sovereignapp.pro/welcome?payment=success'), true);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('https://sovereignapp.pro/pricing?payment=cancelled'), true);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('https://evil.example/welcome'), false);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('http://sovereignapp.pro/welcome'), false);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl(`https://${IMMUTABLE_APPROVED_HOST}/welcome`), false);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('javascript:alert(1)'), false);
    assert.equal(handoffLib.isAllowedCanonicalReturnUrl('https://sovereignapp.pro/dashboard'), false);
  });

  test('UpgradeSuccess never grants credits on browser redirect; webhook verifies signature and enforces idempotency', async () => {
    const welcomeSrc = fs.readFileSync(path.join(root, 'src/pages/UpgradeSuccess.tsx'), 'utf8');
    assert.match(welcomeSrc, /pollBillingActivation/);
    assert.match(welcomeSrc, /Nothing is unlocked until payment is verified/);
    assert.equal(/apply_subscription_entitlements|grant_single_pass/i.test(welcomeSrc), false);

    // Webhook signature verification: invalid signature rejected with 401
    const eventPayload = JSON.stringify({
      event_id: 'evt_01handoff_single_pass_001',
      event_type: 'transaction.completed',
      occurred_at: '2026-12-26T17:00:00Z',
      data: {
        id: 'txn_01handoff_pass_001',
        status: 'completed',
        customer_id: 'ctm_01test_001',
        items: [{ price: { id: 'pri_01singlepasslivetest' }, quantity: 1 }],
        custom_data: { user_id: USER_A_ID, email: USER_A_EMAIL, plan_id: 'single_pass' },
      },
    });

    const badWebhook = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'paddle-signature': 'ts=1;h1=deadbeef' },
      body: eventPayload,
    }));
    assert.equal(badWebhook.status, 401);

    // Valid signature + idempotent replay check
    const seenEvents = new Set();
    let grantCalls = 0;
    mockSupabaseAuthFetch(async (url, init) => {
      if (url.includes('/rest/v1/billing_events') && (!init?.method || init.method === 'GET')) {
        const isSeen = seenEvents.has('evt_01handoff_single_pass_001');
        return new Response(JSON.stringify(isSeen ? [{ id: 'row-1' }] : []), { status: 200 });
      }
      if (url.includes('/rest/v1/billing_events') && init?.method === 'POST') {
        seenEvents.add('evt_01handoff_single_pass_001');
        return new Response(null, { status: 201 });
      }
      if (url.includes(`/auth/v1/admin/users/${USER_A_ID}`)) {
        return new Response(JSON.stringify({
          id: USER_A_ID,
          email: USER_A_EMAIL,
          email_confirmed_at: '2026-12-01T00:00:00Z',
        }), { status: 200 });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: USER_A_ID, user_id: USER_A_ID }]), { status: 200 });
      }
      if (url.includes('/rest/v1/pending_pass_grants') && init?.method === 'POST') {
        return new Response(null, { status: 201 });
      }
      if (url.includes('/rest/v1/pending_pass_grants') && init?.method === 'PATCH') {
        return new Response(JSON.stringify([{ id: 'claim-1' }]), { status: 200 });
      }
      if (url.includes('/rest/v1/rpc/grant_single_pass')) {
        grantCalls += 1;
        return new Response(JSON.stringify(1), { status: 200 });
      }
      throw new Error(`Unexpected Supabase call: ${init?.method || 'GET'} ${url}`);
    });

    const sig = signPaddleWebhook(eventPayload, WEBHOOK_SECRET);
    const firstWh = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'paddle-signature': sig },
      body: eventPayload,
    }));
    assert.equal(firstWh.status, 200);
    assert.equal(grantCalls, 1);

    const dupWh = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'paddle-signature': sig },
      body: eventPayload,
    }));
    assert.equal(dupWh.status, 200);
    const dupBody = await dupWh.json();
    assert.equal(dupBody.duplicate, true);
    assert.equal(grantCalls, 1, 'duplicate webhook event must never double-grant credits');
  });
});

describe('dedicated checkout subdomain isolation (pay.sovereignapp.pro)', () => {
  test('blocks general application, B2B, AI, extension and webhook API routes on pay.sovereignapp.pro', async () => {
    const blockedRoutes = [
      ['/api/generate-cv', 'POST'],
      ['/api/proposal', 'POST'],
      ['/api/batch/evaluate', 'POST'],
      ['/api/billing/checkout', 'POST'],
      ['/api/billing/handoff', 'POST'],
      ['/api/billing/webhook', 'POST'],
      ['/api/extension/status', 'GET'],
      ['/api/growth/events', 'POST'],
    ];
    for (const [route, method] of blockedRoutes) {
      const res = await apiIndex.fetch(new Request(`https://pay.sovereignapp.pro${route}`, {
        method,
        headers: { host: 'pay.sovereignapp.pro' },
      }));
      assert.equal(res.status, 403, `${route} must be refused on pay.sovereignapp.pro`);
    }

    const liveness = await apiIndex.fetch(new Request('https://pay.sovereignapp.pro/api', {
      method: 'GET',
      headers: { host: 'pay.sovereignapp.pro' },
    }));
    assert.equal(liveness.status, 200);
  });

  test('index.html and App.tsx restrict pay.sovereignapp.pro to /pay and public compliance pages', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.match(html, /host === 'pay\.sovereignapp\.pro'/);
    assert.match(html, /p === '\/pay'/);
    assert.match(html, /location\.replace\('https:\/\/sovereignapp\.pro' \+ location\.pathname \+ location\.search \+ location\.hash\)/);

    const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    assert.match(app, /CheckoutHostGuard/);
    assert.match(app, /CHECKOUT_HOST_ALLOWED_PATHS/);
    assert.match(app, /host === 'pay\.sovereignapp\.pro'/);
  });

  test('vercel.json excludes handoff endpoints from wildcard CORS and sets X-Robots-Tag only on pay.sovereignapp.pro', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
    const wildcardBlocks = cfg.headers.filter((b) =>
      b.headers?.some((h) => h.key.toLowerCase() === 'access-control-allow-origin' && h.value === '*'),
    );
    assert.equal(wildcardBlocks.length, 1);
    const wildcardRegex = new RegExp(`^${wildcardBlocks[0].source}$`);
    assert.equal(wildcardRegex.test('/api/billing/handoff'), false, '/api/billing/handoff must not get wildcard CORS');
    assert.equal(wildcardRegex.test('/api/billing/handoff/redeem'), false, '/api/billing/handoff/redeem must not get wildcard CORS');
    assert.equal(wildcardRegex.test('/api/billing/checkout'), true, 'non-handoff API routes retain existing CORS');
    assert.equal(wildcardRegex.test('/api/extension/status'), true, 'extension API routes retain existing CORS');

    const robotsBlocks = cfg.headers.filter((b) =>
      b.headers?.some((h) => h.key.toLowerCase() === 'x-robots-tag'),
    );
    assert.equal(robotsBlocks.length, 1);
    assert.deepEqual(robotsBlocks[0].has, [{ type: 'host', value: 'pay.sovereignapp.pro' }]);
    assert.equal(
      robotsBlocks[0].headers.find((h) => h.key.toLowerCase() === 'x-robots-tag')?.value,
      'noindex, nofollow',
    );
  });

  test('signed-out handoff clicks and dedicated checkout host clicks route to https://sovereignapp.pro/auth preserving plan/cycle without falling through', () => {
    const btnSrc = fs.readFileSync(path.join(root, 'src/components/checkout/CheckoutButton.tsx'), 'utf8');
    assert.match(btnSrc, /if \(isOnDedicatedCheckoutHost\(\)\)/);
    assert.match(btnSrc, /if \(isHandoffCheckoutEnabled\(\)\)/);
    assert.match(btnSrc, /if \(!session\?\.access_token\)/);
    assert.match(btnSrc, /buildHandoffAuthRedirectUrl\(resolvedPlanId, resolvedCycle\)/);
    assert.doesNotMatch(btnSrc, /if \(isHandoffCheckoutEnabled\(\) && session\?\.access_token\)/);

    const clientSrc = fs.readFileSync(path.join(root, 'src/lib/billing/handoffClient.ts'), 'utf8');
    assert.match(clientSrc, /export function isOnDedicatedCheckoutHost/);
    assert.match(clientSrc, /export function buildHandoffAuthRedirectUrl/);
    assert.match(clientSrc, /new URL\(`\$\{CANONICAL_RETURN_ORIGIN\}\/auth`\)/);
    assert.match(clientSrc, /\/pricing\?plan=/);
  });

  test('config-check on sovereignapp.pro reports checkoutReady only when configured mutable handoff domain is approved and secret is set', async () => {
    const allPrices = {
      PADDLE_PRICE_STARTER_MONTHLY: 'pri_stdm',
      PADDLE_PRICE_STARTER_ANNUAL: 'pri_stdy',
      PADDLE_PRICE_PRO_MONTHLY: 'pri_prom',
      PADDLE_PRICE_PRO_ANNUAL: 'pri_proy',
      PADDLE_PRICE_ELITE_MONTHLY: 'pri_elitem',
      PADDLE_PRICE_ELITE_ANNUAL: 'pri_elitey',
      PADDLE_PRICE_AGENCY_MONTHLY: 'pri_agencym',
      PADDLE_PRICE_AGENCY_ANNUAL: 'pri_agencyy',
      PADDLE_PRICE_SINGLE_PASS: 'pri_pass',
      VITE_PADDLE_CLIENT_TOKEN: 'live_clienttoken123',
      VERCEL_ENV: 'production',
      VITE_SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_URL: 'https://test.supabase.co',
    };
    const extraKeys = Object.keys(allPrices);
    const prevExtra = Object.fromEntries(extraKeys.map((k) => [k, process.env[k]]));
    Object.assign(process.env, allPrices);

    const mockPaddleApproval = (domains) => {
      globalThis.fetch = async (input) => {
        const href = String(input);
        if (href.includes('/checkout-domains')) {
          return new Response(JSON.stringify({ data: domains }), { status: 200 });
        }
        if (href.includes('/verifications')) {
          return new Response(JSON.stringify({
            data: [{ verification_type: 'onboarding', status: 'completed', updated_at: '2026-12-20T02:27:23.409Z' }],
          }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      };
    };

    try {
      // pay.sovereignapp.pro still action_required -> checkoutReady MUST stay false
      mockPaddleApproval([
        { domain: 'sovereignapp.pro', status: 'rejected' },
        { domain: 'pay.sovereignapp.pro', status: 'action_required' },
      ]);
      const pending = await (await configCheckApi.fetch(
        new Request('https://sovereignapp.pro/api/billing/config-check', { headers: { host: 'sovereignapp.pro' } }),
      )).json();
      assert.equal(pending.checkoutReady, false);

      // pay.sovereignapp.pro approved + onboarding completed + handoff secret set -> checkoutReady true on apex and pay host
      mockPaddleApproval([
        { domain: 'sovereignapp.pro', status: 'rejected' },
        { domain: 'pay.sovereignapp.pro', status: 'approved' },
      ]);
      const readyApex = await (await configCheckApi.fetch(
        new Request('https://sovereignapp.pro/api/billing/config-check', { headers: { host: 'sovereignapp.pro' } }),
      )).json();
      assert.equal(readyApex.checkoutReady, true);

      const readyPay = await (await configCheckApi.fetch(
        new Request('https://pay.sovereignapp.pro/api/billing/config-check', { headers: { host: 'pay.sovereignapp.pro' } }),
      )).json();
      assert.equal(readyPay.checkoutReady, true);

      // Missing handoff secret -> apex fails closed even if pay.sovereignapp.pro is approved
      delete process.env.CHECKOUT_HANDOFF_SECRET;
      const noSecret = await (await configCheckApi.fetch(
        new Request('https://sovereignapp.pro/api/billing/config-check', { headers: { host: 'sovereignapp.pro' } }),
      )).json();
      assert.equal(noSecret.checkoutReady, false);
    } finally {
      for (const k of extraKeys) {
        if (prevExtra[k] === undefined) delete process.env[k];
        else process.env[k] = prevExtra[k];
      }
    }
  });

  test('handoff endpoints fail closed when Production env vars are unset', async () => {
    delete process.env.CHECKOUT_HANDOFF_ORIGIN;
    delete process.env.CHECKOUT_HANDOFF_SECRET;

    const mint = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ planId: 'pro', billingCycle: 'monthly', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async () => true },
    );
    assert.equal(mint.status, 503);

    const redeem = await handleHandoffRedeemRequest(
      new Request('https://pay.sovereignapp.pro/api/billing/handoff/redeem', {
        method: 'POST',
        headers: {
          host: 'pay.sovereignapp.pro',
          origin: 'https://pay.sovereignapp.pro',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: 'v1.fake.token' }),
      }),
      { replayStore: handoffLib.createMemoryReplayStore(), isHostApproved: async () => true },
    );
    assert.equal(redeem.status, 503);
  });
});

describe('mutable Vercel project alias checkout host (sovere-gn-son-vers-yon-...vercel.app)', () => {
  function runIndexRedirectGuard({ hostname, pathname, search = '', hash = '', vercelEnv = 'production', handoffOrigin = '' }) {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const rawScript = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
    const compiled = rawScript
      .replaceAll('%VITE_VERCEL_ENV%', vercelEnv)
      .replaceAll('%VITE_VERCEL_TARGET_ENV%', vercelEnv)
      .replaceAll('%VITE_CHECKOUT_HANDOFF_ORIGIN%', handoffOrigin);

    let redirectedTo = null;
    const context = vm.createContext({
      URL,
      location: {
        hostname,
        pathname,
        search,
        hash,
        replace(target) {
          redirectedTo = target;
        },
      },
    });
    vm.runInContext(compiled, context);
    return redirectedTo;
  }

  test('server and client accept the mutable project alias while continuing to reject immutable deployment hashes (chml46895 & b9rvd8u4q)', () => {
    assert.equal(handoffLib.isImmutableDeploymentHost(MUTABLE_VERCEL_ALIAS_HOST), false);
    assert.equal(handoffLib.resolveCheckoutHandoffOrigin(MUTABLE_VERCEL_ALIAS_ORIGIN).ok, true);
    assert.equal(paddleClientCfg.isImmutableDeploymentHost(MUTABLE_VERCEL_ALIAS_HOST), false);
    assert.deepEqual(paddleClientCfg.parseMutableCheckoutOrigin(MUTABLE_VERCEL_ALIAS_ORIGIN), {
      origin: MUTABLE_VERCEL_ALIAS_ORIGIN,
      hostname: MUTABLE_VERCEL_ALIAS_HOST,
    });

    for (const immutableHost of [IMMUTABLE_APPROVED_HOST, IMMUTABLE_B9R_HOST]) {
      assert.equal(handoffLib.isImmutableDeploymentHost(immutableHost), true);
      const resolved = handoffLib.resolveCheckoutHandoffOrigin(`https://${immutableHost}`);
      assert.equal(resolved.ok, false);
      assert.equal(resolved.immutableDeployment, true);
      assert.equal(paddleClientCfg.isImmutableDeploymentHost(immutableHost), true);
      assert.equal(paddleClientCfg.parseMutableCheckoutOrigin(`https://${immutableHost}`), null);
    }
  });

  test('index.html inline guard and main.tsx helper allow /pay and compliance pages on the configured alias and redirect normal app routes to https://sovereignapp.pro', () => {
    const allowedPages = ['/', '/pay', '/pricing', '/features', '/terms', '/privacy', '/refund', '/contact'];
    for (const page of allowedPages) {
      const redirected = runIndexRedirectGuard({
        hostname: MUTABLE_VERCEL_ALIAS_HOST,
        pathname: page,
        search: page === '/pay' ? '?handoff=v1.abc.def' : '',
        handoffOrigin: MUTABLE_VERCEL_ALIAS_ORIGIN,
      });
      assert.equal(redirected, null, `${page} must open directly on configured alias`);
      assert.equal(
        paddleClientCfg.shouldStayOnCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, page, MUTABLE_VERCEL_ALIAS_ORIGIN),
        true,
        `main.tsx guard must allow ${page} on configured alias`,
      );
    }

    const appRoutes = ['/dashboard', '/auth', '/b2b', '/settings/billing', '/admin', '/cv-builder', '/proposals'];
    for (const route of appRoutes) {
      const redirected = runIndexRedirectGuard({
        hostname: MUTABLE_VERCEL_ALIAS_HOST,
        pathname: route,
        search: '?tab=1',
        hash: '#top',
        handoffOrigin: MUTABLE_VERCEL_ALIAS_ORIGIN,
      });
      assert.equal(
        redirected,
        `https://sovereignapp.pro${route}?tab=1#top`,
        `${route} must still redirect to canonical apex`,
      );
      assert.equal(
        paddleClientCfg.shouldStayOnCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, route, MUTABLE_VERCEL_ALIAS_ORIGIN),
        false,
        `main.tsx guard must redirect ${route} to apex`,
      );
    }

    // Without matching VITE_CHECKOUT_HANDOFF_ORIGIN, even /pay on the alias redirects to apex.
    assert.equal(
      runIndexRedirectGuard({
        hostname: MUTABLE_VERCEL_ALIAS_HOST,
        pathname: '/pay',
        handoffOrigin: MUTABLE_CHECKOUT_ORIGIN,
      }),
      'https://sovereignapp.pro/pay',
    );

    // Immutable deployment hostnames are ALWAYS redirected even if misconfigured in VITE_CHECKOUT_HANDOFF_ORIGIN.
    assert.equal(
      runIndexRedirectGuard({
        hostname: IMMUTABLE_B9R_HOST,
        pathname: '/pay',
        handoffOrigin: `https://${IMMUTABLE_B9R_HOST}`,
      }),
      'https://sovereignapp.pro/pay',
    );
    assert.equal(
      paddleClientCfg.shouldStayOnCheckoutHost(IMMUTABLE_B9R_HOST, '/pay', `https://${IMMUTABLE_B9R_HOST}`),
      false,
    );
  });

  test('Paddle.js liveCheckoutHostAllowed permits the configured mutable alias and refuses unconfigured, evil, or immutable hosts', () => {
    assert.equal(paddleClientCfg.isAllowedLiveCheckoutHost('sovereignapp.pro', ''), true);
    assert.equal(paddleClientCfg.isAllowedLiveCheckoutHost('pay.sovereignapp.pro', ''), true);
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, MUTABLE_VERCEL_ALIAS_ORIGIN),
      true,
    );
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, ''),
      false,
    );
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, MUTABLE_CHECKOUT_ORIGIN),
      false,
    );
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost(IMMUTABLE_B9R_HOST, `https://${IMMUTABLE_B9R_HOST}`),
      false,
    );
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost('evil.example', MUTABLE_VERCEL_ALIAS_ORIGIN),
      false,
    );
    assert.equal(
      paddleClientCfg.isAllowedLiveCheckoutHost(MUTABLE_VERCEL_ALIAS_HOST, `http://${MUTABLE_VERCEL_ALIAS_HOST}`),
      false,
    );
  });

  test('full handoff mint, single-use redeem, Paddle approval gate, config-check and API isolation work on the mutable Vercel alias', async () => {
    process.env.CHECKOUT_HANDOFF_ORIGIN = MUTABLE_VERCEL_ALIAS_ORIGIN;
    const issuedAt = 1_800_000_000;

    // 1. Unapproved alias MUST fail closed (503) at mint
    const unapprovedMint = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ planId: 'single_pass', billingCycle: 'once', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async () => false, nowSeconds: issuedAt },
    );
    assert.equal(unapprovedMint.status, 503);

    // 2. Approved alias mints a 120s signed handoff URL targeted strictly at the alias
    const mintRes = await handleHandoffRequest(
      new Request('https://sovereignapp.pro/api/billing/handoff', {
        method: 'POST',
        headers: {
          host: 'sovereignapp.pro',
          origin: 'https://sovereignapp.pro',
          authorization: `Bearer ${USER_A_ACCESS_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ planId: 'single_pass', billingCycle: 'once', consent: VALID_CONSENT }),
      }),
      { isHostApproved: async (host) => host === MUTABLE_VERCEL_ALIAS_HOST, nowSeconds: issuedAt },
    );
    assert.equal(mintRes.status, 200);
    const mintBody = await mintRes.json();
    assert.ok(mintBody.handoffUrl.startsWith(`${MUTABLE_VERCEL_ALIAS_ORIGIN}/pay?handoff=v1.`));
    assert.equal(mintBody.expiresInSeconds, 120);

    // 3. Wrong origin on redeem is rejected (403)
    const replayStore = handoffLib.createMemoryReplayStore();
    const badOriginRedeem = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_VERCEL_ALIAS_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: MUTABLE_VERCEL_ALIAS_HOST,
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: mintBody.handoffToken }),
      }),
      { replayStore, nowSeconds: issuedAt + 5, isHostApproved: async () => true },
    );
    assert.equal(badOriginRedeem.status, 403);

    // 4. Valid origin + approved alias redeems once and sets checkout.url to alias/pay
    let capturedCheckoutUrl = null;
    const redeemDeps = {
      replayStore,
      nowSeconds: issuedAt + 10,
      isHostApproved: async (host) => host === MUTABLE_VERCEL_ALIAS_HOST,
      lookupAdminUser: async () => ({ id: USER_A_ID, email: USER_A_EMAIL, emailConfirmed: true }),
      createTransaction: async (opts) => {
        capturedCheckoutUrl = opts.checkoutUrl;
        return { id: 'txn_01mutablealias999999', url: `${MUTABLE_VERCEL_ALIAS_ORIGIN}/pay?_ptxn=txn_01mutablealias999999`, priceId: opts.priceId };
      },
    };
    const okRedeem = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_VERCEL_ALIAS_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: MUTABLE_VERCEL_ALIAS_HOST,
          origin: MUTABLE_VERCEL_ALIAS_ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: mintBody.handoffToken }),
      }),
      redeemDeps,
    );
    assert.equal(okRedeem.status, 200);
    assert.equal(capturedCheckoutUrl, `${MUTABLE_VERCEL_ALIAS_ORIGIN}/pay`);
    const okBody = await okRedeem.json();
    assert.equal(okBody.transactionId, 'txn_01mutablealias999999');
    assert.equal(
      okBody.returnUrls.success,
      'https://sovereignapp.pro/welcome?payment=success&plan=single_pass&checkout_id=txn_01mutablealias999999',
    );

    // 5. Replayed token is rejected (409)
    const replay = await handleHandoffRedeemRequest(
      new Request(`${MUTABLE_VERCEL_ALIAS_ORIGIN}/api/billing/handoff/redeem`, {
        method: 'POST',
        headers: {
          host: MUTABLE_VERCEL_ALIAS_HOST,
          origin: MUTABLE_VERCEL_ALIAS_ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ handoffToken: mintBody.handoffToken }),
      }),
      redeemDeps,
    );
    assert.equal(replay.status, 409);

    // 6. General/AI/B2B/webhook/checkout API routes are blocked (403) on the alias
    for (const [route, method] of [['/api/generate-cv', 'POST'], ['/api/billing/checkout', 'POST'], ['/api/billing/webhook', 'POST'], ['/api/batch/evaluate', 'POST']]) {
      const blocked = await apiIndex.fetch(new Request(`${MUTABLE_VERCEL_ALIAS_ORIGIN}${route}`, {
        method,
        headers: { host: MUTABLE_VERCEL_ALIAS_HOST },
      }));
      assert.equal(blocked.status, 403, `${route} must be blocked on checkout alias`);
    }
    const liveness = await apiIndex.fetch(new Request(`${MUTABLE_VERCEL_ALIAS_ORIGIN}/api`, {
      method: 'GET',
      headers: { host: MUTABLE_VERCEL_ALIAS_HOST },
    }));
    assert.equal(liveness.status, 200);
  });
});
