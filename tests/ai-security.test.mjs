/**
 * Phase 1: critical AI API security.
 *
 * Every test runs against a mocked network. No real Supabase project, no
 * database, no AI provider and no external service is contacted. The mocked
 * backend implements the same reservation semantics as the draft SQL in
 * supabase/migration-drafts/ (the SQL itself is NOT executed here), serialised
 * per user the way the row lock in the real function serialises it.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const SUPA = 'https://sandbox-fixture.supabase.test';
const ANON = 'anon-fixture-key';
const SERVICE = 'service-fixture-key';
const PLATFORM_KEY = 'sk-platform-fixture-0123456789';
const CUSTOM_KEY = 'sk-custom-fixture-0123456789';

for (const key of Object.keys(process.env)) {
  if (/OPENAI|OPEN_AI/i.test(key)) delete process.env[key];
}
process.env.SUPABASE_URL = SUPA;
process.env.SUPABASE_ANON_KEY = ANON;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
process.env.GUEST_QUOTA_SECRET = 'guest-fixture-secret-0123456789-abcdefghij';
process.env.OWNER_EMAILS = 'owner@sovereign-fixture.test';
process.env.OPENAI_API_KEY = PLATFORM_KEY;

const proposalApi = (await import('../server/proposal.ts')).default;
const cvApi = (await import('../server/generate-cv.ts')).default;
const followupApi = (await import('../server/generate-followup.ts')).default;
const batchApi = (await import('../server/batch/evaluate.ts')).default;
const parseDomApi = (await import('../server/extension/parse-dom.ts')).default;
const rateLimit = await import('../server/_lib/rateLimit.ts');
const policy = await import('../server/_lib/aiPolicy.ts');
const guest = await import('../server/_lib/guestQuota.ts');
const { TEMPLATE_FALLBACK_NOTICE } = await import('../server/_lib/fallbackMeta.ts');

const realFetch = globalThis.fetch;

// ── JWT-shaped fixtures ───────────────────────────────────────────────────────
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function makeToken(sub, { exp = Math.floor(Date.now() / 1000) + 3600, tag = 'sig' } = {}) {
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp })}.${tag.padEnd(24, 'x')}`;
}
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USER_A = uuid(1);
const USER_B = uuid(2);
const OWNER = uuid(3);
const B2B_USER = uuid(4);

// ── Mocked backend ────────────────────────────────────────────────────────────
function newBackend() {
  const be = {
    tokens: new Map(),         // token -> { id, email, confirmed }
    profiles: new Map(),       // id -> profile row
    ledger: new Map(),         // `${id}:${req}` -> row
    locks: new Map(),
    authCalls: 0,
    profileReads: 0,
    reserveCalls: 0,
    settleCalls: 0,
    openaiCalls: [],           // { auth, body }
    openaiMode: 'ok',          // ok | fail | empty | custom
    openaiContent: null,
    authDown: false,
    rpcMissing: false,
  };
  be.addUser = (id, { email, confirmed = true, profile = {}, tokenTag } = {}) => {
    const token = makeToken(id, { tag: tokenTag || `t${id.slice(-2)}` });
    be.tokens.set(token, { id, email: email || `${id}@fixture.test`, confirmed });
    be.profiles.set(id, {
      id, user_id: id, remaining_credits: 100, single_pass_credits: 0,
      free_proposals_left: 0, free_cvs_left: 0, plan_type: 'standard',
      b2b_access: false, byok_unlocked: false, subscription_status: 'active', ...profile,
    });
    return token;
  };
  be.balance = (id) => be.profiles.get(id).remaining_credits;
  return be;
}

async function withLock(be, id, fn) {
  const prev = be.locks.get(id) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  be.locks.set(id, prev.then(() => next));
  await prev;
  try {
    await new Promise((r) => setTimeout(r, 1)); // widen the window a racy implementation would lose
    return await fn();
  } finally {
    release();
  }
}

function reserve(be, a) {
  const p = be.profiles.get(a.user_id_input);
  if (!p) return { status: 'no_profile' };
  const key = `${a.user_id_input}:${a.request_id_input}`;
  if (be.ledger.has(key)) return { status: 'replay', ledger_status: be.ledger.get(key).status };
  const put = (source, amount) => be.ledger.set(key, { kind: a.kind_input, source, amount, status: 'reserved' });
  if (a.kind_input === 'proposal' && p.free_proposals_left > 0) {
    p.free_proposals_left -= 1; put('free', 1);
    return { status: 'reserved', source: 'free', charged: 0, remaining: p.remaining_credits };
  }
  if (a.kind_input === 'cv' && p.free_cvs_left > 0) {
    p.free_cvs_left -= 1; put('free', 1);
    return { status: 'reserved', source: 'free', charged: 0, remaining: p.remaining_credits };
  }
  if (p.remaining_credits >= a.amount_input) {
    p.remaining_credits -= a.amount_input; put('monthly', a.amount_input);
    return { status: 'reserved', source: 'monthly', charged: a.amount_input, remaining: p.remaining_credits };
  }
  if (p.single_pass_credits >= 1) {
    p.single_pass_credits -= 1; put('pass', 1);
    return { status: 'reserved', source: 'pass', charged: 0, remaining: p.remaining_credits };
  }
  return { status: 'insufficient', remaining: p.remaining_credits };
}

function settle(be, a) {
  const key = `${a.user_id_input}:${a.request_id_input}`;
  const row = be.ledger.get(key);
  const p = be.profiles.get(a.user_id_input);
  if (!row || !p) return { status: 'not_found' };
  if (row.status !== 'reserved') return { status: row.status, noop: true };
  if (a.outcome_input === 'commit') { row.status = 'committed'; return { status: 'committed' }; }
  if (row.source === 'free') {
    if (row.kind === 'proposal') p.free_proposals_left += 1; else p.free_cvs_left += 1;
  } else if (row.source === 'monthly') p.remaining_credits += row.amount;
  else p.single_pass_credits += 1;
  row.status = 'refunded';
  return { status: 'refunded' };
}

const completion = (content) => new Response(
  JSON.stringify({ choices: [{ message: { content } }] }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
);
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function contentFor(be, body) {
  if (be.openaiContent !== null) return typeof be.openaiContent === 'function' ? be.openaiContent(body) : be.openaiContent;
  const sys = String(body.messages?.[0]?.content || '');
  if (/Return JSON: \{ "proposal"/.test(sys)) return JSON.stringify({ proposal: 'Hi, I read the brief and can start with the integration this week. The first step is a short review of the current handoff.', painPoint: 'slow integration', title: 'Integration' });
  if (/extract information from ONE document/.test(sys)) {
    return JSON.stringify({ name_stated_in_document: '', skills: [], experience: [], qualifications: [], requirements: [], ambiguities: [] });
  }
  if (/follow-up/i.test(sys)) return JSON.stringify({ followUp3: 'Checking in on the role.', followUp7: 'One more practical next step.' });
  if (/jobParsing/.test(sys)) return JSON.stringify({ jobParsing: { requiredSkills: ['react'] }, coverLetter: 'A real model cover letter.', linkedInOutreach: 'A real outreach note.', status: 'analysis_complete' });
  if (/Return ONLY JSON matching/.test(sys)) return JSON.stringify({ score: 77, strengths: ['x'], weaknesses: [], suggestions: [], summary: 's' });
  if (/Rewrite the proposal/.test(sys)) return 'A rewritten proposal from the model. It keeps the original offer and names the first practical step.';
  return 'Experienced engineer. Built and shipped three production systems.';
}

function install(be) {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input && input.url ? input.url : input);
    const headers = new Headers(init.headers || {});
    if (url.startsWith(`${SUPA}/auth/v1/user`)) {
      be.authCalls += 1;
      if (be.authDown) return jsonRes({ msg: 'down' }, 503);
      assert.equal(headers.get('apikey'), ANON, 'auth check must use the anon key');
      const token = (headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const u = be.tokens.get(token);
      if (!u) return jsonRes({ code: 401, msg: 'invalid JWT' }, 401);
      return jsonRes({ id: u.id, email: u.email, email_confirmed_at: u.confirmed ? '2026-01-01T00:00:00Z' : null, app_metadata: {} });
    }
    if (url.startsWith(`${SUPA}/rest/v1/profiles`)) {
      assert.equal(headers.get('apikey'), SERVICE, 'profile reads must use the service role on the server');
      be.profileReads += 1;
      const m = decodeURIComponent(url).match(/user_id\.eq\.([0-9a-f-]{36})/);
      const p = m && be.profiles.get(m[1]);
      return jsonRes(p ? [p] : []);
    }
    if (url.startsWith(`${SUPA}/rest/v1/rpc/`)) {
      assert.equal(headers.get('apikey'), SERVICE, 'credit RPCs must be called with the service role only');
      if (be.rpcMissing) return jsonRes({ code: 'PGRST202' }, 404);
      const name = url.split('/rpc/')[1];
      const args = JSON.parse(String(init.body || '{}'));
      if (name === 'ai_action_reserve') {
        be.reserveCalls += 1;
        return jsonRes(await withLock(be, args.user_id_input, () => reserve(be, args)));
      }
      if (name === 'ai_action_settle') {
        be.settleCalls += 1;
        return jsonRes(await withLock(be, args.user_id_input, () => settle(be, args)));
      }
      return jsonRes({}, 404);
    }
    if (url.startsWith('https://api.openai.com/')) {
      const body = JSON.parse(String(init.body || '{}'));
      be.openaiCalls.push({ auth: headers.get('authorization'), body });
      if (be.openaiMode === 'fail') return new Response('{"error":"boom"}', { status: 500 });
      if (be.openaiMode === 'empty') return completion('');
      return completion(contentFor(be, body));
    }
    throw new Error(`unexpected network call: ${url}`);
  };
}

let ipCounter = 0;
function request(api, path, body, { token, headers = {}, ip, rawBody, method = 'POST', cookie } = {}) {
  const raw = rawBody !== undefined ? rawBody : JSON.stringify(body ?? {});
  return api.POST(new Request(`https://app.fixture.test${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': ip || `198.51.100.${(ipCounter += 1) % 250}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw,
  }));
}

const PROPOSAL = { jobDescription: 'We need a React developer to build an analytics dashboard with charts.' };
const proposal = (opts, body = PROPOSAL) => request(proposalApi, '/api/proposal', body, opts);
const reqId = (n) => `req-${String(n).padStart(4, '0')}-abcdefghijklmnop`;

let be;
beforeEach(() => {
  rateLimit.__resetRateLimits();
  rateLimit.__setRateLimitClock(null);
  be = newBackend();
  install(be);
});
afterEach(() => { globalThis.fetch = realFetch; });

const silence = (fn) => async () => {
  const e = console.error; const w = console.warn;
  console.error = () => {}; console.warn = () => {};
  try { await fn(); } finally { console.error = e; console.warn = w; }
};

// ───────────────────────────────────────────────────────────────────────────────
describe('1. authentication is verified, never inferred from a header', () => {
  test('fake bearer tokens are rejected on every AI route, never downgraded to guest', async () => {
    const forged = makeToken(USER_A, { tag: 'forged' });
    const junk = 'abcdefghijklmnopqrstuvwxyz0123456789'; // 36 chars: passed the old hasBearer() check
    const calls = [
      [proposalApi, '/api/proposal', PROPOSAL],
      [cvApi, '/api/generate-cv', { mode: 'optimize', existingCvText: 'Ten years building payment systems at scale.' }],
      [cvApi, '/api/smart-match', { jobDescription: 'React developer needed for a dashboard project.', intent: 'smart-match' }],
      [cvApi, '/api/optimize-proposal', { optimizationType: 'acceptance-score', proposal: 'Hi there, I can help.', jobDescription: 'Need a dev.' }],
      [followupApi, '/api/generate-followup', { type: 'followup', jobDescription: 'React role' }],
      [batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] }],
      [parseDomApi, '/api/extension/parse-dom', { pageText: 'x'.repeat(60), pageTitle: 't' }],
    ];
    for (const [api, path, body] of calls) {
      for (const token of [forged, junk]) {
        const res = await request(api, path, body, { token });
        assert.equal(res.status, 401, `${path} must reject a fake token`);
        const json = await res.json();
        assert.equal(json.error, 'invalid_token');
        assert.notEqual(json.error, 'guest_limit');
        assert.equal(res.headers.get('set-cookie'), null, 'a rejected token must not mint a guest cookie');
      }
    }
    assert.equal(be.openaiCalls.length, 0, 'no model call for a rejected token');
    assert.equal(be.reserveCalls, 0);
  });

  test('an expired token is rejected', async () => {
    const expired = makeToken(USER_A, { exp: Math.floor(Date.now() / 1000) - 60 });
    be.tokens.set(expired, { id: USER_A, email: 'a@fixture.test', confirmed: true });
    const res = await proposal({ token: expired });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, 'invalid_token');
    assert.equal(be.openaiCalls.length, 0);
  });

  test('a malformed Authorization header is rejected, not ignored', async () => {
    for (const value of ['Bearer', 'Basic abcdefghijklmnopqrstuvwxyz', 'Bearer a b', `Bearer ${'a.b.c'}`, `Bearer ${'x'.repeat(5000)}`]) {
      const res = await proposal({ headers: { Authorization: value } });
      assert.equal(res.status, 401, value.slice(0, 20));
    }
    assert.equal(be.openaiCalls.length, 0);
  });

  test('the anon API key is not a user session', async () => {
    const anonJwt = makeToken('anon-role', { tag: 'anonkey' });
    const res = await proposal({ token: anonJwt });
    assert.equal(res.status, 401);
  });

  test('a valid user token works and the identity comes from the verified token, not the body', async () => {
    const tokenA = be.addUser(USER_A);
    be.addUser(USER_B);
    const res = await proposal({ token: tokenA }, { ...PROPOSAL, userId: USER_B, user_id: USER_B, uid: USER_B });
    assert.equal(res.status, 200);
    assert.equal(be.balance(USER_A), 80, 'the caller is charged');
    assert.equal(be.balance(USER_B), 100, 'the user named in the body is untouched');
  });

  test('when Supabase Auth is unreachable the request fails closed (503), not open and not as guest', async () => {
    const token = be.addUser(USER_A);
    be.authDown = true;
    const res = await proposal({ token });
    assert.equal(res.status, 503);
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(be.balance(USER_A), 100);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('2. server-side credit enforcement', () => {
  test('User A cannot spend User B credits', async () => {
    const tokenA = be.addUser(USER_A, { profile: { remaining_credits: 0 } });
    be.addUser(USER_B, { profile: { remaining_credits: 500 } });
    const res = await proposal({ token: tokenA }, { ...PROPOSAL, userId: USER_B, creditsOwner: USER_B });
    assert.equal(res.status, 402);
    assert.equal(be.balance(USER_B), 500);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('insufficient credits: 402, no model call, nothing deducted', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 19 } });
    const res = await proposal({ token });
    assert.equal(res.status, 402);
    const json = await res.json();
    assert.equal(json.required, 20);
    assert.equal(json.available, 19);
    assert.equal(be.balance(USER_A), 19);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('a successful paid action costs exactly 20 credits and reports it', async () => {
    const token = be.addUser(USER_A);
    const res = await proposal({ token });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.creditsCharged, 20);
    assert.equal(json.usedFreeAllowance, false);
    assert.equal(json.creditsRemaining, 80);
    assert.equal(be.balance(USER_A), 80);
  });

  test('the server cost equals the existing product rule everywhere', () => {
    assert.equal(policy.SERVER_COST_PER_ACTION, 20);
    assert.match(read('src/lib/credits.ts'), /COST_PER_ACTION = 20;/);
    assert.match(read('supabase/functions/_shared/actionCredits.ts'), /COST_PER_ACTION = 20;/);
    assert.equal(policy.AI_POLICIES.proposal.credits, 20);
    assert.equal(policy.AI_POLICIES.cv.credits, 20);
  });

  test('the free proposal is used before credits, then credits are charged', async () => {
    const token = be.addUser(USER_A, { profile: { free_proposals_left: 1 } });
    const first = await (await proposal({ token })).json();
    assert.equal(first.usedFreeAllowance, true);
    assert.equal(first.creditsCharged, 0);
    assert.equal(be.balance(USER_A), 100);
    const second = await (await proposal({ token })).json();
    assert.equal(second.creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
  });

  test('CV generation is charged the same way (route and body cannot make it free)', async () => {
    const token = be.addUser(USER_A);
    const res = await request(cvApi, '/api/generate-cv', {
      mode: 'generate', formData: { fullName: 'Sam Lee', experience: 'Backend engineer for 8 years.', skills: 'Go, SQL' },
    }, { token });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
  });

  test('provider failure refunds the reservation (credits and free allowance)', silence(async () => {
    const token = be.addUser(USER_A, { profile: { free_proposals_left: 1 } });
    be.openaiMode = 'fail';
    const res = await proposal({ token });
    assert.equal(res.status, 500);
    assert.equal(be.profiles.get(USER_A).free_proposals_left, 1, 'free allowance restored');
    be.profiles.get(USER_A).free_proposals_left = 0;
    const res2 = await proposal({ token });
    assert.equal(res2.status, 500);
    assert.equal(be.balance(USER_A), 100, 'credits restored');
    for (const row of be.ledger.values()) assert.equal(row.status, 'refunded');
  }));

  test('an empty model result is not charged', silence(async () => {
    const token = be.addUser(USER_A);
    be.openaiMode = 'empty';
    const res = await proposal({ token });
    assert.equal(res.status, 500);
    assert.equal(be.balance(USER_A), 100);
  }));

  test('a validation error after reservation is refunded', async () => {
    const token = be.addUser(USER_A);
    const res = await proposal({ token }, { jobDescription: 'short' });
    assert.equal(res.status, 400);
    assert.equal(be.balance(USER_A), 100);
  });

  test('concurrent requests cannot spend the same credits twice', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 40 } });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      proposal({ token, headers: { 'Idempotency-Key': reqId(i) }, ip: `203.0.113.${i + 1}` })));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 200, 402, 402, 402, 402, 402, 402, 402, 402]);
    assert.equal(be.balance(USER_A), 0);
    assert.equal(be.openaiCalls.length, 2, 'the model runs only for requests that reserved credits');
  });

  test('a repeated request id is a replay: no second model call, no second charge', async () => {
    const token = be.addUser(USER_A);
    const key = { 'Idempotency-Key': reqId(1) };
    const first = await proposal({ token, headers: key });
    assert.equal(first.status, 200);
    const again = await proposal({ token, headers: key });
    assert.equal(again.status, 409);
    assert.equal((await again.json()).error, 'duplicate_request');
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.openaiCalls.length, 1);
  });

  test('a refunded request id cannot be reused for a free retry', silence(async () => {
    const token = be.addUser(USER_A);
    const key = { 'Idempotency-Key': reqId(2) };
    be.openaiMode = 'fail';
    assert.equal((await proposal({ token, headers: key })).status, 500);
    be.openaiMode = 'ok';
    assert.equal((await proposal({ token, headers: key })).status, 409);
    assert.equal(be.openaiCalls.length, 1);
  }));
  test('the same request id sent in parallel runs the model once and charges once', async () => {
    const token = be.addUser(USER_A);
    const key = { 'Idempotency-Key': reqId(30) };
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => proposal({ token, headers: key, ip: `198.51.100.${i + 1}` })));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409]);
    assert.equal(be.openaiCalls.length, 1, 'exactly one model call');
    assert.equal(be.balance(USER_A), 80, 'exactly one charge');
  });

  test('parallel failed AI operations all refund: no credit is lost and none is kept', silence(async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100 } });
    be.openaiMode = 'fail';
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      proposal({ token, headers: { 'Idempotency-Key': reqId(40 + i) }, ip: `198.51.100.${i + 20}` })));
    for (const res of results) assert.ok([500, 503, 504].includes(res.status), `status ${res.status}`);
    assert.equal(be.balance(USER_A), 100, 'every failed reservation was refunded');
    assert.ok(be.ledger.size > 0);
    for (const row of be.ledger.values()) assert.equal(row.status, 'refunded');
  }));

  test('a caller can only ever spend their own credits, whatever ids the body claims', async () => {
    const tokenA = be.addUser(USER_A, { profile: { remaining_credits: 100 } });
    const tokenB = be.addUser(USER_B, { profile: { remaining_credits: 100 } });
    await proposal({ token: tokenB }, { ...PROPOSAL, userId: USER_A, user_id: USER_A, id: USER_A, profileId: USER_A });
    assert.equal(be.balance(USER_A), 100, "another user's body ids never touch this balance");
    assert.equal(be.balance(USER_B), 80, 'the verified caller is the one charged');
    // Interleaved spending by two users stays separate.
    await Promise.all([
      proposal({ token: tokenA, headers: { 'Idempotency-Key': reqId(50) }, ip: '198.51.100.60' }),
      proposal({ token: tokenB, headers: { 'Idempotency-Key': reqId(51) }, ip: '198.51.100.61' }),
    ]);
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.balance(USER_B), 60);
  });

  test('a missing platform OpenAI key is a transparent 503 configuration error and is never charged', silence(async () => {
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const token = be.addUser(USER_A, { profile: { free_proposals_left: 1 } });
      const res = await proposal({ token });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, 'ai_not_configured');
      assert.equal(body.retryable, false);
      assert.ok(!/sk-|OPENAI/i.test(JSON.stringify(body)), 'no secret name or value is exposed');
      assert.equal(be.balance(USER_A), 100, 'credits restored');
      assert.equal(be.profiles.get(USER_A).free_proposals_left, 1, 'free allowance restored');
      assert.equal(be.openaiCalls.length, 0);
      for (const row of be.ledger.values()) assert.equal(row.status, 'refunded');
    } finally {
      process.env.OPENAI_API_KEY = saved;
    }
  }));
  test('a request id used by one user is not a replay for another user', async () => {
    const tokenA = be.addUser(USER_A);
    const tokenB = be.addUser(USER_B);
    const key = { 'Idempotency-Key': reqId(60) };
    assert.equal((await proposal({ token: tokenA, headers: key })).status, 200);
    const other = await proposal({ token: tokenB, headers: key, ip: '198.51.100.70' });
    assert.equal(other.status, 200, 'the ledger is keyed by user and request id');
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.balance(USER_B), 80);
  });

  test('the client cannot decide that an operation is free or change plan, credits or key', async () => {
    const token = be.addUser(USER_A);
    const res = await proposal({ token }, {
      ...PROPOSAL, cost: 0, free: true, creditsCharged: 0, usedFreeAllowance: true, plan: 'enterprise',
      plan_type: 'B2B_ENTERPRISE', credits: 999999, remaining_credits: 999999, isOwner: true,
      isByok: true, skipCredits: true, customApiKey: CUSTOM_KEY,
    });
    assert.equal(res.status, 200);
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.openaiCalls[0].auth, `Bearer ${PLATFORM_KEY}`, 'an ineligible account cannot route to its own key to skip billing');
  });

  test('dev_mode and similar switches do not bypass credits in any form', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 0 } });
    const attempts = [
      request(proposalApi, '/api/proposal?dev_mode=true&devMode=1', { ...PROPOSAL, dev_mode: true, devMode: true, dev_byok_simulate: true }, { token, headers: { 'x-dev-mode': 'true', 'x-sovereign-dev': '1' } }),
      request(cvApi, '/api/generate-cv?dev_mode=true', { mode: 'optimize', existingCvText: 'Ten years in payments engineering.', dev_mode: true }, { token, headers: { 'x-dev-mode': 'true' } }),
    ];
    for (const res of await Promise.all(attempts)) assert.equal(res.status, 402);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('BYOK: only an eligible account with its own key skips the charge', async () => {
    const eligible = be.addUser(USER_A, { profile: { byok_unlocked: true } });
    const ok = await proposal({ token: eligible }, { ...PROPOSAL, customApiKey: CUSTOM_KEY });
    assert.equal(ok.status, 200);
    assert.equal(be.balance(USER_A), 100);
    assert.equal(be.openaiCalls[0].auth, `Bearer ${CUSTOM_KEY}`);
    assert.equal(be.reserveCalls, 0);

    const plain = be.addUser(USER_B);
    const res = await proposal({ token: plain }, { ...PROPOSAL, customApiKey: CUSTOM_KEY });
    assert.equal(res.status, 200);
    assert.equal(be.balance(USER_B), 80);
    assert.equal(be.openaiCalls[1].auth, `Bearer ${PLATFORM_KEY}`);
  });

  test('owner exemption needs a confirmed owner email from the verified token', async () => {
    const owner = be.addUser(OWNER, { email: 'owner@sovereign-fixture.test', confirmed: true });
    assert.equal((await proposal({ token: owner })).status, 200);
    assert.equal(be.balance(OWNER), 100);
    assert.equal(be.reserveCalls, 0);

    const spoof = be.addUser(USER_A, { email: 'owner@sovereign-fixture.test', confirmed: false });
    assert.equal((await proposal({ token: spoof })).status, 403);
    assert.equal(be.balance(USER_A), 100, 'an unconfirmed address cannot spend credits');

    const other = be.addUser(USER_B);
    await proposal({ token: other }, { ...PROPOSAL, email: 'owner@sovereign-fixture.test', userEmail: 'owner@sovereign-fixture.test' });
    assert.equal(be.balance(USER_B), 80, 'an email in the body grants nothing');
  });

  test('a paused account cannot run paid actions', async () => {
    const token = be.addUser(USER_A, { profile: { subscription_status: 'paused' } });
    assert.equal((await proposal({ token })).status, 403);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('if the credit service is unavailable, paid actions fail closed', async () => {
    const token = be.addUser(USER_A);
    be.rpcMissing = true;
    const res = await proposal({ token });
    assert.equal(res.status, 503);
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(be.balance(USER_A), 100);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('3. guests keep a separate, bounded quota (one CV and one proposal, independent)', () => {
  function cookieFrom(res) {
    return (res.headers.get('set-cookie') || '').split(';')[0];
  }

  const CV_BODY = { mode: 'optimize', existingCvText: 'Ten years building payment systems at scale for banks and fintechs.' };
  const guestCv = (opts, body = CV_BODY) => request(cvApi, '/api/generate-cv', body, opts);
  const tokenBody = (res) => decodeURIComponent(cookieFrom(res).split('=').slice(1).join('=')).split('.')[1];

  test('a guest can create one CV without signing in', async () => {
    const ip = '192.0.2.20';
    const first = await guestCv({ ip });
    assert.equal(first.status, 200);
    const json = await first.json();
    assert.ok(json.cv, 'a real CV is returned to an anonymous visitor');
    assert.deepEqual(json.guestRemainingByKind, { cv: 0, proposal: 1 });
    assert.equal(tokenBody(first), 'c1p0', 'the signed cookie records the CV only');
    assert.equal(be.authCalls, 0, 'no sign-in was needed');
    assert.equal(be.reserveCalls, 0, 'guests never touch the credit ledger');
    assert.equal(be.openaiCalls.length, 1);
  });

  test('a guest can create one proposal without signing in', async () => {
    const ip = '192.0.2.21';
    const first = await proposal({ ip });
    assert.equal(first.status, 200);
    const json = await first.json();
    assert.deepEqual(json.guestRemainingByKind, { cv: 1, proposal: 0 });
    assert.equal(tokenBody(first), 'c0p1', 'the signed cookie records the proposal only');
    assert.equal(be.authCalls, 0);
    assert.equal(be.reserveCalls, 0);
  });

  test('a guest can create both, in either order: the two allowances are independent', async () => {
    const ip = '192.0.2.22';
    const cvFirst = await guestCv({ ip });
    assert.equal(cvFirst.status, 200);
    const proposalSecond = await proposal({ ip, cookie: cookieFrom(cvFirst) });
    assert.equal(proposalSecond.status, 200, 'spending the CV allowance did not spend the proposal allowance');
    assert.equal(tokenBody(proposalSecond), 'c1p1');

    const other = '192.0.2.23';
    const proposalFirst = await proposal({ ip: other });
    assert.equal(proposalFirst.status, 200);
    const cvSecond = await guestCv({ ip: other, cookie: cookieFrom(proposalFirst) });
    assert.equal(cvSecond.status, 200, 'spending the proposal allowance did not spend the CV allowance');
    assert.equal(tokenBody(cvSecond), 'c1p1');
    assert.equal(be.openaiCalls.length, 4);
  });

  test('a guest cannot create a second CV, and the proposal allowance is still theirs', async () => {
    const ip = '192.0.2.24';
    const first = await guestCv({ ip });
    assert.equal(first.status, 200);
    const calls = be.openaiCalls.length;
    const second = await guestCv({ ip, cookie: cookieFrom(first) });
    assert.equal(second.status, 401);
    const blocked = await second.json();
    assert.equal(blocked.error, 'guest_limit');
    assert.equal(blocked.kind, 'cv');
    assert.equal(blocked.gate, true);
    assert.match(blocked.message, /free CV/i);
    assert.match(blocked.message, /sign in or upgrade/i);
    assert.equal(be.openaiCalls.length, calls, 'no model call is made for a blocked request');
    assert.equal((await proposal({ ip, cookie: cookieFrom(first) })).status, 200);
  });

  test('a guest cannot create a second proposal, and the CV allowance is still theirs', async () => {
    const ip = '192.0.2.25';
    const first = await proposal({ ip });
    assert.equal(first.status, 200);
    const calls = be.openaiCalls.length;
    const second = await proposal({ ip, cookie: cookieFrom(first) });
    assert.equal(second.status, 401);
    const blocked = await second.json();
    assert.equal(blocked.error, 'guest_limit');
    assert.equal(blocked.kind, 'proposal');
    assert.match(blocked.message, /free proposal/i);
    assert.match(blocked.message, /sign in or upgrade/i);
    assert.equal(be.openaiCalls.length, calls);
    assert.equal((await guestCv({ ip, cookie: cookieFrom(first) })).status, 200);
  });

  test('both allowances used: both kinds are blocked, from the cookie or from the header token', async () => {
    const ip = '192.0.2.26';
    const a = await guestCv({ ip });
    const b = await proposal({ ip, cookie: cookieFrom(a) });
    const cookie = cookieFrom(b);
    assert.equal((await guestCv({ ip, cookie })).status, 401);
    assert.equal((await proposal({ ip, cookie })).status, 401);
    const token = decodeURIComponent(cookie.split('=').slice(1).join('='));
    assert.equal((await guestCv({ ip, headers: { 'x-sovereign-guest': token } })).status, 401);
    assert.equal((await proposal({ ip, headers: { 'x-sovereign-guest': token } })).status, 401);
  });

  test('a failed generation does not use up the allowance', silence(async () => {
    const ip = '192.0.2.27';
    be.openaiMode = 'fail';
    const failed = await guestCv({ ip });
    assert.equal(failed.status, 500);
    assert.doesNotMatch(failed.headers.get('set-cookie') || '', /c1p0/);
    be.openaiMode = 'ok';
    assert.equal((await guestCv({ ip, cookie: cookieFrom(failed) })).status, 200);
  }));

  test('refining a proposal requires a signed-in Pro account and spends neither guest allowance', async () => {
    const ip = '192.0.2.28';
    const refine = await request(cvApi, '/api/optimize-proposal', { optimizationType: 'acceptance-score', proposal: 'Hi there, I can help.', jobDescription: 'Need a dev.' }, { ip });
    assert.equal(refine.status, 401);
    assert.equal((await guestCv({ ip })).status, 200);
    assert.equal((await proposal({ ip })).status, 200);
  });

  test('two parallel requests cannot spend the same guest allowance twice', async () => {
    const ip = '192.0.2.29';
    const seed = await guestCv({ ip: '192.0.2.30' });
    const cookie = cookieFrom(seed);
    const [a, b] = await Promise.all([proposal({ ip, cookie }), proposal({ ip, cookie })]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409], 'one is served, the other waits for the first');
    assert.equal((await (a.status === 409 ? a : b).json()).error, 'guest_busy');
  });

  test('registered Free accounts get the same limits: one CV and one proposal, independent, lifetime', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'free', remaining_credits: 0, free_proposals_left: 1, free_cvs_left: 1 } });
    const cvOne = await (await guestCv({ token })).json();
    assert.equal(cvOne.usedFreeAllowance, true);
    assert.equal(be.profiles.get(USER_A).free_cvs_left, 0);
    assert.equal(be.profiles.get(USER_A).free_proposals_left, 1, 'the CV did not use the proposal allowance');

    const proposalOne = await (await proposal({ token })).json();
    assert.equal(proposalOne.usedFreeAllowance, true);
    assert.equal(be.profiles.get(USER_A).free_proposals_left, 0);

    assert.equal((await guestCv({ token })).status, 402, 'no second free CV');
    assert.equal((await proposal({ token })).status, 402, 'no second free proposal');
    assert.equal(be.balance(USER_A), 0, 'nothing was charged');
  });

  test('the Free allowance is the same number the guest gets, and is defined once per kind', () => {
    assert.deepEqual({ ...guest.GUEST_LIMITS }, { cv: 1, proposal: 1 });
    const sql = read('supabase/migrations/202610280004_free_proposal_cv_allowance.sql');
    assert.match(sql, /free_proposals_left[^;]*DEFAULT 1/i);
    assert.match(sql, /free_cvs_left[^;]*DEFAULT 1/i);
  });

  test('paid plans keep their entitlements: the guest limits never apply to a signed-in paid user', async () => {
    const token = be.addUser(USER_B, { profile: { plan_type: 'pro', remaining_credits: 100, free_proposals_left: 0, free_cvs_left: 0 } });
    for (let i = 0; i < 3; i += 1) assert.equal((await guestCv({ token })).status, 200);
    for (let i = 0; i < 2; i += 1) assert.equal((await proposal({ token })).status, 200);
    assert.equal(be.balance(USER_B), 100 - 5 * policy.SERVER_COST_PER_ACTION, 'paid users are charged credits exactly as before');
    assert.equal(policy.SERVER_COST_PER_ACTION, 20);
  });

  test('a guest cookie with a bad signature is not trusted: it starts a fresh identity, never a raised quota', async () => {
    const ip = '192.0.2.11';
    const first = await proposal({ ip });
    const original = decodeURIComponent(cookieFrom(first).split('=').slice(1).join('='));
    const [id, body] = original.split('.');
    assert.equal(body, 'c0p1');
    const forged = encodeURIComponent(`${id}.c0p0.${'0'.repeat(32)}`);
    const second = await proposal({ ip, cookie: `sovereign_guest=${forged}` });
    assert.equal(second.status, 200);
    const next = decodeURIComponent(cookieFrom(second).split('=').slice(1).join('='));
    assert.notEqual(next.split('.')[0], id, 'the forged identity is discarded');
    // The legitimate signed cookie still carries its own count.
    const third = await proposal({ ip, cookie: cookieFrom(first) });
    assert.equal(third.status, 401);
    assert.equal((await third.json()).error, 'guest_limit');
  });

  test('editing the counters of a real token, to reset it, does not work', async () => {
    const ip = '192.0.2.13';
    const first = await guestCv({ ip });
    const original = decodeURIComponent(cookieFrom(first).split('=').slice(1).join('='));
    const [id, , sig] = original.split('.');
    const edited = `${id}.c0p0.${sig}`;
    const viaHeader = await guestCv({ ip, cookie: cookieFrom(first), headers: { 'x-sovereign-guest': edited } });
    assert.equal(viaHeader.status, 401, 'an edited token never lowers what the genuine cookie recorded');
    const viaHeaderAlone = await guestCv({ ip, headers: { 'x-sovereign-guest': edited } });
    assert.equal(viaHeaderAlone.status, 200, 'an edited token is ignored: the server issues a fresh identity bounded by the address cap');
    assert.equal(tokenBody(viaHeaderAlone), 'c1p0');
  });

  test('dropping the cookie cannot reset the quota forever: per-address daily cap', async () => {
    const ip = '192.0.2.12';
    let ok = 0;
    let blocked = 0;
    for (let i = 0; i < policy.GUEST_IP_DAILY.limit + 3; i += 1) {
      // fresh clock window for the per-minute limits, same address, no cookie
      rateLimit.__setRateLimitClock(() => Date.now() + i * 61_000);
      const res = await proposal({ ip });
      if (res.status === 200) ok += 1;
      else if (res.status === 429) {
        blocked += 1;
        assert.equal((await res.json()).error, 'guest_ip_limit', 'the address cap is reported as such, not as a used allowance');
      }
    }
    assert.equal(ok, policy.GUEST_IP_DAILY.limit);
    assert.equal(blocked, 3);
  });

  test('guest access fails closed when no signing secret is configured, and no other credential is a fallback', silence(async () => {
    const saved = { g: process.env.GUEST_QUOTA_SECRET, s: process.env.SUPABASE_SERVICE_ROLE_KEY, o: process.env.OPENAI_API_KEY };
    // The service role key and the OpenAI key are present and long: they must not be used as the signing key.
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-fixture-0123456789-abcdefghijklmnop';
    process.env.OPENAI_API_KEY = 'sk-fixture-0123456789-abcdefghijklmnopqrstuvwx';
    delete process.env.GUEST_QUOTA_SECRET;
    guest.__resetGuestConfigLog();
    const logged = [];
    const originalError = console.error;
    console.error = (...args) => logged.push(args.join(' '));
    try {
      for (const call of [() => proposal({}), () => guestCv({})]) {
        const res = await call();
        assert.equal(res.status, 503);
        const body = await res.json();
        assert.equal(body.code, 'guest_quota_not_configured');
        assert.equal(body.configError, true);
        assert.equal(body.reason, 'missing');
        assert.match(body.message, /GUEST_QUOTA_SECRET/);
        assert.match(body.message, /server configuration/i);
        assert.doesNotMatch(body.message, /please sign in/i, 'a deployment problem is not presented as the visitor\'s to fix');
        assert.ok(!JSON.stringify(body).includes('service-role-fixture'));
        assert.ok(!res.headers.get('set-cookie'), 'no guest cookie is signed without a dedicated secret');
      }
      assert.equal(be.openaiCalls.length, 0);
      const log = logged.join('\n');
      assert.match(log, /GUEST_QUOTA_SECRET/);
      assert.ok(!log.includes('service-role-fixture') && !log.includes('sk-fixture'), 'the log names the variable, never a value');
      // Signed-in accounts do not depend on the guest secret (the real credentials are back in place).
      process.env.SUPABASE_SERVICE_ROLE_KEY = saved.s; process.env.OPENAI_API_KEY = saved.o;
      const token = be.addUser(USER_A);
      assert.equal((await proposal({ token })).status, 200);
    } finally {
      console.error = originalError;
      process.env.GUEST_QUOTA_SECRET = saved.g; process.env.SUPABASE_SERVICE_ROLE_KEY = saved.s; process.env.OPENAI_API_KEY = saved.o;
    }
  }));

  test('the secret is only ever read on the server and never reaches the browser bundle', () => {
    for (const rel of ['src', 'public']) {
      const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (
        e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]
      ));
      for (const file of walk(rel).filter((f) => /\.(ts|tsx|js|mjs|html|json)$/.test(f))) {
        assert.doesNotMatch(read(file), /GUEST_QUOTA_SECRET/, `${file} must not reference the guest signing secret`);
      }
    }
    assert.doesNotMatch(read('vite.config.ts'), /GUEST_QUOTA_SECRET/);
    assert.doesNotMatch(read('.env.example'), /VITE_GUEST_QUOTA_SECRET/);
  });

  test('guests cannot use follow-up or batch evaluation', async () => {
    assert.equal((await request(followupApi, '/api/generate-followup', { type: 'followup' })).status, 401);
    assert.equal((await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] })).status, 401);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('the old "any 20+ character Bearer is authenticated" shortcut is gone', () => {
    const src = read('server/_lib/guestQuota.ts');
    assert.doesNotMatch(src, /hasBearer/);
    assert.match(src, /authenticated = false/);
    assert.equal(guest.inspectGuestQuota(new Request('https://x.test/', { headers: { Authorization: `Bearer ${'z'.repeat(40)}` } })).authed, false);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('4. batch evaluation is entitled, bounded and honest', () => {
  const cand = (n) => ({ fullName: `Candidate ${n}`, title: 'Engineer', experienceYears: 5, skills: ['go', 'sql'], summary: 'Backend engineer.' });
  const batch = (opts, body) => request(batchApi, '/api/batch/evaluate', body, opts);

  test('a normal account without B2B access is refused', async () => {
    const token = be.addUser(USER_A);
    const res = await batch({ token }, { candidates: [cand(1)] });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'b2b_required');
    assert.equal(be.openaiCalls.length, 0);
  });

  test('a B2B account is served: one neutral document report per file, in upload order, labelled as AI generated', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const res = await batch({ token }, { candidates: [cand(1), cand(2), cand(3)], jobContext: 'Backend role', requirements: ['go', 'sql'], batchId: 'b-1' });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.aiGenerated, true);
    assert.equal(json.fallback, false);
    assert.equal(json.source, 'ai');
    assert.equal(json.textMatchCount, 0);
    assert.deepEqual(json.documents.map((d) => d.fullName), ['Candidate 1', 'Candidate 2', 'Candidate 3'], 'documents keep the order they were sent');
    assert.ok(json.documents.every((d) => d.analysisSource === 'ai' && d.report.source === 'ai_extraction'));
    assert.equal(json.rankedCandidates, undefined, 'there is no ranked list');
    assert.equal(be.reserveCalls, 0, 'batch is billed to the organisation ledger, never the personal balance');
    assert.equal(be.openaiCalls.length, 3, 'one extraction call per document');
  });

  test('the active response carries no hiring label, score, rank, category or recommendation', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    be.openaiContent = JSON.stringify({
      name_stated_in_document: 'Candidate 1', skills: [], experience: [], qualifications: [], requirements: [], ambiguities: [],
      hiring_verdict: 'STRONG_HIRE', overallScore: 97, recommendation: 'Strong Fit', risk_assessment: { risk_level: 'HIGH_RISK' }, rank: 1,
    });
    const res = await batch({ token }, { candidates: [cand(1), cand(2)], requirements: ['go'] });
    const text = JSON.stringify(await res.json());
    assert.doesNotMatch(text, /STRONG_HIRE|NO_HIRE|HIGH_RISK|SUSPICIOUS|AUTHENTIC|Strong Fit|hiring_verdict|overallScore|match_score|matchScore|rankPosition|"rank"|leaderboard|shortlist/i);
    assert.doesNotMatch(text, /"score"|percentile|suitab/i);
  });

  test('evidence references real document content: an invented excerpt is dropped and a missing requirement is not read as absence', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const rawContent = 'Mia Stone\nBackend Engineer at Orbit Ltd, 2018-2023\nSkills: Go, PostgreSQL, Docker\nBuilt payment APIs in Go.';
    be.openaiContent = JSON.stringify({
      name_stated_in_document: 'Mia Stone',
      skills: [{ name: 'Go', excerpt: 'Skills: Go, PostgreSQL, Docker' }, { name: 'Haskell', excerpt: 'Ten years of Haskell' }],
      experience: [],
      qualifications: [],
      requirements: [
        { requirement: 'go', mentions: [{ statement: 'Go is listed under skills.', excerpt: 'Skills: Go, PostgreSQL, Docker' }] },
        { requirement: 'haskell', mentions: [{ statement: 'Haskell expertise.', excerpt: 'Ten years of Haskell' }] },
      ],
      ambiguities: [],
    });
    const res = await batch({ token }, { candidates: [{ fullName: 'Mia Stone', rawContent }], requirements: ['go', 'haskell'] });
    const { documents } = await res.json();
    const report = documents[0].report;
    const go = report.requirements.find((r) => r.requirement === 'go');
    const haskell = report.requirements.find((r) => r.requirement === 'haskell');
    assert.equal(go.status, 'evidence_found');
    assert.ok(go.evidence.length > 0 && go.evidence.every((e) => rawContent.includes(e.excerpt)), 'every excerpt is text from the document');
    assert.equal(haskell.status, 'no_evidence_found');
    assert.deepEqual(haskell.evidence, []);
    assert.match(haskell.note, /does not mean the person lacks it/);
    assert.deepEqual(report.skills.map((s) => s.name), ['Go'], 'a skill the document does not contain is dropped');
    assert.doesNotMatch(JSON.stringify(documents), /Ten years of Haskell/);
  });

  test('a requirement the model missed is still found by the document text search', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const rawContent = 'Ola Berg\nSkills: SQL, Docker, Kubernetes\nTen years of experience.';
    be.openaiContent = JSON.stringify({ name_stated_in_document: 'Ola Berg', skills: [], experience: [], qualifications: [], requirements: [{ requirement: 'docker', mentions: [] }], ambiguities: [] });
    const res = await batch({ token }, { candidates: [{ fullName: 'Ola Berg', rawContent }], requirements: ['docker'] });
    const report = (await res.json()).documents[0].report;
    assert.equal(report.requirements[0].status, 'evidence_found');
    assert.ok(rawContent.includes(report.requirements[0].evidence[0].excerpt));
  });

  test('more than the maximum number of candidates is refused before any model call', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const res = await batch({ token }, { candidates: Array.from({ length: policy.MAX_BATCH_CANDIDATES + 1 }, (_, i) => cand(i)) });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error, 'too_many_candidates');
    assert.equal(be.openaiCalls.length, 0);
  });

  test('oversized bodies are refused (declared and actual)', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const big = 'x'.repeat(policy.AI_POLICIES.batch_evaluate.maxBodyBytes + 10);
    const declared = await batch({ token, headers: { 'content-length': String(big.length) } }, { candidates: [{ fullName: big }] });
    assert.equal(declared.status, 413);
    const actual = await batch({ token }, { candidates: [{ fullName: big }] });
    assert.equal(actual.status, 413);
    const proposalBig = await proposal({ token }, { jobDescription: 'y'.repeat(policy.AI_POLICIES.proposal.maxBodyBytes + 10) });
    assert.equal(proposalBig.status, 413);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('malformed JSON is a 400, not an empty request', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const res = await batch({ token, rawBody: '{"candidates": [' }, undefined);
    assert.equal(res.status, 400);
    const arr = await batch({ token, rawBody: '[1,2,3]' }, undefined);
    assert.equal(arr.status, 400);
  });

  test('candidate fields are truncated before they reach the model', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    await batch({ token }, { candidates: [{ ...cand(1), fullName: 'N'.repeat(5000), skills: Array.from({ length: 500 }, (_, i) => `skill${i}`) }], jobContext: 'J'.repeat(9000) });
    const prompt = be.openaiCalls[0].body.messages[1].content + be.openaiCalls[0].body.messages[0].content;
    assert.ok(!prompt.includes('N'.repeat(121)));
    assert.ok(!prompt.includes('skill100'));
    assert.ok(!prompt.includes('J'.repeat(501)));
  });

  test('provider failure returns labelled text-search reports, never AI-looking ones', silence(async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    be.openaiMode = 'fail';
    const res = await batch({ token }, { candidates: [cand(1), cand(2)], requirements: ['go'] });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.aiGenerated, false);
    assert.equal(json.fallback, true);
    assert.equal(json.source, 'heuristic');
    assert.equal(json.textMatchCount, 2);
    assert.ok(json.documents.every((d) => d.analysisSource === 'text_match' && d.report.source === 'text_match'));
    assert.match(json.message, /not available|Text search only/i);
    assert.ok(json.documents.every((d) => d.report.requirements.length === 1), 'the fallback still produces a requirement report');
  }));

  test('a mixed result marks only the documents read without the model', silence(async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const orig = globalThis.fetch;
    let modelCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = String(input && input.url ? input.url : input);
      if (url.startsWith('https://api.openai.com/')) {
        modelCalls += 1;
        if (modelCalls > 10) return new Response('{}', { status: 500 });
      }
      return orig(input, init);
    };
    const res = await batch({ token }, { candidates: Array.from({ length: 12 }, (_, i) => cand(i)), requirements: ['go'] });
    const json = await res.json();
    assert.equal(json.source, 'mixed');
    assert.equal(json.textMatchCount, 2);
    assert.equal(json.documents.filter((d) => d.analysisSource === 'text_match').length, 2);
    assert.equal(json.documents.length, 12);
  }));
});

// ───────────────────────────────────────────────────────────────────────────────
describe('5. rate limiting', () => {
  test('exhausting a per-user limit returns 429 with Retry-After, and recovers after the window', async () => {
    const token = be.addUser(B2B_USER, { profile: { b2b_access: true } });
    const other = be.addUser(USER_A, { profile: { b2b_access: true } });
    let now = 1_000_000;
    rateLimit.__setRateLimitClock(() => now);
    const limit = policy.AI_POLICIES.batch_evaluate.userRate.limit;
    for (let i = 0; i < limit; i += 1) {
      const res = await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] }, { token, ip: `10.0.0.${i + 1}` });
      assert.equal(res.status, 200);
    }
    const blocked = await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] }, { token, ip: '10.0.1.1' });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.equal((await blocked.json()).error, 'rate_limited');
    const fine = await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] }, { token: other, ip: '10.0.1.2' });
    assert.equal(fine.status, 200, 'another user is unaffected');
    now += policy.AI_POLICIES.batch_evaluate.userRate.windowMs + 1000;
    const again = await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A' }] }, { token, ip: '10.0.1.3' });
    assert.equal(again.status, 200);
  });

  test('an address flood is stopped before the identity provider is called', async () => {
    const ip = '198.18.0.1';
    const junk = makeToken(USER_A, { tag: 'junk' });
    for (let i = 0; i < policy.IP_RATE.limit; i += 1) {
      await proposal({ token: junk, ip });
    }
    const authBefore = be.authCalls;
    const res = await proposal({ token: junk, ip });
    assert.equal(res.status, 429);
    assert.equal(be.authCalls, authBefore, 'no auth lookup once the address is over its limit');
  });

  test('the limiter fails closed on unusable input and when its table is full', () => {
    assert.equal(rateLimit.checkRateLimit('', { limit: 5, windowMs: 1000 }).allowed, false);
    assert.equal(rateLimit.checkRateLimit('k', { limit: 0, windowMs: 1000 }).allowed, false);
    assert.equal(rateLimit.checkRateLimit('k', { limit: 5, windowMs: Number.NaN }).allowed, false);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('6. fallback output is labelled and never charged', () => {
  const smart = (opts, body) => request(cvApi, '/api/smart-match', { jobDescription: 'React developer needed to build a customer dashboard with charts and auth.', skills: ['react', 'typescript'], ...body }, opts);
  const optimize = (opts, body) => request(cvApi, '/api/optimize-proposal', { optimizationType: 'acceptance-score', proposal: 'Hi, I can build this dashboard.', jobDescription: 'Need a React developer.', ...body }, opts);

  test('smart-match: provider failure is an explicit heuristic result with no canned cover letter', silence(async () => {
    const token = be.addUser(USER_A);
    be.openaiMode = 'fail';
    const json = await (await smart({ token })).json();
    assert.equal(json.fallback, true);
    assert.equal(json.source, 'heuristic');
    assert.equal(json.aiGenerated, false);
    assert.equal(json.fallbackReason, 'ai_error');
    assert.equal(json.coverLetter, '');
    assert.equal(json.linkedInOutreach, '');
    assert.match(json.message, /not generated by AI/i);
  }));

  test('smart-match: a genuine result is marked as AI', async () => {
    const token = be.addUser(USER_A);
    const json = await (await smart({ token })).json();
    assert.equal(json.aiGenerated, true);
    assert.equal(json.fallback, false);
    assert.equal(json.source, 'ai');
    assert.equal(json.coverLetter, 'A real model cover letter.');
  });

  test('smart-match: empty model fields are not replaced with canned text', async () => {
    const token = be.addUser(USER_A);
    be.openaiContent = JSON.stringify({ jobParsing: {}, status: 'analysis_complete' });
    const json = await (await smart({ token })).json();
    assert.equal(json.coverLetter, '');
    assert.equal(json.linkedInOutreach, '');
  });

  test('optimize-proposal: template and estimate fallbacks carry explicit markers', silence(async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'elite' } });
    be.openaiMode = 'fail';
    const est = await (await optimize({ token })).json();
    assert.equal(est.fallback, true);
    assert.equal(est.source, 'heuristic');
    assert.equal(est.aiGenerated, false);
    const tpl = await (await optimize({ token }, { optimizationType: 'full-strategy' })).json();
    assert.equal(tpl.source, 'template');
    assert.equal(tpl.aiGenerated, false);
    assert.equal(tpl.message, TEMPLATE_FALLBACK_NOTICE);
  }));

  test('optimize-proposal: an empty rewrite is a labelled fallback, a real one is AI', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'pro' } });
    be.openaiMode = 'empty';
    const empty = await (await optimize({ token }, { optimizationType: 'company-rewrite' })).json();
    assert.equal(empty.fallback, true);
    assert.equal(empty.aiGenerated, false);
    be.openaiMode = 'ok';
    const real = await (await optimize({ token }, { optimizationType: 'company-rewrite' })).json();
    assert.equal(real.aiGenerated, true);
    assert.equal(real.source, 'ai');
    assert.equal(real.result, 'A rewritten proposal from the model. It keeps the original offer and names the first practical step.');
  });

  test('route wins over body: /api/smart-match and /api/optimize-proposal never fall through to charged CV generation', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'pro' } });
    await smart({ token }, { mode: 'generate', formData: { fullName: 'X', experience: 'y' } });
    await optimize({ token }, { mode: 'generate' });
    assert.equal(be.balance(USER_A), 100);
    assert.equal(be.reserveCalls, 0);
  });

  test('follow-up fallbacks keep their template markers behind the new gate', silence(async () => {
    const token = be.addUser(USER_A);
    be.openaiMode = 'fail';
    const json = await (await request(followupApi, '/api/generate-followup', { type: 'followup', jobDescription: 'React role' }, { token })).json();
    assert.equal(json.source, 'template');
    assert.equal(json.aiGenerated, false);
    assert.equal(json.message, TEMPLATE_FALLBACK_NOTICE);
    be.openaiMode = 'ok';
    const real = await (await request(followupApi, '/api/generate-followup', { type: 'followup', jobDescription: 'React role' }, { token })).json();
    assert.equal(real.aiGenerated, true);
  }));

  test('the UI reads the markers instead of announcing success', () => {
    const smartHook = read('src/hooks/useSmartMatch.ts');
    assert.match(smartHook, /aiGenerated === false/);
    assert.match(smartHook, /toast\.warning/);
    const optHook = read('src/hooks/useProposalOptimization.ts');
    assert.match(optHook, /aiGenerated === false/);
    assert.match(optHook, /toast\.warning/);
    assert.match(read('src/components/dashboard/DocumentCard.tsx'), /analysisSource === 'text_match'/);
    assert.match(read('src/lib/schemas/candidate.ts'), /analysisSource/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('7. every affected endpoint accepts a valid user and is gated', () => {
  test('valid token succeeds on every AI route', async () => {
    const token = be.addUser(USER_A, { profile: { b2b_access: true, free_proposals_left: 1 } });
    const ok = [
      await request(proposalApi, '/api/proposal', PROPOSAL, { token }),
      await request(cvApi, '/api/generate-cv', { mode: 'optimize', existingCvText: 'Ten years building payment systems at scale for banks.' }, { token }),
      await request(cvApi, '/api/smart-match', { jobDescription: 'React developer needed to build a dashboard with charts.', skills: ['react'] }, { token }),
      await request(cvApi, '/api/optimize-proposal', { optimizationType: 'acceptance-score', proposal: 'Hello, I can help.', jobDescription: 'Need a dev.' }, { token }),
      await request(followupApi, '/api/generate-followup', { type: 'followup', jobDescription: 'React role' }, { token }),
      await request(batchApi, '/api/batch/evaluate', { candidates: [{ fullName: 'A', skills: ['go'] }] }, { token }),
    ];
    for (const res of ok) assert.equal(res.status, 200, res.url);
  });

  test('parse-dom: fake token rejected, guest quota intact, valid user accepted', async () => {
    const body = { pageText: 'We are hiring a React developer to build and maintain a dashboard. Requirements: React, TypeScript, REST APIs.', pageTitle: 'React Developer', pageUrl: 'https://www.upwork.com/jobs/~01', skills: ['react'] };
    be.openaiContent = JSON.stringify({ proposal: 'A model written proposal for the dashboard brief. The first step is a short review of the current screens.', painPoint: 'dashboard', title: 'React Developer', hooks: ['a'] });
    const token = be.addUser(USER_A);
    const valid = await request(parseDomApi, '/api/extension/parse-dom', body, { token });
    assert.equal(valid.status, 200);
    assert.equal((await valid.json()).aiGenerated, true);
    be.openaiContent = JSON.stringify({ painPoint: 'dashboard' });
    const canned = await request(parseDomApi, '/api/extension/parse-dom', body, { token });
    const cj = await canned.json();
    assert.equal(canned.status, 502);
    assert.equal(cj.success, false);
    assert.equal(cj.proposalText, undefined);
  });

  test('every AI route file is wired through the gate and none reads the raw body itself', () => {
    for (const file of ['server/proposal.ts', 'server/generate-cv.ts', 'server/generate-followup.ts', 'server/batch/evaluate.ts', 'server/extension/parse-dom.ts']) {
      const src = read(file);
      assert.match(src, /runWithGate\(/, file);
      assert.doesNotMatch(src, /readJsonBody/, `${file} must not parse its own unbounded body`);
      assert.doesNotMatch(src, /hasBearer/, file);
    }
    assert.match(read('server/_lib/aiGate.ts'), /authenticateRequest/);
    assert.match(read('server/_lib/authUser.ts'), /auth\/v1\/user/);
  });

  test('the client no longer has a production-reachable dev_mode credit bypass', () => {
    const src = read('src/services/creditService.ts');
    assert.doesNotMatch(src, /dev_mode/);
    assert.doesNotMatch(src, /URLSearchParams\(window\.location\.search\)/);
    assert.match(src, /import\.meta\.env\.DEV && localStorage\.getItem\('dev_byok_simulate'\)/);
  });

  test('the client sends a request id and the batch client sends its session token', () => {
    assert.match(read('src/lib/liveGenerate.ts'), /'Idempotency-Key': (?:options\.requestId \|\| )?newRequestId\(\)/);
    assert.match(read('src/lib/ai/evaluator.ts'), /Authorization: `Bearer \$\{accessToken\}`/);
    assert.match(read('server/_lib/cors.ts'), /Idempotency-Key/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('8. migration draft is a reviewed draft, not applied', () => {
  const draftDir = join(ROOT, 'supabase', 'migration-drafts');
  const sql = read('supabase/migration-drafts/20261220090000_ai_action_credit_ledger.sql');

  test('it is kept out of supabase/migrations so no migration run can pick it up', () => {
    assert.ok(existsSync(join(draftDir, '20261220090000_ai_action_credit_ledger.sql')));
    const applied = readdirSync(join(ROOT, 'supabase', 'migrations'));
    assert.ok(!applied.some((f) => /ai_action/.test(f)));
    assert.match(sql, /DRAFT\. NOT APPLIED/);
  });

  test('it is race-safe, replay-safe and service-role only', () => {
    assert.match(sql, /billing_lock_profile\(user_id_input\)/);
    assert.match(sql, /UNIQUE \(user_id, request_id\)/);
    assert.match(sql, /billing_request_is_end_user\(\)/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.ai_action_reserve\(uuid, text, text, integer\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.ai_action_reserve\(uuid, text, text, integer\) TO service_role/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.ai_action_settle\(uuid, text, text\) TO service_role/);
    assert.doesNotMatch(sql, /GRANT [^;]*TO[^;]*\b(anon|authenticated|PUBLIC)\b/i);
    assert.match(sql, /status IN \('reserved', 'committed', 'refunded'\)/);
  });

  test('it never touches existing balances destructively and adds no new balance column', () => {
    assert.doesNotMatch(sql, /DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i);
    assert.doesNotMatch(sql, /ALTER TABLE public\.profiles/i);
  });

  test('a SQL test draft exists and is marked not executed', () => {
    const test = read('supabase/migration-drafts/tests/20261220090000_ai_action_credit_ledger.test.sql');
    assert.match(test, /NOT EXECUTED/);
    assert.match(test, /ROLLBACK;/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// Phase 1.2: the operation (and therefore the price) is decided by the route
// alone. Every test here drives the real handler against the mocked backend.
const routeApi = await import('../server/_lib/operationRoute.ts');
describe('Phase 1.2. operation integrity: a request body cannot relabel a paid operation', () => {
  const CV_BODY = { mode: 'generate', formData: { fullName: 'Sam Lee', experience: 'Backend engineer for 8 years.', skills: 'Go, SQL' } };
  const OPT_BODY = { mode: 'optimize', existingCvText: 'Ten years building payment systems at scale for banks and fintechs.' };
  const cv = (opts, body) => request(cvApi, '/api/generate-cv', body, opts);

  const RELABEL_ATTEMPTS = [
    ['intent: "optimize-proposal"', { intent: 'optimize-proposal', proposal: 'Rewrite me.' }, 'operation_conflict'],
    ['intent: "smart-match"', { intent: 'smart-match', jobDescription: 'React developer needed.' }, 'operation_conflict'],
    ['action: "optimize-proposal"', { action: 'optimize-proposal' }, 'operation_conflict'],
    ['operation: "smart-match"', { operation: 'smart-match' }, 'operation_conflict'],
    ['type: "company-rewrite"', { type: 'company-rewrite', proposal: 'Rewrite me.' }, 'operation_conflict'],
    ['optimizationType: "tone-optimization"', { optimizationType: 'tone-optimization', proposal: 'Rewrite me.' }, 'operation_conflict'],
    ['optimizationType: "acceptance-score"', { optimizationType: 'acceptance-score' }, 'operation_conflict'],
    ['type: "smart-match"', { type: 'smart-match' }, 'operation_conflict'],
    ['upper-case and padded spelling', { intent: '  Optimize_Proposal ' }, 'operation_conflict'],
  ];

  for (const mode of [CV_BODY, OPT_BODY]) {
    for (const [name, extra, code] of RELABEL_ATTEMPTS) {
      test(`/api/generate-cv (mode ${mode.mode}) with ${name} is rejected with 400, never served as a free operation`, async () => {
        const token = be.addUser(USER_A);
        const res = await cv({ token }, { ...mode, ...extra });
        assert.equal(res.status, 400);
        const json = await res.json();
        assert.equal(json.error, code);
        assert.equal('result' in json, false, 'no free optimisation result may be returned');
        assert.equal(be.reserveCalls, 0, 'rejected before any reservation');
        assert.equal(be.settleCalls, 0);
        assert.equal(be.openaiCalls.length, 0, 'rejected before any model call');
        assert.equal(be.balance(USER_A), 100, 'nothing charged');
      });
    }
  }

  test('conflicting operation fields are rejected, whichever field carries the conflict', async () => {
    const token = be.addUser(USER_A);
    const conflicts = [
      { intent: 'cv', action: 'smart-match' },
      { intent: 'generate-cv', operation: 'optimize-proposal' },
      { action: 'cv', operation: 'smart-match' },
      { intent: 'smart-match', action: 'optimize-proposal' },
      { intent: 'cv', type: 'company-rewrite' },
    ];
    for (const extra of conflicts) {
      const res = await cv({ token }, { ...OPT_BODY, ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
      assert.equal((await res.json()).error, 'operation_conflict', JSON.stringify(extra));
    }
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('unknown operation identifiers are rejected, including non-string values', async () => {
    const token = be.addUser(USER_A);
    const unknown = [
      { intent: 'free-cv' },
      { action: 'optimize-cv' },
      { operation: 'batch_evaluate' },
      { intent: 'proposal' },
      { intent: { name: 'cv' } },
      { intent: ['smart-match'] },
      { operation: 1 },
      { intent: 'cv', action: 'definitely-not-real' },
    ];
    for (const extra of unknown) {
      const res = await cv({ token }, { ...OPT_BODY, ...extra });
      assert.equal(res.status, 400, JSON.stringify(extra));
      assert.equal((await res.json()).error, 'unknown_operation', JSON.stringify(extra));
    }
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(be.balance(USER_A), 100);
  });

  test('a rejection happens before authentication, so no identity or credit service is touched', async () => {
    const res = await cv({}, { ...OPT_BODY, intent: 'optimize-proposal' });
    assert.equal(res.status, 400);
    assert.equal(be.authCalls, 0);
    assert.equal(be.profileReads, 0);
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('normal CV generation still works and is charged 20 credits through the ledger', async () => {
    const token = be.addUser(USER_A);
    const res = await cv({ token, headers: { 'Idempotency-Key': reqId(1) } }, CV_BODY);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(json.cv && json.cv.length > 10);
    assert.equal(json.creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.reserveCalls, 1);
    const row = be.ledger.get(`${USER_A}:${reqId(1)}`);
    assert.deepEqual([row.kind, row.source, row.amount, row.status], ['cv', 'monthly', 20, 'committed']);
  });

  test('mode "optimize" still uses the paid cv policy: 20 credits through the same ledger', async () => {
    const token = be.addUser(USER_A);
    const res = await cv({ token, headers: { 'Idempotency-Key': reqId(2) } }, OPT_BODY);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
    const row = be.ledger.get(`${USER_A}:${reqId(2)}`);
    assert.deepEqual([row.kind, row.source, row.amount, row.status], ['cv', 'monthly', 20, 'committed']);
    // The optimisation prompt is still the one used (prompt behaviour is unchanged).
    assert.match(String(be.openaiCalls[0].body.messages[0].content), /Rewrite this CV/);
  });

  test('generation and optimisation each reserve exactly 20 credits when the ledger is available', async () => {
    const token = be.addUser(USER_A);
    await cv({ token }, CV_BODY);
    await cv({ token }, OPT_BODY);
    assert.equal(be.reserveCalls, 2);
    assert.equal(be.balance(USER_A), 60);
    const rows = [...be.ledger.values()];
    assert.deepEqual(rows.map((r) => [r.kind, r.amount, r.status]), [['cv', 20, 'committed'], ['cv', 20, 'committed']]);
  });

  test('the legitimate spellings of the route\'s own operation are accepted and still charged', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 200 } });
    for (const extra of [{ intent: 'cv' }, { intent: 'generate-cv' }, { action: 'generate_cv' }, { operation: 'cv', intent: 'generate-cv' }, { type: 'cv' }, { intent: '' }, { intent: null }]) {
      const before = be.balance(USER_A);
      const res = await cv({ token }, { ...OPT_BODY, ...extra });
      assert.equal(res.status, 200, JSON.stringify(extra));
      assert.equal(be.balance(USER_A), before - 20, JSON.stringify(extra));
    }
  });

  test('the free allowance policy is unchanged: one free CV first, then credits', async () => {
    const token = be.addUser(USER_A, { profile: { free_cvs_left: 1 } });
    const first = await (await cv({ token }, OPT_BODY)).json();
    assert.equal(first.usedFreeAllowance, true);
    assert.equal(first.creditsCharged, 0);
    assert.equal(be.balance(USER_A), 100);
    const second = await (await cv({ token }, OPT_BODY)).json();
    assert.equal(second.creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
  });

  test('client-claimed plan, balance, price, cost and user id change nothing', async () => {
    const token = be.addUser(USER_A);
    be.addUser(USER_B);
    const res = await cv({ token }, {
      ...OPT_BODY,
      credits: 0, creditCost: 0, price: 0, cost: 0, free: true, isFree: true,
      plan_type: 'enterprise', subscription_plan: 'elite', b2b_access: true, byok_unlocked: true,
      remaining_credits: 99999, userId: USER_B, user_id: USER_B,
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).creditsCharged, 20);
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.balance(USER_B), 100, 'a client-supplied user id never redirects the charge');
  });

  test('a missing ledger migration still fails closed with 503, for generation and optimisation', silence(async () => {
    const token = be.addUser(USER_A);
    be.rpcMissing = true;
    for (const body of [CV_BODY, OPT_BODY]) {
      const res = await cv({ token }, body);
      assert.equal(res.status, 503);
      assert.equal((await res.json()).error, 'billing_unavailable');
    }
    assert.equal(be.openaiCalls.length, 0, 'no model call without a reservation');
    assert.equal(be.balance(USER_A), 100);
    // A relabelling attempt does not become a way around the missing ledger either.
    const attempt = await cv({ token }, { ...OPT_BODY, intent: 'optimize-proposal' });
    assert.equal(attempt.status, 400);
    assert.equal(be.openaiCalls.length, 0);
  }));

  test('standalone smart-match and proposal optimisation keep working on their own routes, unchanged and uncharged', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'pro' } });
    const smart = await request(cvApi, '/api/smart-match', { jobDescription: 'React developer needed to build a dashboard with charts.', skills: ['react'], intent: 'smart-match' }, { token });
    assert.equal(smart.status, 200);
    const opt = await request(cvApi, '/api/optimize-proposal', { intent: 'optimize-proposal', optimizationType: 'company-rewrite', proposal: 'Hello, I can help.', jobDescription: 'Need a dev.' }, { token });
    assert.equal(opt.status, 200);
    assert.equal((await opt.json()).result, 'A rewritten proposal from the model. It keeps the original offer and names the first practical step.');
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.balance(USER_A), 100);
  });

  test('each shared route rejects an identifier that names another operation', async () => {
    const token = be.addUser(USER_A);
    const cases = [
      ['/api/smart-match', { intent: 'optimize-proposal' }],
      ['/api/smart-match', { intent: 'cv' }],
      ['/api/smart-match', { optimizationType: 'company-rewrite' }],
      ['/api/optimize-proposal', { intent: 'smart-match' }],
      ['/api/optimize-proposal', { intent: 'generate-cv' }],
      ['/api/optimize-proposal', { action: 'cv' }],
    ];
    for (const [path, extra] of cases) {
      const res = await request(cvApi, path, { jobDescription: 'React role', proposal: 'Hello', ...extra }, { token });
      assert.equal(res.status, 400, `${path} ${JSON.stringify(extra)}`);
    }
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(be.reserveCalls, 0);
  });

  describe('resolveRouteOperation (route contract)', () => {
    const op = routeApi.resolveRouteOperation;
    test('the route alone decides the operation', () => {
      assert.equal(op('/api/generate-cv', {}), 'cv');
      assert.equal(op('/api/generate-cv/', { mode: 'optimize' }), 'cv');
      assert.equal(op('/API/Generate-CV', {}), 'cv');
      assert.equal(op('/api/smart-match', {}), 'smart_match');
      assert.equal(op('/api/optimize-proposal', { optimizationType: 'full-strategy' }), 'optimize_proposal');
    });

    test('/api/generate-cv can never resolve to a free operation, whatever the body says', () => {
      const bodies = [
        { intent: 'optimize-proposal' }, { intent: 'smart-match' }, { action: 'smart-match' }, { operation: 'optimize_proposal' },
        { type: 'company-rewrite' }, { optimizationType: 'tone-optimization' }, { type: 'smart-match' },
        { intent: 'optimize-proposal', type: 'company-rewrite', optimizationType: 'tone-optimization' },
      ];
      for (const body of bodies) {
        assert.throws(() => op('/api/generate-cv', body), (e) => e instanceof routeApi.OperationRejectedError && e.status === 400, JSON.stringify(body));
      }
      for (const body of [{}, { mode: 'optimize' }, { mode: 'generate' }, { intent: 'cv' }, { intent: 'generate-cv' }, { type: 'cv' }, { type: 'resume' }]) {
        assert.equal(op('/api/generate-cv', body), 'cv', JSON.stringify(body));
      }
    });

    test('an unknown route is refused rather than defaulted to any operation', () => {
      for (const path of ['/api/other', '/api', '/', '', '/api/generate-cv-free', '/api/optimize-cv']) {
        assert.throws(() => op(path, {}), (e) => e instanceof routeApi.OperationRejectedError && e.code === 'unknown_operation', path);
      }
    });

    test('the paid and free policies themselves are unchanged', () => {
      assert.equal(policy.AI_POLICIES.cv.credits, 20);
      assert.equal(policy.AI_POLICIES.cv.freeAllowanceKind, 'cv');
      assert.equal(policy.AI_POLICIES.proposal.credits, 20);
      assert.equal(policy.AI_POLICIES.optimize_proposal.credits, 0);
      assert.equal(policy.AI_POLICIES.smart_match.credits, 0);
    });
  });

  test('every route has one server-side operation and generate-cv no longer reads operation fields from the body', () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    const handler = strip(read('server/generate-cv.ts'));
    assert.doesNotMatch(handler, /body\.(intent|action|optimizationType|type)\b/);
    assert.doesNotMatch(handler, /isOptimizeType/);
    assert.match(handler, /resolveRouteOperation\(/);
    for (const [file, operation] of [['server/proposal.ts', 'proposal'], ['server/generate-followup.ts', 'followup'], ['server/batch/evaluate.ts', 'batch_evaluate'], ['server/extension/parse-dom.ts', 'parse_dom']]) {
      assert.match(strip(read(file)), new RegExp(`operation: '${operation}'`), file);
    }
    assert.match(strip(read('server/_lib/aiGate.ts')), /OperationRejectedError/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
// Pre-push blocker closure (B3): a hung model call must never strand a reservation.
const gateApi = await import('../server/_lib/aiGate.ts');
describe('B3. a handler that outlives its deadline is refunded, never stranded', () => {
  const gated = (token, key, handler, deadlineMs) => gateApi.runWithGate(
    new Request('https://app.fixture.test/api/proposal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': key, 'x-forwarded-for': '198.51.100.77' },
      body: JSON.stringify(PROPOSAL),
    }),
    { operation: 'proposal' },
    handler,
    deadlineMs,
  );

  test('a hanging handler gets 504, the 20 credits are refunded and the ledger row is closed', silence(async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100 } });
    const res = await gated(token, reqId(701), () => new Promise(() => {}), 40);
    assert.equal(res.status, 504);
    const json = await res.json();
    assert.equal(json.error, 'ai_timeout');
    assert.equal(be.balance(USER_A), 100, 'the reservation was refunded');
    assert.equal(be.reserveCalls, 1);
    assert.equal(be.settleCalls, 1, 'settle ran while the function was still alive');
    const row = be.ledger.get(`${USER_A}:${reqId(701)}`);
    assert.equal(row.status, 'refunded');
  }));

  test('a handler that finishes inside the deadline is still committed and charged', silence(async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100 } });
    const res = await gated(token, reqId(702), async () => new Response(JSON.stringify({ success: true, proposal: 'A real proposal.' }), { status: 200, headers: { 'Content-Type': 'application/json' } }), 2000);
    assert.equal(res.status, 200);
    assert.equal(be.balance(USER_A), 80);
    assert.equal(be.ledger.get(`${USER_A}:${reqId(702)}`).status, 'committed');
  }));

  test('a handler that throws is still refunded', silence(async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100 } });
    const res = await gated(token, reqId(703), async () => { throw new Error('boom'); }, 2000);
    assert.equal(res.status, 500);
    assert.equal(be.balance(USER_A), 100);
    assert.equal(be.ledger.get(`${USER_A}:${reqId(703)}`).status, 'refunded');
  }));

  test('the deadline sits below the 60 s function limit and every model call has its own shorter timeout', () => {
    assert.ok(gateApi.HANDLER_DEADLINE_MS < 60_000 && gateApi.HANDLER_DEADLINE_MS >= 30_000);
    for (const file of ['server/_lib/complete.ts', 'server/extension/parse-dom.ts', 'server/batch/evaluate.ts']) {
      assert.match(read(file), /signal: AbortSignal\.timeout\(/, `${file} must bound its OpenAI call`);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('Smart Match: Pro+ authorization and bounded free trial', () => {
  const smart = (opts) => request(cvApi, '/api/smart-match', { jobDescription: 'React developer needed to build a customer dashboard with charts and auth.', skills: ['react'] }, opts);

  test('policy: smart_match declares a small guest cap and a non-Pro+ daily trial', () => {
    const p = policy.AI_POLICIES.smart_match;
    assert.ok(p.guestFreeDaily.limit <= 5);
    assert.ok(p.nonProPlusDaily.limit <= 5);
    assert.equal(p.credits, 0);
  });

  test('a free/standard account gets the bounded trial, then 403 pro_plus_required', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'standard' } });
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit; i += 1) assert.equal((await smart({ token })).status, 200);
    const res = await smart({ token });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'pro_plus_required');
  });

  test('a Pro account is not subject to the trial ceiling', async () => {
    const token = be.addUser(USER_B, { profile: { plan_type: 'pro' } });
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit + 2; i += 1) assert.equal((await smart({ token })).status, 200);
  });

  test('a lapsed Pro subscription falls back to the trial ceiling', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'pro', subscription_status: 'canceled' } });
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit; i += 1) assert.equal((await smart({ token })).status, 200);
    assert.equal((await smart({ token })).status, 403);
  });

  test('a profile that cannot be read is treated as not entitled, never as Pro+', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'pro' } });
    be.profiles.delete(USER_A);
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit; i += 1) assert.equal((await smart({ token })).status, 200);
    assert.equal((await smart({ token })).status, 403);
  });

  test('a client-supplied plan cannot grant Pro+', async () => {
    const token = be.addUser(USER_A, { profile: { plan_type: 'standard' } });
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit; i += 1) {
      assert.equal((await request(cvApi, '/api/smart-match', { jobDescription: 'React developer needed to build a customer dashboard with charts.', plan: 'elite', plan_type: 'elite', isPro: true }, { token })).status, 200);
    }
    assert.equal((await smart({ token })).status, 403);
  });

  test('verified owner is exempt', async () => {
    const token = be.addUser(OWNER, { email: 'owner@sovereign-fixture.test', profile: { plan_type: 'free' } });
    const limit = policy.AI_POLICIES.smart_match.nonProPlusDaily.limit;
    for (let i = 0; i < limit + 2; i += 1) assert.equal((await smart({ token })).status, 200);
  });

  test('guests are capped per address per day', async () => {
    const ip = '203.0.113.77';
    const limit = policy.AI_POLICIES.smart_match.guestFreeDaily.limit;
    for (let i = 0; i < limit; i += 1) assert.equal((await smart({ ip })).status, 200);
    assert.equal((await smart({ ip })).status, 429);
  });
});

describe('ATS analysis stays uncharged and the rewrite stays a paid CV action', () => {
  const resume = 'Alex Rivera is a support specialist who answered customer tickets and documented each fix for the next shift.';
  const job = 'Northwind needs a support specialist to answer customer tickets and document fixes for the next shift.';

  test('a signed-in narrative does not spend credits or the free CV', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100, free_cvs_left: 1 } });
    be.openaiContent = 'The resume already shows ticket handling. The job also asks for queue reporting, which the resume does not mention.';
    const res = await request(cvApi, '/api/ats-narrative', { existingCvText: resume, jobDescription: job }, { token });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(String(json.narrative || '').length >= 40);
    assert.equal(be.balance(USER_A), 100);
    assert.equal(be.profiles.get(USER_A).free_cvs_left, 1);
  });

  test('a guest cannot run the narrative, and posting it to generate-cv is refused before a charge', async () => {
    const guest = await request(cvApi, '/api/ats-narrative', { existingCvText: resume, jobDescription: job }, { ip: '203.0.113.88' });
    assert.equal(guest.status, 401);
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100, free_cvs_left: 1 } });
    const chargedRoute = await request(cvApi, '/api/generate-cv', { mode: 'ats-narrative', existingCvText: resume, jobDescription: job }, { token });
    assert.equal(chargedRoute.status, 400);
    assert.equal(be.balance(USER_A), 100);
    assert.equal(be.profiles.get(USER_A).free_cvs_left, 1);
  });

  test('a signed-in rewrite uses the free CV first, and a guest rewrite is refused', async () => {
    const token = be.addUser(USER_A, { profile: { remaining_credits: 100, free_cvs_left: 1, plan_type: 'standard' } });
    be.openaiContent = JSON.stringify({
      originalBullets: ['Answered customer tickets'],
      rewrittenBullets: ['Answered customer tickets and documented each fix'],
      keywordsInjected: ['tickets'],
      coverLetterOpener: 'I already handle customer tickets and document the fix.',
    });
    const res = await request(cvApi, '/api/generate-cv', {
      mode: 'ats-fix',
      existingCvText: resume,
      jobDescription: job,
      gaps: ['tickets'],
    }, { token });
    assert.equal(res.status, 200);
    assert.equal(be.profiles.get(USER_A).free_cvs_left, 0);
    assert.equal(be.balance(USER_A), 100);
    const guest = await request(cvApi, '/api/generate-cv', {
      mode: 'ats-fix',
      existingCvText: resume,
      jobDescription: job,
    }, { ip: '203.0.113.89' });
    assert.equal(guest.status, 401);
  });
});