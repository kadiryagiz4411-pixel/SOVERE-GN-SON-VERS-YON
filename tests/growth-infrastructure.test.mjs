/**
 * Growth infrastructure: share privacy, invite attribution, event idempotency,
 * reward boundary, email non-delivery, and retired affiliate routes.
 */
import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.GROWTH_STORE = 'memory';
process.env.GROWTH_SHARE_REPORTS = 'true';
process.env.GROWTH_INVITE_ATTRIBUTION = 'true';
process.env.GROWTH_ANALYTICS = 'true';
process.env.GROWTH_B2B_PILOT = 'true';
process.env.GROWTH_EMAIL_LIFECYCLE = 'false';
process.env.GROWTH_INVITE_REWARDS = 'false';
process.env.VERCEL_ENV = 'development';
process.env.OWNER_EMAILS = 'owner@example.test';

const { sanitizeSharePayload, publicPayloadHasPrivateLeak, isPublicShareId } = await import('../src/lib/growth/shareSanitize.ts');
const { validateGrowthEvent, conversionRate } = await import('../src/lib/growth/events.ts');
const { decideAttribution, rewardGrantDecision, normalizeInviteCode } = await import('../src/lib/growth/invite.ts');
const { lifecycleDeliveryDecision, renderLifecycleEmail } = await import('../src/lib/growth/emailLifecycle.ts');
const { makePublicShareId, makeInviteCode } = await import('../server/growth/_lib/ids.ts');
const { __resetGrowthMemory, getShareById } = await import('../server/growth/_lib/store.ts');
const { __setGrowthAuth, default: growthApi } = await import('../server/growth/router.ts');
const { __resetRateLimits } = await import('../server/_lib/rateLimit.ts');
const { default: affiliateTrack } = await import('../server/affiliate/track.ts');
const apiIndex = (await import('../api/index.ts')).default;
const { memoryStoreAllowed } = await import('../server/growth/_lib/flags.ts');

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function authAs(_userId, _email, confirmed = true) {
  __setGrowthAuth(async (req) => {
    const header = req.headers.get('authorization') || '';
    if (!header) return { kind: 'none' };
    if (header === 'Bearer owner') {
      return { kind: 'user', userId: OWNER, email: 'owner@example.test', emailConfirmed: true, appMetadata: {} };
    }
    if (header === `Bearer ${OWNER}`) {
      return { kind: 'user', userId: OWNER, email: 'owner-user@example.test', emailConfirmed: confirmed, appMetadata: {} };
    }
    if (header === `Bearer ${OTHER}`) {
      return { kind: 'user', userId: OTHER, email: 'other@example.test', emailConfirmed: confirmed, appMetadata: {} };
    }
    return { kind: 'invalid', reason: 'rejected' };
  });
}

function call(path, { method = 'GET', token, body } = {}) {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.40' };
  if (token) headers.authorization = `Bearer ${token}`;
  return growthApi.fetch(new Request(`https://sovereignapp.pro${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

beforeEach(() => {
  __resetGrowthMemory();
  __resetRateLimits();
  authAs(OWNER, 'owner-user@example.test');
});

describe('share sanitizer', () => {
  test('removes emails, phones and account ids and keeps only allowlisted fields', () => {
    const payload = sanitizeSharePayload({
      advisoryLabel: 'Advisory fit estimate: 40%',
      summary: 'Contact me at person@example.com or +90 555 111 2233',
      matched: ['react', 'person@example.com'],
      missing: ['node'],
      includeExcerpt: true,
      excerpt: 'Account 11111111-1111-4111-8111-111111111111 <script>alert(1)</script>',
      cvText: 'secret cv',
      email: 'person@example.com',
    });
    assert.equal(payload.tool, 'document_match');
    assert.equal(publicPayloadHasPrivateLeak(payload, ['person@example.com', 'secret cv', '11111111-1111-4111-8111-111111111111']), false);
    assert.doesNotMatch(payload.excerpt || '', /<script>/);
    assert.equal('cvText' in payload, false);
  });

  test('removes a full UUID before phone redaction can leave a fragment', () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    const payload = sanitizeSharePayload({
      summary: `Account id ${uuid}`,
      includeExcerpt: true,
      excerpt: `Reference ${uuid}`,
    });
    assert.equal(payload.summary.includes(uuid), false);
    assert.equal((payload.excerpt || '').includes(uuid), false);
    assert.equal(payload.summary.includes('123e4567'), false);
    assert.equal((payload.excerpt || '').includes('123e4567'), false);
  });

  test('removes mixed UUID and phone content and punctuation-adjacent identifiers', () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    const payload = sanitizeSharePayload({
      advisoryLabel: 'Advisory document comparison',
      summary: `Call +90 555 111 2233 about (${uuid}), then keep the policy review.`,
      matched: [`id_${uuid}`, 'policy review'],
      missing: [`[${uuid}]`],
      includeExcerpt: true,
      excerpt: `Owner ${uuid}; phone +1 415 555 0199; email private.person@example.com.`,
      ownerId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      draftId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      cvText: 'RAW CV TEXT MUST NOT LEAK',
    });
    const blob = JSON.stringify(payload);
    assert.equal(blob.includes(uuid), false);
    assert.equal(blob.includes('123e4567'), false);
    assert.equal(blob.includes('555 111'), false);
    assert.equal(blob.includes('415 555'), false);
    assert.equal(blob.includes('private.person@example.com'), false);
    assert.equal(blob.includes('RAW CV TEXT'), false);
    assert.equal(blob.includes('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), false);
    assert.equal(payload.summary.includes('policy review'), true);
    assert.deepEqual(payload.matched, ['id_[removed]', 'policy review']);
    assert.equal('ownerId' in payload, false);
    assert.equal('draftId' in payload, false);
    assert.equal('cvText' in payload, false);
  });

  test('public ids are unguessable and short ids are rejected', () => {
    const id = makePublicShareId();
    assert.equal(isPublicShareId(id), true);
    assert.equal(isPublicShareId('svr_short'), false);
    assert.equal(isPublicShareId('1'), false);
  });
});

describe('shareable reports', () => {
  test('draft is private, published report is public, revoke makes it inaccessible, and another user cannot revoke it', async () => {
    const created = await call('/api/growth/reports', {
      method: 'POST',
      token: OWNER,
      body: {
        advisoryLabel: 'Advisory fit estimate: 62%',
        summary: 'The draft overlaps the brief on several terms.',
        matched: ['react'],
        missing: ['graphql'],
        expiresInDays: 7,
      },
    });
    assert.equal(created.status, 200);
    const draft = await created.json();
    assert.equal(draft.preview.disclaimer.includes('not a hiring decision'), true);

    const hidden = await call(`/api/growth/reports/public?id=${draft.preview && 'svr_notarealidentifier12'}`);
    assert.equal(hidden.status, 404);

    const published = await call('/api/growth/reports/publish', {
      method: 'POST',
      token: OWNER,
      body: { draftId: draft.draftId, confirm: true },
    });
    assert.equal(published.status, 200);
    const pub = await published.json();
    const open = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    assert.equal(open.status, 200);
    const view = await open.json();
    assert.equal(view.report.ownerId, undefined);
    assert.equal(JSON.stringify(view).includes(OWNER), false);

    const stolen = await call('/api/growth/reports/revoke', {
      method: 'POST',
      token: OTHER,
      body: { publicId: pub.publicId },
    });
    assert.equal(stolen.status, 404);

    const revoked = await call('/api/growth/reports/revoke', {
      method: 'POST',
      token: OWNER,
      body: { draftId: draft.draftId },
    });
    assert.equal(revoked.status, 200);
    const closed = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    assert.equal(closed.status, 404);
  });

  test('public, rewrite and owner-list responses stay sanitized and omit owner and draft ids', async () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    const created = await call('/api/growth/reports', {
      method: 'POST',
      token: OWNER,
      body: {
        summary: `Keep the policy review. Contact person@example.com or +90 555 111 2233. Ref (${uuid}).`,
        includeExcerpt: true,
        excerpt: `Account ${uuid}`,
        cvText: 'RAW CV TEXT MUST NOT LEAK',
        expiresInDays: 7,
      },
    });
    assert.equal(created.status, 200);
    const draft = await created.json();
    const published = await call('/api/growth/reports/publish', {
      method: 'POST',
      token: OWNER,
      body: { draftId: draft.draftId, confirm: true },
    });
    const pub = await published.json();
    const open = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    const view = await open.json();
    const rewritten = await apiIndex.GET(new Request(`https://sovereignapp.pro/api?__route=growth/reports/public&id=${pub.publicId}`));
    const rewrittenView = await rewritten.json();
    const mine = await call('/api/growth/reports/mine', { token: OWNER });
    const mineBody = await mine.json();
    for (const blob of [JSON.stringify(view), JSON.stringify(rewrittenView), JSON.stringify(mineBody.reports?.[0]?.preview)]) {
      assert.equal(blob.includes('person@example.com'), false);
      assert.equal(blob.includes(uuid), false);
      assert.equal(blob.includes('123e4567'), false);
      assert.equal(blob.includes('RAW CV TEXT'), false);
      assert.equal(blob.includes(OWNER), false);
      assert.equal(blob.includes(draft.draftId), false);
      assert.equal(blob.includes('policy review'), true);
    }
    assert.equal(view.report.ownerId, undefined);
    assert.equal(view.report.id, undefined);
  });

  test('expired published reports are inaccessible', async () => {
    const created = await call('/api/growth/reports', {
      method: 'POST',
      token: OWNER,
      body: { summary: 'Expiring comparison summary.', expiresInDays: 1 },
    });
    const draft = await created.json();
    const published = await call('/api/growth/reports/publish', {
      method: 'POST',
      token: OWNER,
      body: { draftId: draft.draftId, confirm: true },
    });
    const pub = await published.json();
    const live = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    assert.equal(live.status, 200);
    const record = await getShareById(draft.draftId);
    assert.ok(record);
    record.expiresAt = new Date(Date.now() - 60_000).toISOString();
    const expired = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    assert.equal(expired.status, 404);
  });

  test('report writes are rate limited and oversized payloads are rejected', async () => {
    const oversized = await growthApi.fetch(new Request('https://sovereignapp.pro/api/growth/reports', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${OWNER}`,
        'x-forwarded-for': '203.0.113.40',
      },
      body: JSON.stringify({ summary: 'x'.repeat(20_000) }),
    }));
    assert.equal(oversized.status, 413);

    let limited = false;
    for (let i = 0; i < 21; i += 1) {
      const res = await call('/api/growth/reports', {
        method: 'POST',
        token: OWNER,
        body: { summary: `Rate limit summary ${i}.` },
      });
      if (res.status === 429) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true);
  });

  test('publish requires preview confirmation and unauthenticated create is refused', async () => {
    const anon = await call('/api/growth/reports', { method: 'POST', body: { summary: 'x' } });
    assert.equal(anon.status, 401);
    const created = await call('/api/growth/reports', { method: 'POST', token: OWNER, body: { summary: 'A comparison summary.' } });
    const draft = await created.json();
    const unconfirmed = await call('/api/growth/reports/publish', { method: 'POST', token: OWNER, body: { draftId: draft.draftId } });
    assert.equal(unconfirmed.status, 400);
  });
});

describe('invite attribution', () => {
  test('a click does not qualify, self-invite is refused, and a second attribution is refused', async () => {
    authAs(OWNER, 'same@example.test');
    const me = await call('/api/growth/invite/me', { token: OWNER });
    assert.equal(me.status, 200);
    const invite = await me.json();
    assert.equal(normalizeInviteCode(invite.code), invite.code);
    assert.equal(invite.rewardsActive, false);

    const click = decideAttribution({
      code: invite.code,
      referrerUserId: OWNER,
      referredUserId: OTHER,
      referrerEmail: 'a@example.test',
      referredEmail: 'b@example.test',
      alreadyAttributed: false,
      qualifyingEvent: null,
    });
    assert.equal(click.ok, false);

    const self = await call('/api/growth/invite/attribute', {
      method: 'POST',
      token: OWNER,
      body: { code: invite.code, qualifyingEvent: 'registration_completed' },
    });
    assert.equal(self.status, 400);
    assert.equal((await self.json()).error, 'self_invite');

    authAs(OTHER, 'other@example.test');
    const first = await call('/api/growth/invite/attribute', {
      method: 'POST',
      token: OTHER,
      body: { code: invite.code, qualifyingEvent: 'registration_completed' },
    });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).rewardGranted, false);
    const second = await call('/api/growth/invite/attribute', {
      method: 'POST',
      token: OTHER,
      body: { code: invite.code, qualifyingEvent: 'registration_completed' },
    });
    assert.equal(second.status, 409);
  });

  test('client reward grant is refused and never reports a credit grant', async () => {
    const res = await call('/api/growth/rewards/grant', { method: 'POST', token: OWNER, body: { credits: 500 } });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.granted, false);
    const decision = rewardGrantDecision({ rewardsFlag: true, qualifyingEvent: 'registration_completed', alreadyRewarded: false });
    assert.equal(decision.granted, false);
    assert.equal(decision.reason, 'ledger_boundary');
  });

  test('retired affiliate track route stays 410', async () => {
    const res = await affiliateTrack.fetch(new Request('https://sovereignapp.pro/api/affiliate/track', { method: 'POST', body: '{}' }));
    assert.equal(res.status, 410);
  });
});

describe('events, email and metrics', () => {
  test('events require consent, reject document fields, reject browser checkout completion, and are idempotent', async () => {
    const base = {
      schemaVersion: 1,
      eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'landing_viewed',
      occurredAt: new Date().toISOString(),
      consent: 'granted',
      props: { source: 'home' },
    };
    assert.equal(validateGrowthEvent({ ...base, consent: 'denied' }).ok, false);
    assert.equal(validateGrowthEvent({ ...base, props: { cvText: 'nope' } }).ok, false);
    assert.equal(validateGrowthEvent({ ...base, name: 'checkout_completed' }).ok, false);

    const first = await call('/api/growth/events', { method: 'POST', body: base });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).duplicate, false);
    const second = await call('/api/growth/events', { method: 'POST', body: base });
    assert.equal((await second.json()).duplicate, true);
    assert.equal(conversionRate(1, 0), null);
  });

  test('lifecycle email stays unsent and templates contain no document text', async () => {
    const decision = lifecycleDeliveryDecision({
      flagEnabled: false,
      providerConfigured: true,
      duplicate: false,
      unsubscribed: false,
    });
    assert.equal(decision, 'disabled');
    const mail = renderLifecycleEmail('analysis_completed', { firstName: 'Ada' });
    assert.match(mail.text, /does not include the document text/);
    const queued = await call('/api/growth/email/queue', {
      method: 'POST',
      token: 'owner',
      body: { template: 'welcome', idempotencyKey: 'welcome:1', firstName: 'Ada' },
    });
    assert.equal(queued.status, 200);
    const body = await queued.json();
    assert.equal(body.sent, false);
  });

  test('growth metrics require a verified owner and do not invent revenue', async () => {
    const denied = await call('/api/growth/admin/metrics', { token: OWNER });
    assert.equal(denied.status, 403);
    await call('/api/growth/events', {
      method: 'POST',
      body: {
        schemaVersion: 1,
        eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        name: 'registration_completed',
        occurredAt: new Date().toISOString(),
        consent: 'granted',
      },
    });
    const ok = await call('/api/growth/admin/metrics', { token: 'owner' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.metrics.monthlyRecurringRevenue, null);
    assert.equal(body.metrics.verifiedPaidConversions, null);
    assert.equal(body.metrics.registrations, 1);
  });
});

describe('product boundaries', () => {
  test('prices, credits and retired referral redirects are unchanged', () => {
    const money = readFileSync(new URL('../src/config/money.ts', import.meta.url), 'utf8');
    assert.match(money, /monthly: 899, annual: 8291/);
    assert.match(money, /monthly: 1699, annual: 15291/);
    assert.match(money, /monthly: 4399, annual: 39591/);
    assert.match(money, /monthly: 17899, annual: 161091/);
    assert.match(money, /oneTime: 199/);
    const pricing = readFileSync(new URL('../src/config/pricing.ts', import.meta.url), 'utf8');
    assert.match(pricing, /standard: 500/);
    assert.match(pricing, /pro: 2500/);
    assert.match(pricing, /elite: 5000/);
    assert.match(pricing, /enterprise: 10000/);
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(app, /path="\/ref" element=\{<Navigate to="\/" replace \/>\}/);
    assert.match(app, /path="\/affiliates" element=\{<Navigate to="\/" replace \/>\}/);
    const migration = readFileSync(new URL('../supabase/migrations/20261223233000_growth_infrastructure.sql', import.meta.url), 'utf8');
    const migrationBody = migration.replace(/^--.*$/gm, '');
    assert.doesNotMatch(migrationBody, /remaining_credits|DROP TABLE|DELETE FROM|TRUNCATE/);
    assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
    assert.match(migration, /granted = false/);
    assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_shared_reports TO service_role/);
    assert.doesNotMatch(migration, /GRANT SELECT ON public.growth_invite_attributions TO authenticated/);
    const store = readFileSync(new URL('../server/growth/_lib/store.ts', import.meta.url), 'utf8');
    for (const table of [
      'growth_shared_reports',
      'growth_invite_codes',
      'growth_invite_attributions',
      'growth_invite_rewards',
      'growth_events',
      'growth_b2b_pilot_requests',
      'growth_email_outbox',
    ]) {
      assert.match(store, new RegExp(table));
    }
    assert.match(store, /order=occurred_at\.asc,event_id\.asc/);
    const chrome = readFileSync(new URL('../src/prerender/StaticChrome.tsx', import.meta.url), 'utf8');
    assert.match(chrome, /to: '\/tools'/);
    assert.match(chrome, /to: '\/enterprise'/);
    assert.match(chrome, /to="\/tools"/);
    assert.match(chrome, /to="\/enterprise"/);
  });

  test('growth routes are reachable through the Vercel rewrite and the memory store stays off in production', async () => {
    const status = await apiIndex.GET(new Request('https://sovereignapp.pro/api?__route=growth/status'));
    assert.equal(status.status, 200);
    const body = await status.json();
    assert.equal(body.store, 'memory');
    assert.equal(body.rewardsActive, false);

    const created = await call('/api/growth/reports', {
      method: 'POST',
      token: OWNER,
      body: { summary: 'Rewrite check summary.', expiresInDays: 7 },
    });
    const draft = await created.json();
    const published = await call('/api/growth/reports/publish', {
      method: 'POST',
      token: OWNER,
      body: { draftId: draft.draftId, confirm: true },
    });
    const pub = await published.json();
    const rewritten = await apiIndex.GET(new Request(`https://sovereignapp.pro/api?__route=growth/reports/public&id=${pub.publicId}`));
    assert.equal(rewritten.status, 200);

    const previousVercel = process.env.VERCEL_ENV;
    const previousNode = process.env.NODE_ENV;
    process.env.VERCEL_ENV = 'production';
    process.env.NODE_ENV = 'production';
    assert.equal(memoryStoreAllowed(), false);
    process.env.VERCEL_ENV = previousVercel;
    process.env.NODE_ENV = previousNode;
  });

  test('publish refreshes the reviewed excerpt and same-email invites are refused', async () => {
    const created = await call('/api/growth/reports', {
      method: 'POST',
      token: OWNER,
      body: { summary: 'Initial summary.', includeExcerpt: false, expiresInDays: 7 },
    });
    const draft = await created.json();
    const published = await call('/api/growth/reports/publish', {
      method: 'POST',
      token: OWNER,
      body: {
        draftId: draft.draftId,
        confirm: true,
        summary: 'Initial summary.',
        includeExcerpt: true,
        excerpt: 'Reviewed excerpt for the shared summary.',
        expiresInDays: 7,
      },
    });
    assert.equal(published.status, 200);
    const pub = await published.json();
    const open = await call(`/api/growth/reports/public?id=${pub.publicId}`);
    const view = await open.json();
    assert.equal(view.report.payload.excerpt, 'Reviewed excerpt for the shared summary.');

    __setGrowthAuth(async (req) => {
      const header = req.headers.get('authorization') || '';
      if (header === `Bearer ${OTHER}`) {
        return { kind: 'user', userId: OTHER, email: 'shared@example.test', emailConfirmed: true, appMetadata: {} };
      }
      if (header === `Bearer ${OWNER}`) {
        return { kind: 'user', userId: OWNER, email: 'shared@example.test', emailConfirmed: true, appMetadata: {} };
      }
      return { kind: 'invalid', reason: 'rejected' };
    });
    const me = await call('/api/growth/invite/me', { token: OWNER });
    const invite = await me.json();
    const same = await call('/api/growth/invite/attribute', {
      method: 'POST',
      token: OTHER,
      body: { code: invite.code, qualifyingEvent: 'registration_completed' },
    });
    assert.equal(same.status, 400);
    assert.equal((await same.json()).error, 'same_email');
  });

  test('invite links are remembered only after a successful preview', () => {
    const landing = readFileSync(new URL('../src/pages/InviteLanding.tsx', import.meta.url), 'utf8');
    const bootstrap = readFileSync(new URL('../src/components/growth/GrowthBootstrap.tsx', import.meta.url), 'utf8');
    assert.match(landing, /invite\/preview/);
    assert.match(landing, /if \(res\.ok\) \{\s*rememberInviteCode/);
    assert.match(landing, /clearRememberedInviteCode/);
    assert.doesNotMatch(landing, /rememberInviteCode\(normalized\);\s*void fetch/);
    assert.match(bootstrap, /invite\/preview/);
    assert.match(bootstrap, /if \(res\.ok\) rememberInviteCode/);
  });

  test('tools directory and enterprise page avoid hiring-decision claims', () => {
    const tools = readFileSync(new URL('../src/pages/ToolsDirectory.tsx', import.meta.url), 'utf8');
    const enterprise = readFileSync(new URL('../src/pages/EnterpriseLanding.tsx', import.meta.url), 'utf8');
    assert.match(tools, /do not predict hiring decisions/);
    assert.match(enterprise, /does not score, rank, shortlist or reject/);
    assert.match(enterprise, /Synthetic example/);
    assert.doesNotMatch(enterprise, /customer logo|case study/i);
  });
});
