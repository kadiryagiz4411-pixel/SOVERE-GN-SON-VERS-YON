import test, { describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

process.env.SUPABASE_URL = 'https://sandbox.supabase.test';
process.env.SUPABASE_ANON_KEY = 'anon-test';

const guest = await import('../server/_lib/guestQuota.ts');
const owner = await import('../server/_lib/ownerIdentity.ts');
const credits = await import('../server/_lib/aiCredits.ts');
const failure = await import('../server/_lib/aiFailure.ts');
const edgeOwner = await import('../supabase/functions/_shared/ownerIdentity.ts');
const me = (await import('../server/extension/me.ts')).default;

const SECRET_NAMES = ['GUEST_QUOTA_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET', 'OWNER_EMAILS'];
let saved;
beforeEach(() => { saved = Object.fromEntries(SECRET_NAMES.map((n) => [n, process.env[n]])); });
afterEach(() => {
  for (const n of SECRET_NAMES) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; }
});

const GOOD = 'dedicated-guest-secret-0123456789-abcdef';
const guestReq = () => new Request('https://app.example.test/api/proposal', { method: 'POST' });

describe('guest quota signing secret', () => {
  test('missing: fails closed, with no id and no signed token', () => {
    delete process.env.GUEST_QUOTA_SECRET;
    assert.equal(guest.guestSecretStatus(), 'missing');
    const quota = guest.inspectGuestQuota(guestReq());
    assert.equal(quota.misconfigured, true);
    assert.equal(quota.allowed, false);
    assert.equal(quota.secretStatus, 'missing');
    assert.equal(quota.id, '');
    assert.throws(() => guest.guestToken('abc-12345', { cv: 1, proposal: 0 }), /GUEST_QUOTA_SECRET is not configured/);
  });

  test('the service role key and the OpenAI key are never a fallback', () => {
    delete process.env.GUEST_QUOTA_SECRET;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-0123456789-abcdefghijklmnopqrstuv';
    process.env.OPENAI_API_KEY = 'sk-0123456789-abcdefghijklmnopqrstuvwxyz';
    assert.equal(guest.guestSecretStatus(), 'missing');
    assert.equal(guest.inspectGuestQuota(guestReq()).misconfigured, true);
  });

  test('invalid: too short is refused', () => {
    process.env.GUEST_QUOTA_SECRET = 'short-secret';
    assert.equal(guest.guestSecretStatus(), 'too_short');
    assert.equal(guest.inspectGuestQuota(guestReq()).misconfigured, true);
    process.env.GUEST_QUOTA_SECRET = 'x'.repeat(guest.GUEST_QUOTA_SECRET_MIN_LENGTH - 1);
    assert.equal(guest.guestSecretStatus(), 'too_short');
  });

  test('invalid: reusing another credential as the signing secret is refused', () => {
    for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET']) {
      process.env[name] = GOOD;
      process.env.GUEST_QUOTA_SECRET = GOOD;
      assert.equal(guest.guestSecretStatus(), 'reused_credential', name);
      assert.equal(guest.inspectGuestQuota(guestReq()).misconfigured, true, name);
      delete process.env[name];
    }
  });

  const quotaFor = (headers) => guest.inspectGuestQuota(new Request('https://app.example.test/x', { headers }));
  const NONE = { cv: 0, proposal: 0 };

  test('valid: guests are served, tokens verify, and a tampered token is not trusted', () => {
    process.env.GUEST_QUOTA_SECRET = GOOD;
    assert.equal(guest.guestSecretStatus(), 'ok');
    const quota = guest.inspectGuestQuota(guestReq());
    assert.equal(quota.misconfigured, undefined);
    assert.equal(quota.allowed, true);
    assert.deepEqual(quota.remainingByKind, { cv: 1, proposal: 1 });

    const cvUsed = guest.guestToken('guest-id-12345', { cv: 1, proposal: 0 });
    const trusted = quotaFor({ 'x-sovereign-guest': cvUsed });
    assert.deepEqual(trusted.usage, { cv: 1, proposal: 0 });
    assert.equal(guest.guestCanUse(trusted, 'cv'), false);
    assert.equal(guest.guestCanUse(trusted, 'proposal'), true, 'using the CV allowance leaves the proposal allowance alone');

    const proposalUsed = guest.guestToken('guest-id-12345', { cv: 0, proposal: 1 });
    const other = quotaFor({ 'x-sovereign-guest': proposalUsed });
    assert.equal(guest.guestCanUse(other, 'cv'), true, 'using the proposal allowance leaves the CV allowance alone');
    assert.equal(guest.guestCanUse(other, 'proposal'), false);
  });

  test('forged or modified guest quota tokens are rejected', () => {
    process.env.GUEST_QUOTA_SECRET = GOOD;
    const used = guest.guestToken('guest-id-12345', { cv: 1, proposal: 1 });
    const [id, body, sig] = used.split('.');
    assert.equal(body, 'c1p1');

    // A made-up signature earns nothing.
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': `${id}.c0p0.deadbeef` }).usage, NONE);
    // Editing the counters of a valid token invalidates it: the used signature cannot be replayed as unused.
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': `${id}.c0p0.${sig}` }).usage, NONE);
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': `${id}.c0p1.${sig}` }).usage, NONE);
    // Swapping the id of a valid token invalidates it too.
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': `other-guest-9999.${body}.${sig}` }).usage, NONE);
    // A modified token is not trusted as a cookie either: it is dropped, so it can never lower a counter.
    const forgedCookie = encodeURIComponent(`${id}.c0p0.${sig}`);
    const viaCookie = quotaFor({ cookie: `sovereign_guest=${forgedCookie}` });
    assert.notEqual(viaCookie.id, id, 'a forged cookie does not even keep its identity');
    assert.deepEqual(viaCookie.usage, NONE);
    // A forged token cannot reduce what a genuine one already spent.
    const merged = quotaFor({ cookie: `sovereign_guest=${encodeURIComponent(used)}`, 'x-sovereign-guest': `${id}.c0p0.deadbeef` });
    assert.deepEqual(merged.usage, { cv: 1, proposal: 1 });
    // Non-numeric, oversized and malformed counters are refused outright.
    for (const bad of [`${id}.c-1p0.${sig}`, `${id}.cxp0.${sig}`, `${id}.c1p0`, `${id}.c1p0.${sig}.extra`, `${id}..${sig}`]) {
      assert.deepEqual(quotaFor({ 'x-sovereign-guest': bad }).usage, NONE, bad);
    }
  });

  test('legacy single-counter tokens still verify: fully used stays used, a forged one earns nothing', () => {
    process.env.GUEST_QUOTA_SECRET = GOOD;
    const { createHmac } = crypto;
    const legacy = (id, used) => `${id}.${used}.${createHmac('sha256', GOOD).update(`${id}.${used}`).digest('hex').slice(0, 32)}`;
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': legacy('legacy-guest-1', 2) }).usage, { cv: 1, proposal: 1 });
    assert.deepEqual(quotaFor({ 'x-sovereign-guest': `legacy-guest-1.0.${legacy('legacy-guest-1', 2).split('.')[2]}` }).usage, NONE);
  });

  test('a token signed under one secret is worthless under another', () => {
    process.env.GUEST_QUOTA_SECRET = GOOD;
    const token = guest.guestToken('guest-id-12345', { cv: 1, proposal: 1 });
    process.env.GUEST_QUOTA_SECRET = `${GOOD}-rotated`;
    const quota = quotaFor({ 'x-sovereign-guest': token });
    assert.deepEqual(quota.usage, NONE);
  });

  test('the missing-secret message is a configuration error, not an instruction to sign in', () => {
    for (const status of ['missing', 'too_short', 'reused_credential']) {
      const payload = guest.guestConfigErrorPayload(status);
      assert.equal(payload.code, 'guest_quota_not_configured');
      assert.equal(payload.configError, true);
      assert.equal(payload.reason, status);
      assert.match(payload.message, /GUEST_QUOTA_SECRET/);
      assert.match(payload.message, /server configuration/i);
      assert.doesNotMatch(payload.message, /please sign in/i);
    }
  });

  test('source: only GUEST_QUOTA_SECRET is read', () => {
    const src = read('server/_lib/guestQuota.ts');
    assert.ok(!/SUPABASE_SERVICE_ROLE_KEY['"]\s*\)\s*\|\|/.test(src));
    assert.ok(!/firstEnv\([^)]*SERVICE_ROLE/.test(src));
    assert.equal((src.match(/env\('GUEST_QUOTA_SECRET'\)/g) || []).length >= 1, true);
    assert.ok(!/env\('OPENAI_API_KEY'\)\s*\|\|\s*''/.test(src));
  });
});

describe('owner and admin identity', () => {
  test('no address is hard-coded anywhere server-side, in Edge shared code, or in the extension', () => {
    const files = [
      'server/_lib/aiCredits.ts', 'server/_lib/aiGate.ts', 'server/extension/me.ts', 'server/_lib/ownerIdentity.ts',
      'supabase/functions/_shared/actionCredits.ts', 'supabase/functions/_shared/ownerIdentity.ts',
      'supabase/functions/notify-new-user/index.ts', 'supabase/functions/optimize-proposal/index.ts',
      'public/extension/config.js', 'public/extension/sidepanel.js', 'public/extension/background.js',
      'src/lib/superadmin.ts', 'src/hooks/useAdmin.ts', 'src/hooks/useB2BTrial.ts', 'src/components/pricing/PricingTable.tsx', 'vite.config.ts',
    ];
    for (const rel of files) assert.ok(!/@gmail\.com/i.test(read(rel)), `${rel} contains a hard-coded personal address`);
  });

  test('the personal address stays in seller config and never in public support UI or authorization checks', () => {
    const allowed = new Set(['src/config/legal.ts']);
    const walk = (dir, out = []) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        if (['node_modules', 'dist', '.git', '.vercel', '.temp'].includes(e.name)) continue;
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel, out);
        else if (/\.(ts|tsx|js|mjs|json|html|sql)$/.test(e.name)) out.push(rel);
      }
      return out;
    };
    const files = ['src', 'server', 'api', 'public', 'supabase', 'scripts'].filter((d) => fs.existsSync(path.join(root, d))).flatMap((d) => walk(d));
    const offenders = files.filter((f) => !allowed.has(f) && /kadiryagiz4411/i.test(read(f)));
    assert.deepEqual(offenders, []);
    // The allowed files are contact copy only: none of them takes part in an identity comparison.
    for (const rel of allowed) assert.ok(!/(===|!==|includes\()[^\n]*kadiryagiz4411/.test(read(rel)), rel);
  });
  test('with OWNER_EMAILS unset nobody is an owner (the safe failure mode)', () => {
    delete process.env.OWNER_EMAILS;
    assert.deepEqual(owner.ownerEmails(), []);
    assert.equal(owner.isOwnerEmail('anyone@example.test'), false);
    assert.equal(owner.isOwnerEmail(''), false);
    assert.equal(owner.isOwnerEmail(null), false);
    assert.equal(owner.isVerifiedOwner('anyone@example.test', true), false);
  });

  test('the list is centralized, case-insensitive, supports several owners and ignores junk', () => {
    process.env.OWNER_EMAILS = ' Boss@Example.test, second@example.test;not-an-email,, @x.co ';
    assert.deepEqual(owner.ownerEmails(), ['boss@example.test', 'second@example.test']);
    assert.equal(owner.isOwnerEmail('BOSS@example.TEST'), true);
    assert.equal(owner.isOwnerEmail('third@example.test'), false);
    assert.equal(owner.isOwnerEmail('boss@example.test.evil.co'), false);
    assert.equal(owner.isOwnerEmail('xboss@example.test'), false);
  });

  test('an owner address without a confirmed email is not an owner', () => {
    process.env.OWNER_EMAILS = 'boss@example.test';
    assert.equal(owner.isVerifiedOwner('boss@example.test', false), false);
    assert.equal(owner.isVerifiedOwner('boss@example.test', true), true);
    // The AI gate's B2B check follows the same rule.
    assert.equal(credits.isB2BEntitled({}, 'boss@example.test'), false, 'unconfirmed by default');
    assert.equal(credits.isB2BEntitled({}, 'boss@example.test', false), false);
    assert.equal(credits.isB2BEntitled({}, 'boss@example.test', true), true);
  });

  test('admin comes from the profile row or app_metadata, never from user_metadata', () => {
    assert.equal(owner.isAdminProfile({ role: 'admin' }), true);
    assert.equal(owner.isAdminProfile({ role: 'SuperAdmin' }), true);
    assert.equal(owner.isAdminProfile({ is_admin: true }), true);
    assert.equal(owner.isAdminProfile({ role: 'individual', is_admin: false }), false);
    assert.equal(owner.isAdminProfile(null), false);
    assert.equal(owner.isAdminAppMetadata({ role: 'admin' }), true);
    assert.equal(owner.isAdminAppMetadata({ is_admin: 'true' }), true);
    assert.equal(owner.isAdminAppMetadata({}), false);
    assert.equal(owner.isAdminAppMetadata(null), false);
  });

  test('the Edge owner check mirrors the server rule and requires a confirmed email', () => {
    const deno = globalThis.Deno;
    try {
      globalThis.Deno = { env: { get: (n) => (n === 'OWNER_EMAILS' ? 'boss@example.test' : undefined) } };
      assert.equal(edgeOwner.isOwnerEmail('Boss@Example.test'), true);
      assert.equal(edgeOwner.verifiedEmail({ email: 'boss@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' }), 'boss@example.test');
      assert.equal(edgeOwner.verifiedEmail({ email: 'boss@example.test' }), null, 'unconfirmed signup claiming the address');
      assert.equal(edgeOwner.verifiedEmail(null), null);
      globalThis.Deno = { env: { get: () => undefined } };
      assert.deepEqual(edgeOwner.ownerEmails(), []);
      assert.equal(edgeOwner.isOwnerEmail('boss@example.test'), false);
    } finally {
      if (deno === undefined) delete globalThis.Deno; else globalThis.Deno = deno;
    }
  });
});

describe('privilege escalation attempts against /api/extension/me', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  function stub({ user, profile = {} }) {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/auth/v1/user') return new Response(JSON.stringify(user), { status: 200 });
      if (url.pathname === '/rest/v1/profiles') return new Response(JSON.stringify([profile]), { status: 200 });
      return new Response('{}', { status: 200 });
    };
  }
  const ask = async () => (await me.GET(new Request('https://app.example.test/api/extension/me', { headers: { Authorization: 'Bearer abc.def.ghi' } }))).json();
  const base = { id: '11111111-1111-4111-8111-111111111111', email: 'mallory@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };

  test('user_metadata role, is_admin, plan and email cannot grant admin or B2B', async () => {
    process.env.OWNER_EMAILS = 'boss@example.test';
    stub({ user: { ...base, user_metadata: { role: 'superadmin', is_admin: true, plan: 'enterprise', plan_type: 'B2B_ENTERPRISE', email: 'boss@example.test', b2b_access: true } } });
    const body = await ask();
    assert.equal(body.isAdmin, false);
    assert.equal(body.hasB2BAccess, false);
    assert.equal(body.role, 'individual');
    assert.equal(body.workspace, 'b2c');
  });

  test('claiming an owner address without confirming it grants nothing; confirming it does', async () => {
    process.env.OWNER_EMAILS = 'boss@example.test';
    stub({ user: { id: base.id, email: 'boss@example.test', email_confirmed_at: null, confirmed_at: null } });
    const unconfirmed = await me.GET(new Request('https://app.example.test/api/extension/me', { headers: { Authorization: 'Bearer abc.def.ghi' } }));
    assert.equal(unconfirmed.status, 403);
    assert.equal((await unconfirmed.json()).isAdmin, undefined);
    stub({ user: { id: base.id, email: 'Boss@Example.test', email_confirmed_at: '2026-01-01T00:00:00Z' } });
    assert.equal((await ask()).isAdmin, true);
  });

  test('with OWNER_EMAILS unset the former owner address has no special rights', async () => {
    delete process.env.OWNER_EMAILS;
    stub({ user: { id: base.id, email: 'boss@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' } });
    assert.equal((await ask()).isAdmin, false);
  });

  test('legitimate admins keep working: profile role and service-set app_metadata', async () => {
    delete process.env.OWNER_EMAILS;
    stub({ user: { ...base }, profile: { role: 'admin' } });
    assert.equal((await ask()).isAdmin, true);
    stub({ user: { ...base, app_metadata: { role: 'admin' } } });
    assert.equal((await ask()).isAdmin, true);
  });
});

describe('OpenAI configuration error', () => {
  test('missing key answers a stable, non-secret 503 and is not retryable', async () => {
    const res = failure.aiNotConfiguredResponse();
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'ai_not_configured');
    assert.equal(body.success, false);
    assert.equal(body.retryable, false);
    assert.match(body.message, /not charged/i);
    assert.ok(!/OPENAI|sk-|key/i.test(JSON.stringify(body)), 'no secret name or value is exposed');
  });

  test('every key-requiring route uses the shared response instead of a misleading 500', () => {
    for (const rel of ['server/proposal.ts', 'server/generate-cv.ts', 'server/extension/parse-dom.ts', 'server/batch/evaluate.ts']) {
      const src = read(rel);
      assert.match(src, /aiNotConfiguredResponse\(\)/, rel);
      assert.ok(!/AI service not configured on server/.test(src), `${rel} still returns the old message`);
    }
  });
});

describe('authentication callback hardening', () => {
  test('redirects always use the current origin', () => {
    assert.match(read('src/lib/guestMode.ts'), /window\.location\.origin\}\/auth/);
    const auth = read('src/pages/Auth.tsx');
    assert.match(auth, /window\.location\.origin\}\/reset-password/);
    assert.ok(!/https?:\/\/(www\.)?sovereignapp\.pro\/(auth|reset-password)/.test(auth));
  });

  test('post-login return paths reject external, protocol-relative and backslash targets', () => {
    const src = read('src/lib/guestMode.ts');
    assert.equal((src.match(/includes\('\\\\'\)/g) || []).length, 2, 'both write and read paths reject backslashes');
    assert.match(read('src/pages/Auth.tsx'), /path\.includes\('\\\\'\)/);
  });

  test('plan and credit state is no longer written into user-editable Auth metadata', () => {
    const src = read('src/contexts/SessionContext.tsx');
    assert.ok(!/auth\.updateUser\(/.test(src));
    assert.ok(!/plan_rank:\s*nextTier/.test(src));
  });

  test('the client never treats user_metadata as an identity or admin source', () => {
    const src = read('src/lib/superadmin.ts');
    assert.ok(!/user_metadata\?\.(email|role|is_admin)/.test(src));
    assert.ok(!/meta\.(role|is_admin)/.test(src));
    assert.ok(!/user_metadata\?\.email/.test(read('public/extension/content.js')));
  });
});