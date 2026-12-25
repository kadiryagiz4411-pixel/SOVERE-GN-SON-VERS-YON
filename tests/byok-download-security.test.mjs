/**
 * BYOK isolation and server-side watermark-free download enforcement.
 * Network calls are mocked. No Production project is contacted.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const SUPA = 'https://sandbox-fixture.supabase.test';
const SERVICE = 'service-fixture-key';
const PLATFORM_KEY = 'sk-platform-fixture-0123456789';
const STORED_KEY = 'sk-stored-fixture-0123456789';

process.env.SUPABASE_URL = SUPA;
process.env.SUPABASE_ANON_KEY = 'anon-fixture-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
process.env.GUEST_QUOTA_SECRET = 'guest-fixture-secret-0123456789-abcdefghij';
process.env.OPENAI_API_KEY = PLATFORM_KEY;

const proposalApi = (await import('../server/proposal.ts')).default;
const downloadApi = (await import('../server/downloads/authorize.ts')).default;
const downloadQuota = await import('../server/_lib/downloadQuota.ts');

const realFetch = globalThis.fetch;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tokenFor = (id) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 })}.${'sig'.padEnd(24, 'x')}`;
const USER = '00000000-0000-4000-8000-000000000011';
const PROPOSAL = {
  jobDescription: 'Need a React developer to build a billing dashboard with charts and exports.',
  cvText: 'Five years building React dashboards and billing exports for finance teams.',
};

function installBackend(profile) {
  const state = { profile: { id: USER, user_id: USER, remaining_credits: 100, plan_type: 'elite', subscription_status: 'active', ...profile }, openai: [], downloads: 0 };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith(`${SUPA}/auth/v1/user`)) {
      return Response.json({ id: USER, email: 'elite@fixture.test', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {} });
    }
    if (url.startsWith(`${SUPA}/rest/v1/profiles`)) {
      return Response.json([state.profile]);
    }
    if (url.includes('/rest/v1/rpc/ai_action_reserve')) {
      state.profile.remaining_credits -= 20;
      return Response.json({ status: 'reserved', source: 'monthly', charged: 20, remaining: state.profile.remaining_credits });
    }
    if (url.includes('/rest/v1/rpc/ai_action_settle')) return Response.json({ status: 'committed' });
    if (url.includes('/rest/v1/rpc/consume_free_premium_download')) {
      const used = Number(state.profile.free_premium_downloads_used || 0);
      if (used >= 3) return Response.json(-1);
      state.profile.free_premium_downloads_used = used + 1;
      state.downloads += 1;
      return Response.json(state.profile.free_premium_downloads_used);
    }
    if (url.includes('api.openai.com')) {
      const headers = new Headers(init.headers || {});
      state.openai.push(headers.get('authorization') || '');
      return Response.json({ choices: [{ message: { content: JSON.stringify({ proposal: 'Hi, I read the brief and can start with the billing dashboard this week. The first step is a short review of the current export handoff.', painPoint: 'slow exports', title: 'Billing dashboard' }) } }] });
    }
    return realFetch(input, init);
  };
  return state;
}

beforeEach(() => {});
afterEach(() => { globalThis.fetch = realFetch; });

describe('BYOK key stays on the server', () => {
  test('browser profile reads never request the stored key columns', () => {
    for (const file of [
      'src/lib/profileQuery.ts',
      'src/contexts/SessionContext.tsx',
      'src/lib/ai-engine.ts',
      'src/services/creditService.ts',
      'src/components/settings/AccountEnginePanel.tsx',
      'src/pages/Admin.tsx',
    ]) {
      const src = read(file);
      assert.doesNotMatch(src, /select\([^)]*encrypted_openai_key/);
      assert.doesNotMatch(src, /select\([^)]*custom_openai_key/);
    }
    assert.match(read('src/lib/profileQuery.ts'), /profiles_safe/);
    assert.match(read('src/lib/profileQuery.ts'), /missingByokColumn/);
    assert.doesNotMatch(read('src/lib/profileQuery.ts'), /lookupLive\('\*'\)/);
    assert.doesNotMatch(read('src/lib/profileQuery.ts'), /select\('\*'\)/);
    assert.match(read('src/contexts/SessionContext.tsx'), /has_byok_key/);
    assert.doesNotMatch(read('src/lib/downloads.ts'), /sovereign_free_premium_downloads/);
  });

  test('post-migration permission denial does not fall back to profiles select star', () => {
    const admin = read('src/pages/Admin.tsx');
    const billing = read('src/pages/Billing.tsx');
    const query = read('src/lib/profileQuery.ts');
    assert.match(admin, /ADMIN_PROFILE_COLUMNS/);
    assert.doesNotMatch(admin, /from\('profiles'\)[\s\S]*select\('\*'\)/);
    assert.doesNotMatch(admin, /from\('profiles_safe'\)[\s\S]*select\('\*'\)/);
    assert.match(admin, /safeMissing/);
    assert.doesNotMatch(billing, /from\("profiles"\)[\s\S]*select\("\*"\)/);
    assert.match(billing, /fetchProfileByAuthId/);
    assert.match(query, /permissionDenied/);
    assert.match(query, /PROFILE_SAFE_COLUMNS_LEGACY/);
    assert.doesNotMatch(query, /encrypted_openai_key, custom_openai_key/);
  });

  test('user-scoped profile reads never select star or stored key columns', () => {
    for (const file of [
      'supabase/functions/_shared/b2bAccess.ts',
      'supabase/functions/smart-match/index.ts',
      'supabase/functions/generate-cv/index.ts',
      'supabase/functions/generate-proposal/index.ts',
      'supabase/functions/scan-jobs/index.ts',
    ]) {
      const src = read(file);
      assert.doesNotMatch(src, /from\(["']profiles["']\)[\s\S]{0,80}select\(["']\*["']\)/);
      assert.doesNotMatch(src, /select\([^)]*encrypted_openai_key/);
      assert.doesNotMatch(src, /select\([^)]*custom_openai_key/);
    }
    assert.match(read('supabase/functions/_shared/b2bAccess.ts'), /B2B_CALLER_PROFILE_COLUMNS/);
    assert.doesNotMatch(read('src/pages/Organization.tsx'), /from\('profiles'\)[\s\S]{0,40}select\('\*'\)/);
    assert.doesNotMatch(read('src/pages/TalentPool.tsx'), /from\("profiles"\)[\s\S]{0,40}select\("\*"\)/);
  });

  test('safe profile select drops key columns and star requests', async () => {
    const { resolveProfileSelect, PROFILE_SAFE_COLUMNS } = await import('../src/lib/profileQuery.ts');
    assert.equal(resolveProfileSelect('*'), PROFILE_SAFE_COLUMNS);
    assert.equal(resolveProfileSelect('plan_type, encrypted_openai_key'), PROFILE_SAFE_COLUMNS);
    assert.equal(resolveProfileSelect('plan_type, custom_openai_key'), PROFILE_SAFE_COLUMNS);
    assert.equal(resolveProfileSelect('plan_type, remaining_credits'), 'plan_type, remaining_credits');
    assert.equal(PROFILE_SAFE_COLUMNS.includes('encrypted_openai_key'), false);
    assert.equal(PROFILE_SAFE_COLUMNS.includes('custom_openai_key'), false);
    assert.equal(PROFILE_SAFE_COLUMNS.includes('has_byok_key'), true);
  });

  test('an eligible account with a stored key and no browser key skips the charge', async () => {
    const state = installBackend({ encrypted_openai_key: STORED_KEY, byok_unlocked: true });
    const res = await proposalApi.fetch(new Request('https://app.fixture.test/api/proposal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenFor(USER)}`,
        'Idempotency-Key': 'byok-stored-key-request-01',
      },
      body: JSON.stringify(PROPOSAL),
    }));
    assert.equal(res.status, 200);
    assert.equal(state.profile.remaining_credits, 100);
    assert.equal(state.openai[0], `Bearer ${STORED_KEY}`);
    const body = await res.json();
    assert.equal(JSON.stringify(body).includes(STORED_KEY), false);
  });

  test('a stored key on an ineligible account is not used and credits are charged', async () => {
    const state = installBackend({ encrypted_openai_key: STORED_KEY, plan_type: 'standard', byok_unlocked: false });
    const res = await proposalApi.fetch(new Request('https://app.fixture.test/api/proposal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenFor(USER)}`,
        'Idempotency-Key': 'byok-ineligible-request-01',
      },
      body: JSON.stringify(PROPOSAL),
    }));
    assert.equal(res.status, 200);
    assert.equal(state.profile.remaining_credits, 80);
    assert.equal(state.openai[0], `Bearer ${PLATFORM_KEY}`);
  });
});

describe('watermark-free downloads are authorized by the server', () => {
  test('a free account gets three watermark-free downloads and the fourth is watermarked', async () => {
    const state = installBackend({ plan_type: 'free', free_premium_downloads_used: 0 });
    const call = () => downloadApi.fetch(new Request('https://app.fixture.test/api/downloads/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(USER)}` },
    }));
    for (let i = 1; i <= 3; i += 1) {
      const res = await call();
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.watermarkFree, true);
      assert.equal(json.remaining, 3 - i);
    }
    const fourth = await (await call()).json();
    assert.equal(fourth.watermarkFree, false);
    assert.equal(state.downloads, 3);
  });

  test('a paid account is not charged against the free download counter', async () => {
    const state = installBackend({ plan_type: 'pro', free_premium_downloads_used: 0 });
    const res = await downloadApi.fetch(new Request('https://app.fixture.test/api/downloads/authorize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(USER)}` },
    }));
    const json = await res.json();
    assert.equal(json.watermarkFree, true);
    assert.equal(state.downloads, 0);
  });

  test('local storage cannot grant a watermark-free download', () => {
    assert.equal(downloadQuota.FREE_PREMIUM_DOWNLOAD_LIMIT, 3);
    assert.match(read('src/pages/CVBuilder.tsx'), /authorizePremiumDownload/);
    assert.match(read('src/pages/Dashboard.tsx'), /authorizePremiumDownload/);
    assert.match(read('api/index.ts'), /\/api\/downloads\/authorize/);
  });
});
