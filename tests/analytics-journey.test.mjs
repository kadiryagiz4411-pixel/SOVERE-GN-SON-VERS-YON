/**
 * Complete Analytics & User Journey Verification Suite
 *
 * Verifies:
 * 1. Consent Mode v2 gating (blocks custom events until granted; skips /pay & pay.sovereignapp.pro)
 * 2. Strict PII scrubbing & sensitive URL/query/path filtering (preserves UTMs)
 * 3. Deduplication & zero duplicate page_view on SPA navigation
 * 4. UTM attribution preservation across React Router SPA transitions
 * 5. Retention & repeat counters (returning_user, repeat_cv_action, repeat_proposal_action)
 * 6. Server-only enforcement for purchase_completed / subscription_started / subscription_cancelled
 * 7. Paddle webhook verified GA4 Measurement Protocol + growth_events delivery (no fake purchases)
 * 8. Complete 26-event journey wiring audit across source files
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function createStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function setupBrowserEnv({
  href = 'https://sovereignapp.pro/',
  referrer = '',
  consent = 'granted',
} = {}) {
  const local = createStorage();
  const session = createStorage();
  if (consent) local.setItem('sovereign_cookie_consent_v1', consent);

  const parsed = new URL(href);
  const calls = [];
  const listeners = new Map();
  globalThis.localStorage = local;
  globalThis.sessionStorage = session;
  globalThis.document = { referrer };
  globalThis.window = {
    location: {
      href: parsed.href,
      origin: parsed.origin,
      hostname: parsed.hostname,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
    },
    gtag: (...args) => calls.push(args),
    localStorage: local,
    sessionStorage: session,
    addEventListener: (type, fn) => {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (event) => {
      const set = listeners.get(event.type);
      if (set) {
        for (const fn of set) fn(event);
      }
      return true;
    },
  };
  return { calls, local, session };
}

const analytics = await import('../src/lib/analytics.ts');
const cookieConsent = await import('../src/lib/cookieConsent.ts');
const ga4Server = await import('../server/_lib/ga4Measurement.ts');
const webhookApi = (await import('../server/billing/webhook.ts')).default;

describe('1. Consent Mode v2, Privacy & URL Sanitization', () => {
  beforeEach(() => analytics.resetAnalyticsDedupForTests());

  test('blocks all custom GA4 events when cookie consent is denied or unset', () => {
    const { calls } = setupBrowserEnv({ consent: 'denied' });
    assert.equal(analytics.trackEvent('pricing_viewed', { plan_param: 'pro' }), false);
    assert.equal(calls.length, 0);

    const { calls: unsetCalls } = setupBrowserEnv({ consent: null });
    assert.equal(analytics.trackEvent('cv_created', { mode: 'generate' }), false);
    assert.equal(unsetCalls.length, 0);
  });

  test('sends sanitized GA4 event when cookie consent is granted', () => {
    const { calls } = setupBrowserEnv({
      href: 'https://sovereignapp.pro/cv-builder?ga_debug=1',
      consent: 'granted',
    });
    const sent = analytics.trackEvent('cv_created', { mode: 'generate', output_language: 'en' });
    assert.equal(sent, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'event');
    assert.equal(calls[0][1], 'cv_created');
    assert.equal(calls[0][2].page_path, '/cv-builder');
    assert.equal(calls[0][2].mode, 'generate');
    assert.equal(calls[0][2].debug_mode, true);
  });

  test('scrubs all PII keys and values while allowing sanitized utm_content only', () => {
    const clean = analytics.sanitizeAnalyticsParams({
      email: 'alice@example.com',
      full_name: 'Alice Smith',
      cv_text: 'Senior software engineer resume body...',
      proposal_text: 'Dear hiring manager...',
      content: 'raw document content must stay blocked',
      cv_content: 'raw cv content must stay blocked',
      body: 'raw body must stay blocked',
      token: 'secret-token',
      checkout_id: 'chk_12345',
      label: 'alice@example.com',
      source: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
      utm_content: 'hero_cta_v2',
      plan_id: 'pro',
      value: 16.99,
      is_guest: false,
    });
    assert.deepEqual(clean, {
      utm_content: 'hero_cta_v2',
      plan_id: 'pro',
      value: 16.99,
      is_guest: false,
    });

    // Even inside utm_content, PII values (email / JWT) are still scrubbed
    const piiUtm = analytics.sanitizeAnalyticsParams({
      utm_content: 'alice@example.com',
    });
    assert.deepEqual(piiUtm, {});
  });

  test('saveConsent dispatches sovereign:consent-updated, emits first-page entry events once on grant, and never emits on deny', () => {
    const { calls, local } = setupBrowserEnv({
      href: 'https://sovereignapp.pro/pricing?plan=pro&utm_source=google&utm_medium=cpc&utm_campaign=launch&utm_term=cv&utm_content=hero_v1',
      referrer: 'https://www.google.com/',
      consent: null,
    });
    // Mark user as previously seen > 24h ago so returning_user is also eligible once consent is granted
    local.setItem('sovereign_first_seen_at_v1', String(Date.now() - 25 * 60 * 60 * 1000));

    let lastPricingKey = null;
    const runEntry = () => {
      lastPricingKey = analytics.trackPageEntryEvents({
        pathname: window.location.pathname,
        search: window.location.search,
        href: window.location.href,
        referrer: document.referrer,
        isAuthenticated: false,
        lastPricingVisitKey: lastPricingKey,
      });
    };

    window.addEventListener(cookieConsent.CONSENT_UPDATED_EVENT, () => {
      if (cookieConsent.readConsent() === 'granted') {
        runEntry();
      }
    });

    // 1. Initial landing before consent -> 0 GA4 custom events
    runEntry();
    const customEvents = () => calls.filter((c) => c[0] === 'event');
    assert.equal(customEvents().length, 0);

    // 2. Reject consent -> still 0 custom events (only consent update call)
    cookieConsent.saveConsent('denied');
    assert.equal(customEvents().length, 0);

    // 3. Accept consent on the SAME page (no SPA navigation) -> traffic_source, pricing_viewed, returning_user fire once
    cookieConsent.saveConsent('granted');
    const afterGrant = customEvents();
    assert.deepEqual(
      afterGrant.map((c) => c[1]),
      ['traffic_source', 'pricing_viewed', 'returning_user'],
    );
    const trafficPayload = afterGrant[0][2];
    assert.equal(trafficPayload.utm_source, 'google');
    assert.equal(trafficPayload.utm_medium, 'cpc');
    assert.equal(trafficPayload.utm_campaign, 'launch');
    assert.equal(trafficPayload.utm_term, 'cv');
    assert.equal(trafficPayload.utm_content, 'hero_v1');
    assert.equal('source' in trafficPayload, false, 'traffic_source must never collide with product surface `source`');

    // 4. Re-granting consent on the same page MUST NOT duplicate any entry event
    cookieConsent.saveConsent('granted');
    assert.equal(customEvents().length, 3);

    // 5. Navigating to landing page `/` in SPA preserves UTMs and fires landing_page_view once (no duplicate traffic_source)
    window.location.href = 'https://sovereignapp.pro/';
    window.location.pathname = '/';
    window.location.search = '';
    runEntry();
    const afterNav = customEvents();
    assert.deepEqual(
      afterNav.map((c) => c[1]),
      ['traffic_source', 'pricing_viewed', 'returning_user', 'seo_landing_view', 'landing_page_view'],
    );
    assert.equal(afterNav[3][2].landing_path, '/');
    assert.equal(afterNav[4][2].utm_source, 'google');
    assert.equal(afterNav[4][2].utm_content, 'hero_v1');
    assert.equal('source' in afterNav[4][2], false);
  });

  test('sanitizes sensitive URLs, strips checkout/token query params, preserves UTMs, and blocks /pay', () => {
    assert.equal(analytics.sanitizeAnalyticsUrl('https://pay.sovereignapp.pro/pay?handoff=secret123'), null);
    assert.equal(analytics.sanitizeAnalyticsUrl('https://sovereignapp.pro/pay?_ptxn=txn_123'), null);

    const welcomeUrl = analytics.sanitizeAnalyticsUrl(
      'https://sovereignapp.pro/welcome?checkout_id=chk_999&token=abc&utm_source=google&utm_campaign=launch',
    );
    assert.equal(welcomeUrl, 'https://sovereignapp.pro/welcome?utm_source=google&utm_campaign=launch');

    assert.equal(analytics.sanitizeAnalyticsPath('/p/abc1234567890'), '/p/[token]');
    assert.equal(analytics.sanitizeAnalyticsPath('/share/my-secret-code'), '/share/[code]');
    assert.equal(analytics.sanitizeAnalyticsPath('/reports/client-report-1'), '/reports/[slug]');
  });

  test('refuses to send any browser analytics on /pay or pay.sovereignapp.pro', () => {
    const { calls } = setupBrowserEnv({
      href: 'https://pay.sovereignapp.pro/pay?handoff=tok_secret',
      consent: 'granted',
    });
    assert.equal(analytics.trackEvent('checkout_initiated', { plan_id: 'pro' }), false);
    assert.equal(calls.length, 0);

    const beforeSend = analytics.createVercelAnalyticsBeforeSend();
    assert.equal(beforeSend({ url: 'https://pay.sovereignapp.pro/pay?handoff=tok_secret' }), null);
    assert.deepEqual(
      beforeSend({ url: 'https://sovereignapp.pro/p/secret123?checkout_id=chk_1&utm_source=x' }),
      { url: 'https://sovereignapp.pro/p/[token]?utm_source=x' },
    );
  });

  test('index.html guards third-party Google tags on /pay and keeps Consent Mode default denied before AW config', () => {
    const html = read('index.html');
    assert.match(html, /window\.__sovereignSkipThirdPartyAnalytics/);
    assert.match(html, /pay\.sovereignapp\.pro/);
    const consentAt = html.indexOf("gtag('consent', 'default'");
    const configAt = html.indexOf("gtag('config', 'AW-");
    assert.ok(consentAt > 0 && configAt > consentAt);
  });
});

describe('2. SPA Attribution, Deduplication & Retention', () => {
  beforeEach(() => analytics.resetAnalyticsDedupForTests());

  test('preserves UTM attribution across React Router SPA navigation', () => {
    setupBrowserEnv({
      href: 'https://sovereignapp.pro/?utm_source=google&utm_medium=cpc&utm_campaign=cv_builder&gclid=test123',
      referrer: 'https://www.google.com/',
      consent: 'granted',
    });
    const first = analytics.captureTrafficAttribution();
    assert.equal(first.source, 'google');
    assert.equal(first.medium, 'cpc');
    assert.equal(first.campaign, 'cv_builder');
    assert.equal(first.gclid_present, true);
    assert.equal(first.landing_path, '/');

    // Navigate inside SPA to /pricing (no UTMs in URL) -> UTMs stay preserved in sessionStorage
    globalThis.window.location.href = 'https://sovereignapp.pro/pricing';
    globalThis.window.location.pathname = '/pricing';
    globalThis.window.location.search = '';
    const next = analytics.captureTrafficAttribution();
    assert.equal(next.source, 'google');
    assert.equal(next.medium, 'cpc');
    assert.equal(next.campaign, 'cv_builder');
  });

  test('suppresses rapid duplicate bursts and deduplicates once-per-session & confirmed signup events', () => {
    const { calls } = setupBrowserEnv({ consent: 'granted' });
    assert.equal(analytics.trackEvent('pricing_viewed', { plan_param: 'pro' }), true);
    assert.equal(analytics.trackEvent('pricing_viewed', { plan_param: 'pro' }), false);
    assert.equal(calls.length, 1);

    assert.equal(analytics.trackEventOncePerSession('landing_page_view', '/', { landing_path: '/' }), true);
    assert.equal(analytics.trackEventOncePerSession('landing_page_view', '/', { landing_path: '/' }), false);

    assert.equal(analytics.trackConfirmedSignupOnce({ userId: 'usr-123', method: 'google', emitSignUpAlso: true }), true);
    assert.equal(analytics.trackConfirmedSignupOnce({ userId: 'usr-123', method: 'google', emitSignUpAlso: true }), false);

    const names = calls.map((c) => c[1]);
    assert.deepEqual(names, ['pricing_viewed', 'landing_page_view', 'sign_up', 'signup_completed']);
  });

  test('tracks returning_user only on subsequent session and repeat CV/proposal actions from 2nd action onward', () => {
    const { calls, local } = setupBrowserEnv({ consent: 'granted' });
    // First visit sets first_seen_at -> does NOT fire returning_user immediately
    assert.equal(analytics.trackReturningUserOncePerSession(false), false);

    // Simulate returning 25 hours later
    local.setItem('sovereign_first_seen_at_v1', String(Date.now() - 25 * 60 * 60 * 1000));
    assert.equal(analytics.trackReturningUserOncePerSession(true), true);
    assert.equal(analytics.trackReturningUserOncePerSession(true), false);

    // 1st CV action -> no repeat_cv_action; 2nd CV action -> emits repeat_cv_action
    assert.equal(analytics.recordProductActionAndTrackRepeat('cv', 'created'), 1);
    assert.equal(calls.some((c) => c[1] === 'repeat_cv_action'), false);
    assert.equal(analytics.recordProductActionAndTrackRepeat('cv', 'optimized'), 2);
    assert.equal(calls.some((c) => c[1] === 'repeat_cv_action'), true);

    // 1st proposal action -> no repeat_proposal_action; 2nd -> emits repeat_proposal_action
    assert.equal(analytics.recordProductActionAndTrackRepeat('proposal', 'generated'), 1);
    assert.equal(calls.some((c) => c[1] === 'repeat_proposal_action'), false);
    assert.equal(analytics.recordProductActionAndTrackRepeat('proposal', 'refined'), 2);
    assert.equal(calls.some((c) => c[1] === 'repeat_proposal_action'), true);
  });

  test('AnalyticsTracker does not emit a duplicate manual page_view (GTM Enhanced Measurement handles SPA page_view)', () => {
    const tracker = read('src/components/analytics/AnalyticsTracker.tsx');
    assert.doesNotMatch(tracker, /trackEvent\(\s*['"]page_view['"]/);
    assert.match(tracker, /<Analytics beforeSend=\{vercelBeforeSend\} \/>/);
  });
});

describe('3. Payment Measurement Integrity (Server-Verified Only)', () => {
  const originalFetch = globalThis.fetch;
  const savedEnv = {};
  const ENV_KEYS = [
    'PADDLE_ENV',
    'PADDLE_API_KEY',
    'PADDLE_WEBHOOK_SECRET',
    'PADDLE_PRICE_SINGLE_PASS',
    'PADDLE_PRICE_PRO_MONTHLY',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'GA4_MEASUREMENT_ID',
    'GA4_API_SECRET',
    'GROWTH_SUPABASE_STORE',
    'GROWTH_STORE',
  ];

  beforeEach(() => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
    ga4Server.resetGa4MeasurementDedupForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test('browser trackEvent strictly refuses purchase_completed, subscription_started, and subscription_cancelled', () => {
    const { calls } = setupBrowserEnv({ consent: 'granted' });
    assert.equal(analytics.trackEvent('purchase_completed', { value: 16.99 }), false);
    assert.equal(analytics.trackEvent('subscription_started', { plan_id: 'pro' }), false);
    assert.equal(analytics.trackEvent('subscription_cancelled', { plan_id: 'pro' }), false);
    assert.equal(calls.length, 0);

    // UpgradeSuccess and CheckoutButton must never emit purchase_completed
    assert.doesNotMatch(read('src/pages/UpgradeSuccess.tsx'), /purchase_completed|trackEvent\(\s*['"]purchase['"]/);
    assert.doesNotMatch(read('src/components/checkout/CheckoutButton.tsx'), /purchase_completed|trackEvent\(\s*['"]purchase['"]/);
  });

  test('extractVerifiedPaddleMoney uses verified Paddle minor units + currency and falls back safely', () => {
    const fromTxn = ga4Server.extractVerifiedPaddleMoney(
      { currency_code: 'USD', details: { totals: { grand_total: '1699' } } },
      'pro',
      'monthly',
    );
    assert.deepEqual(fromTxn, { amountCents: 1699, currency: 'USD' });

    const fallback = ga4Server.extractVerifiedPaddleMoney({}, 'single_pass', 'once');
    assert.deepEqual(fallback, { amountCents: 199, currency: 'USD' });

    const cid = ga4Server.opaqueAnalyticsClientId('user-abc-123');
    assert.match(cid, /^\d+\.\d+$/);
    assert.equal(cid.includes('user-abc-123'), false);
  });

  test('Paddle webhook emits GA4 purchase + purchase_completed ONLY for verified paid transactions, never on unpaid or duplicates', async () => {
    const secret = 'pdl_ntfset_analytics_test_secret_0123456789abcdef';
    Object.assign(process.env, {
      PADDLE_ENV: 'production',
      PADDLE_API_KEY: 'pdl_live_apikey_test',
      PADDLE_WEBHOOK_SECRET: secret,
      PADDLE_PRICE_SINGLE_PASS: 'pri_01singlepasstest',
      PADDLE_PRICE_PRO_MONTHLY: 'pri_01promonthlytest',
      SUPABASE_URL: 'https://test.supabase.local',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
      GA4_MEASUREMENT_ID: 'G-FBS4JZCR68',
      GA4_API_SECRET: 'test-ga4-api-secret',
      GROWTH_STORE: 'memory',
    });

    const ga4Payloads = [];
    const seenEvents = new Set();
    let singlePassGranted = false;

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith('https://www.google-analytics.com/mp/collect')) {
        ga4Payloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/billing_events') && (!init?.method || init.method === 'GET')) {
        const match = /event_id=eq\.([^&]+)/.exec(url);
        const evId = match ? decodeURIComponent(match[1]) : '';
        return new Response(JSON.stringify(seenEvents.has(evId) ? [{ id: 1 }] : []), { status: 200 });
      }
      if (url.includes('/rest/v1/billing_events') && init?.method === 'POST') {
        const row = JSON.parse(String(init.body || '{}'));
        seenEvents.add(row.event_id);
        return new Response(JSON.stringify([row]), { status: 201 });
      }
      if (url.includes('/auth/v1/admin/users/')) {
        return new Response(JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'buyer@example.com',
          email_confirmed_at: '2026-12-01T00:00:00Z',
        }), { status: 200 });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: 'prof-1', user_id: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
      }
      if (url.includes('/rest/v1/pending_pass_grants') && init?.method === 'POST') {
        return new Response(JSON.stringify([{ id: 'ppg-1' }]), { status: 201 });
      }
      if (url.includes('/rest/v1/pending_pass_grants') && init?.method === 'PATCH') {
        if (singlePassGranted) return new Response(JSON.stringify([]), { status: 200 });
        return new Response(JSON.stringify([{ id: 'ppg-1' }]), { status: 200 });
      }
      if (url.includes('/rest/v1/rpc/grant_single_pass')) {
        singlePassGranted = true;
        return new Response(JSON.stringify(1), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const sign = (body) => {
      const ts = String(Math.floor(Date.now() / 1000));
      const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
      return `ts=${ts};h1=${h1}`;
    };

    const sendWebhook = (payload) => {
      const raw = JSON.stringify(payload);
      return webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(raw) },
        body: raw,
      }));
    };

    // 1. Unpaid/draft transaction -> MUST NOT trigger purchase_completed
    const unpaidRes = await sendWebhook({
      event_id: 'evt_unpaid_1',
      event_type: 'transaction.completed',
      occurred_at: new Date().toISOString(),
      data: {
        id: 'txn_unpaid_001',
        status: 'draft',
        currency_code: 'USD',
        details: { totals: { grand_total: '199' } },
        items: [{ price: { id: 'pri_01singlepasstest' } }],
        custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'single_pass' },
      },
    });
    assert.equal(unpaidRes.status, 200);
    assert.equal(ga4Payloads.length, 0);

    // 2. Payment failed -> MUST NOT trigger purchase_completed
    const failRes = await sendWebhook({
      event_id: 'evt_failed_1',
      event_type: 'transaction.payment_failed',
      occurred_at: new Date().toISOString(),
      data: { id: 'txn_failed_001', status: 'past_due' },
    });
    assert.equal(failRes.status, 200);
    assert.equal(ga4Payloads.length, 0);

    // 3. Verified paid Single Pass -> MUST emit GA4 purchase + purchase_completed with exact USD 1.99 & ZERO PII
    const paidRes = await sendWebhook({
      event_id: 'evt_paid_sp_1',
      event_type: 'transaction.completed',
      occurred_at: new Date().toISOString(),
      data: {
        id: 'txn_paid_sp_001',
        status: 'completed',
        currency_code: 'USD',
        customer_id: 'ctm_test_1',
        details: { totals: { grand_total: '199' } },
        items: [{ price: { id: 'pri_01singlepasstest' } }],
        custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'single_pass', email: 'buyer@example.com' },
      },
    });
    assert.equal(paidRes.status, 200);
    assert.equal(ga4Payloads.length, 1);
    const bodyText = JSON.stringify(ga4Payloads[0]);
    assert.equal(bodyText.includes('buyer@example.com'), false, 'GA4 payload must never contain buyer email');
    const eventNames = ga4Payloads[0].events.map((e) => e.name);
    assert.deepEqual(eventNames, ['purchase', 'purchase_completed']);
    assert.equal(ga4Payloads[0].events[0].params.transaction_id, 'txn_paid_sp_001');
    assert.equal(ga4Payloads[0].events[0].params.value, 1.99);
    assert.equal(ga4Payloads[0].events[0].params.currency, 'USD');

    // 4. Duplicate transaction under a second event_id -> grant_single_pass_credit returns 'duplicate' -> MUST NOT double-send purchase!
    const dupRes = await sendWebhook({
      event_id: 'evt_paid_sp_2_dup',
      event_type: 'transaction.paid',
      occurred_at: new Date().toISOString(),
      data: {
        id: 'txn_paid_sp_001',
        status: 'paid',
        currency_code: 'USD',
        customer_id: 'ctm_test_1',
        details: { totals: { grand_total: '199' } },
        items: [{ price: { id: 'pri_01singlepasstest' } }],
        custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'single_pass' },
      },
    });
    assert.equal(dupRes.status, 200);
    assert.equal(ga4Payloads.length, 1, 'Duplicate transaction must never emit a second purchase event');
  });

  test('Subscription transaction.paid + transaction.completed emit exactly one purchase + purchase_completed regardless of arrival order', async () => {
    const secret = 'pdl_ntfset_analytics_sub_order_secret_0123456789';

    const runOrder = async (order, subId, txnId) => {
      Object.assign(process.env, {
        PADDLE_ENV: 'production',
        PADDLE_API_KEY: 'pdl_live_apikey_test',
        PADDLE_WEBHOOK_SECRET: secret,
        PADDLE_PRICE_SINGLE_PASS: 'pri_01singlepasstest',
        PADDLE_PRICE_PRO_MONTHLY: 'pri_01promonthlytest',
        SUPABASE_URL: 'https://test.supabase.local',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
        GA4_MEASUREMENT_ID: 'G-FBS4JZCR68',
        GA4_API_SECRET: 'test-ga4-api-secret',
      });
      // Leave growth store unconfigured so this proves the entitlement `reason !== 'duplicate'` guard standalone.
      delete process.env.GROWTH_STORE;
      delete process.env.GROWTH_SUPABASE_STORE;

      const ga4Payloads = [];
      const seenEvents = new Set();
      const grantedKeys = new Set();

      globalThis.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url.startsWith('https://www.google-analytics.com/mp/collect')) {
          ga4Payloads.push(JSON.parse(String(init?.body || '{}')));
          return new Response(null, { status: 204 });
        }
        if (url.includes(`/subscriptions/${subId}`)) {
          return new Response(JSON.stringify({
            data: {
              id: subId,
              status: 'active',
              customer_id: 'ctm_sub_1',
              currency_code: 'USD',
              updated_at: '2026-12-27T18:00:00.000Z',
              billing_cycle: { interval: 'month', frequency: 1 },
              current_billing_period: { starts_at: '2026-12-27T18:00:00.000Z', ends_at: '2027-01-27T18:00:00.000Z' },
              items: [{ price: { id: 'pri_01promonthlytest', product_id: 'pro_test' } }],
              custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro' },
            },
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/billing_events') && (!init?.method || init.method === 'GET')) {
          const match = /event_id=eq\.([^&]+)/.exec(url);
          const evId = match ? decodeURIComponent(match[1]) : '';
          return new Response(JSON.stringify(seenEvents.has(evId) ? [{ id: 1 }] : []), { status: 200 });
        }
        if (url.includes('/rest/v1/billing_events') && init?.method === 'POST') {
          const row = JSON.parse(String(init.body || '{}'));
          seenEvents.add(row.event_id);
          return new Response(JSON.stringify([row]), { status: 201 });
        }
        if (url.includes('/auth/v1/admin/users/')) {
          return new Response(JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            email: 'sub-buyer@example.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/profiles')) {
          return new Response(JSON.stringify([{ id: 'prof-sub-1', user_id: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/apply_subscription_entitlements')) {
          const body = JSON.parse(String(init?.body || '{}'));
          const key = String(body.grant_key_input || '');
          const already = grantedKeys.has(key);
          grantedKeys.add(key);
          return new Response(JSON.stringify({
            applied: true,
            reason: already ? 'duplicate' : 'activation',
            paused: false,
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/record_paddle_subscription_details')) {
          return new Response(JSON.stringify({ updated: true }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const sign = (body) => {
        const ts = String(Math.floor(Date.now() / 1000));
        const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
        return `ts=${ts};h1=${h1}`;
      };

      for (let i = 0; i < order.length; i += 1) {
        const eventType = order[i];
        const raw = JSON.stringify({
          event_id: `evt_${subId}_${i}_${eventType}`,
          event_type: eventType,
          occurred_at: new Date().toISOString(),
          data: {
            id: txnId,
            subscription_id: subId,
            status: eventType === 'transaction.paid' ? 'paid' : 'completed',
            currency_code: 'USD',
            customer_id: 'ctm_sub_1',
            details: { totals: { grand_total: '1699' } },
            items: [{ price: { id: 'pri_01promonthlytest' } }],
            custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro', email: 'sub-buyer@example.com' },
          },
        });
        const res = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(raw) },
          body: raw,
        }));
        assert.equal(res.status, 200);
      }
      return ga4Payloads;
    };

    const orderPaidFirst = await runOrder(['transaction.paid', 'transaction.completed'], 'sub_order_1', 'txn_sub_order_1');
    assert.equal(orderPaidFirst.length, 1, 'transaction.paid -> transaction.completed must emit GA4 purchase once');
    assert.deepEqual(orderPaidFirst[0].events.map((e) => e.name), ['purchase', 'purchase_completed']);
    assert.equal(orderPaidFirst[0].events[0].params.transaction_id, 'txn_sub_order_1');
    assert.equal(orderPaidFirst[0].events[0].params.value, 16.99);
    assert.equal(orderPaidFirst[0].events[0].params.currency, 'USD');
    assert.equal(JSON.stringify(orderPaidFirst[0]).includes('sub-buyer@example.com'), false);

    const orderCompletedFirst = await runOrder(['transaction.completed', 'transaction.paid'], 'sub_order_2', 'txn_sub_order_2');
    assert.equal(orderCompletedFirst.length, 1, 'transaction.completed -> transaction.paid must emit GA4 purchase once');
    assert.deepEqual(orderCompletedFirst[0].events.map((e) => e.name), ['purchase', 'purchase_completed']);
    assert.equal(orderCompletedFirst[0].events[0].params.transaction_id, 'txn_sub_order_2');
    assert.equal(orderCompletedFirst[0].events[0].params.value, 16.99);
    assert.equal(orderCompletedFirst[0].events[0].params.currency, 'USD');

    // Order 3: subscription.created arrives BEFORE transaction.paid & transaction.completed
    // MUST emit subscription_started AND still emit exactly one purchase + purchase_completed (no event loss, no duplicate!)
    const runSubCreatedFirst = async () => {
      Object.assign(process.env, {
        PADDLE_ENV: 'production',
        PADDLE_API_KEY: 'pdl_live_apikey_test',
        PADDLE_WEBHOOK_SECRET: secret,
        PADDLE_PRICE_SINGLE_PASS: 'pri_01singlepasstest',
        PADDLE_PRICE_PRO_MONTHLY: 'pri_01promonthlytest',
        SUPABASE_URL: 'https://test.supabase.local',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
        GA4_MEASUREMENT_ID: 'G-FBS4JZCR68',
        GA4_API_SECRET: 'test-ga4-api-secret',
      });
      delete process.env.GROWTH_STORE;
      delete process.env.GROWTH_SUPABASE_STORE;

      const ga4Payloads = [];
      const seenEvents = new Set();
      const grantedKeys = new Set();

      globalThis.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        if (url.startsWith('https://www.google-analytics.com/mp/collect')) {
          ga4Payloads.push(JSON.parse(String(init?.body || '{}')));
          return new Response(null, { status: 204 });
        }
        if (url.includes('/subscriptions/sub_order_3')) {
          return new Response(JSON.stringify({
            data: {
              id: 'sub_order_3',
              status: 'active',
              customer_id: 'ctm_sub_3',
              currency_code: 'USD',
              updated_at: '2026-12-27T18:05:00.000Z',
              billing_cycle: { interval: 'month', frequency: 1 },
              current_billing_period: { starts_at: '2026-12-27T18:05:00.000Z', ends_at: '2027-01-27T18:05:00.000Z' },
              items: [{ price: { id: 'pri_01promonthlytest', product_id: 'pro_test' } }],
              custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro' },
            },
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/billing_events') && (!init?.method || init.method === 'GET')) {
          const match = /event_id=eq\.([^&]+)/.exec(url);
          const evId = match ? decodeURIComponent(match[1]) : '';
          return new Response(JSON.stringify(seenEvents.has(evId) ? [{ id: 1 }] : []), { status: 200 });
        }
        if (url.includes('/rest/v1/billing_events') && init?.method === 'POST') {
          const row = JSON.parse(String(init.body || '{}'));
          seenEvents.add(row.event_id);
          return new Response(JSON.stringify([row]), { status: 201 });
        }
        if (url.includes('/auth/v1/admin/users/')) {
          return new Response(JSON.stringify({
            id: '11111111-1111-4111-8111-111111111111',
            email: 'sub-buyer-3@example.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/profiles')) {
          return new Response(JSON.stringify([{ id: 'prof-sub-3', user_id: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/apply_subscription_entitlements')) {
          const body = JSON.parse(String(init?.body || '{}'));
          const key = String(body.grant_key_input || '');
          const already = grantedKeys.has(key);
          grantedKeys.add(key);
          return new Response(JSON.stringify({
            applied: true,
            reason: already ? 'duplicate' : 'activation',
            paused: false,
          }), { status: 200 });
        }
        if (url.includes('/rest/v1/rpc/record_paddle_subscription_details')) {
          return new Response(JSON.stringify({ updated: true }), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const sign = (body) => {
        const ts = String(Math.floor(Date.now() / 1000));
        const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
        return `ts=${ts};h1=${h1}`;
      };

      const deliveries = [
        {
          event_id: 'evt_sub3_created',
          event_type: 'subscription.created',
          data: { id: 'sub_order_3', status: 'active' },
        },
        {
          event_id: 'evt_sub3_paid',
          event_type: 'transaction.paid',
          data: {
            id: 'txn_sub_order_3',
            subscription_id: 'sub_order_3',
            status: 'paid',
            currency_code: 'USD',
            customer_id: 'ctm_sub_3',
            details: { totals: { grand_total: '1699' } },
            items: [{ price: { id: 'pri_01promonthlytest' } }],
            custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro' },
          },
        },
        {
          event_id: 'evt_sub3_completed',
          event_type: 'transaction.completed',
          data: {
            id: 'txn_sub_order_3',
            subscription_id: 'sub_order_3',
            status: 'completed',
            currency_code: 'USD',
            customer_id: 'ctm_sub_3',
            details: { totals: { grand_total: '1699' } },
            items: [{ price: { id: 'pri_01promonthlytest' } }],
            custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro' },
          },
        },
        // Even a second transaction.completed for the same txn_id under a different event_id MUST NOT duplicate purchase
        {
          event_id: 'evt_sub3_completed_replay',
          event_type: 'transaction.completed',
          data: {
            id: 'txn_sub_order_3',
            subscription_id: 'sub_order_3',
            status: 'completed',
            currency_code: 'USD',
            customer_id: 'ctm_sub_3',
            details: { totals: { grand_total: '1699' } },
            items: [{ price: { id: 'pri_01promonthlytest' } }],
            custom_data: { user_id: '11111111-1111-4111-8111-111111111111', plan_id: 'pro' },
          },
        },
      ];

      for (const item of deliveries) {
        const raw = JSON.stringify({ ...item, occurred_at: new Date().toISOString() });
        const res = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(raw) },
          body: raw,
        }));
        assert.equal(res.status, 200);
      }
      return ga4Payloads;
    };

    const orderSubFirst = await runSubCreatedFirst();
    const allNames = orderSubFirst.flatMap((p) => p.events.map((e) => e.name));
    assert.deepEqual(
      allNames,
      ['subscription_started', 'purchase', 'purchase_completed'],
      'subscription.created -> transaction.paid -> transaction.completed must emit subscription_started once and purchase + purchase_completed once',
    );
  });

  test('Subscription cancellation with null/unmapped tier uses unknown fallback and GA4 outage never fails Paddle webhook', async () => {
    const secret = 'pdl_ntfset_analytics_cancel_secret_0123456789';
    Object.assign(process.env, {
      PADDLE_ENV: 'production',
      PADDLE_API_KEY: 'pdl_live_apikey_test',
      PADDLE_WEBHOOK_SECRET: secret,
      PADDLE_PRICE_SINGLE_PASS: 'pri_01singlepasstest',
      PADDLE_PRICE_PRO_MONTHLY: 'pri_01promonthlytest',
      SUPABASE_URL: 'https://test.supabase.local',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
      GA4_MEASUREMENT_ID: 'G-FBS4JZCR68',
      GA4_API_SECRET: 'test-ga4-api-secret',
    });
    delete process.env.GROWTH_STORE;
    delete process.env.GROWTH_SUPABASE_STORE;

    const ga4Payloads = [];
    const seenEvents = new Set();
    let failGa4 = false;

    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith('https://www.google-analytics.com/mp/collect')) {
        if (failGa4) throw new Error('GA4 simulated network timeout');
        ga4Payloads.push(JSON.parse(String(init?.body || '{}')));
        return new Response(null, { status: 204 });
      }
      if (url.includes('/subscriptions/sub_cancel_')) {
        return new Response(JSON.stringify({
          data: {
            id: url.endsWith('sub_cancel_1') ? 'sub_cancel_1' : 'sub_cancel_2',
            status: 'canceled',
            customer_id: 'ctm_cancel_1',
            currency_code: 'USD',
            updated_at: '2026-12-27T18:10:00.000Z',
            // Unmapped archived price -> tier resolves to null
            items: [{ price: { id: 'pri_archived_unmapped_999', product_id: 'pro_archived' } }],
            custom_data: { user_id: '11111111-1111-4111-8111-111111111111' },
          },
        }), { status: 200 });
      }
      if (url.includes('/rest/v1/billing_events') && (!init?.method || init.method === 'GET')) {
        const match = /event_id=eq\.([^&]+)/.exec(url);
        const evId = match ? decodeURIComponent(match[1]) : '';
        return new Response(JSON.stringify(seenEvents.has(evId) ? [{ id: 1 }] : []), { status: 200 });
      }
      if (url.includes('/rest/v1/billing_events') && init?.method === 'POST') {
        const row = JSON.parse(String(init.body || '{}'));
        seenEvents.add(row.event_id);
        return new Response(JSON.stringify([row]), { status: 201 });
      }
      if (url.includes('/auth/v1/admin/users/')) {
        return new Response(JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'cancel-buyer@example.com',
          email_confirmed_at: '2026-12-01T00:00:00Z',
        }), { status: 200 });
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: 'prof-cancel-1', user_id: '11111111-1111-4111-8111-111111111111' }]), { status: 200 });
      }
      if (url.includes('/rest/v1/rpc/set_subscription_state')) {
        return new Response(JSON.stringify({ result: 'updated' }), { status: 200 });
      }
      if (url.includes('/rest/v1/rpc/record_paddle_subscription_details')) {
        return new Response(JSON.stringify({ updated: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const sign = (body) => {
      const ts = String(Math.floor(Date.now() / 1000));
      const h1 = crypto.createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
      return `ts=${ts};h1=${h1}`;
    };

    // 1. Cancellation with unmapped/null tier -> plan_id: 'unknown'
    const cancelBody1 = JSON.stringify({
      event_id: 'evt_cancel_unknown_tier_1',
      event_type: 'subscription.canceled',
      occurred_at: new Date().toISOString(),
      data: { id: 'sub_cancel_1', status: 'canceled' },
    });
    const res1 = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(cancelBody1) },
      body: cancelBody1,
    }));
    assert.equal(res1.status, 200);
    assert.equal(ga4Payloads.length, 1);
    assert.equal(ga4Payloads[0].events[0].name, 'subscription_cancelled');
    assert.equal(ga4Payloads[0].events[0].params.plan_id, 'unknown');

    // 2. GA4 Measurement Protocol outage -> Paddle webhook still returns 200 and records billing_events
    failGa4 = true;
    const cancelBody2 = JSON.stringify({
      event_id: 'evt_cancel_ga4_down_2',
      event_type: 'subscription.canceled',
      occurred_at: new Date().toISOString(),
      data: { id: 'sub_cancel_2', status: 'canceled' },
    });
    const res2 = await webhookApi.fetch(new Request('https://sovereignapp.pro/api/billing/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'paddle-signature': sign(cancelBody2) },
      body: cancelBody2,
    }));
    assert.equal(res2.status, 200);
    assert.equal(seenEvents.has('evt_cancel_ga4_down_2'), true);
  });
});

describe('4. Complete 26-Event Journey Source Wiring Audit', () => {
  test('every required journey event is wired to a genuine completion point', () => {
    const tracker = read('src/components/analytics/AnalyticsTracker.tsx');
    const analyticsSrc = read('src/lib/analytics.ts');
    const auth = read('src/pages/Auth.tsx');
    const onboarding = read('src/pages/Onboarding.tsx');
    const cvBuilder = read('src/pages/CVBuilder.tsx');
    const cvModal = read('src/components/dashboard/CVOptimizerModal.tsx');
    const quick = read('src/components/upload/QuickNavUpload.tsx');
    const dash = read('src/pages/Dashboard.tsx');
    const fit = read('src/components/growth/FitScorePanicTester.tsx');
    const checkout = read('src/components/checkout/CheckoutButton.tsx');
    const webhook = read('server/billing/webhook.ts');

    // Traffic & attribution (consent-updated re-trigger + clean utm_* separation)
    assert.match(tracker, /CONSENT_UPDATED_EVENT/);
    assert.match(tracker, /trackPageEntryEvents/);
    assert.match(analyticsSrc, /'traffic_source'/);
    assert.match(analyticsSrc, /'landing_page_view'/);
    assert.match(analyticsSrc, /'pricing_viewed'/);
    assert.match(analyticsSrc, /trackReturningUserOncePerSession/);

    // Registration & onboarding
    assert.match(auth, /trackEvent\('sign_up'/);
    assert.match(auth, /trackLoginOncePerSession/);
    assert.match(tracker, /trackConfirmedSignupOnce/);
    assert.match(onboarding, /'onboarding_started'/);
    assert.match(onboarding, /'onboarding_completed'/);

    // Product usage (all 8 product events carry consistent `source` UI surface parameter)
    assert.match(cvBuilder, /trackEvent\('cv_created',\s*\{[\s\S]*?source:\s*'cv_builder'/);
    assert.match(cvBuilder, /trackEvent\('cv_optimized',\s*\{[\s\S]*?source:\s*'cv_builder'/);
    assert.match(cvBuilder, /trackEvent\('cv_uploaded',\s*\{[\s\S]*?source:\s*'cv_builder'/);
    assert.match(cvBuilder, /trackEvent\('document_exported',\s*\{[\s\S]*?source:\s*'cv_builder'/);
    assert.match(cvModal, /trackEvent\('cv_uploaded',\s*\{[\s\S]*?source:\s*'dashboard_modal'/);
    assert.match(cvModal, /trackEvent\('cv_optimized',\s*\{[\s\S]*?source:\s*'dashboard_modal'/);
    assert.match(cvModal, /trackEvent\('job_analysis_completed',\s*\{[\s\S]*?source:\s*'cv_optimizer_modal'/);
    assert.match(cvModal, /trackEvent\('document_exported',\s*\{[\s\S]*?source:\s*'dashboard_modal'/);
    assert.match(quick, /trackEvent\('cv_uploaded',\s*\{[\s\S]*?source:\s*'quick_upload'/);
    assert.match(dash, /source:\s*'dashboard'/);
    assert.match(dash, /'proposal_generated'/);
    assert.match(dash, /'proposal_refined'/);
    assert.match(dash, /trackEvent\('job_analysis_completed',\s*\{[\s\S]*?source:\s*'dashboard_proposal'/);
    assert.match(dash, /trackEvent\('document_exported',\s*\{[\s\S]*?source:\s*'dashboard'/);
    assert.match(fit, /trackEvent\('fit_analysis_completed',\s*\{[\s\S]*?source:\s*variant/);
    assert.match(fit, /trackEvent\('job_analysis_completed',\s*\{[\s\S]*?source:\s*variant/);

    // Conversion & server-verified billing
    assert.match(checkout, /'plan_selected'/);
    assert.match(checkout, /'checkout_initiated'/);
    // checkout_initiated MUST NOT fire before unauthenticated handoff / dedicated-host auth redirects
    const unauthRedirectIdx = checkout.indexOf('if (!session?.access_token)');
    const firstEmitCallIdx = checkout.indexOf('emitCheckoutInitiated();');
    assert.ok(
      unauthRedirectIdx > 0 && firstEmitCallIdx > unauthRedirectIdx,
      'checkout_initiated must only fire after unauthenticated handoff redirect guard',
    );
    assert.match(webhook, /recordVerifiedPurchaseAnalytics/);
    assert.match(webhook, /recordVerifiedSubscriptionStartedAnalytics/);
    assert.match(webhook, /recordVerifiedCancellationAnalytics/);
  });
});
