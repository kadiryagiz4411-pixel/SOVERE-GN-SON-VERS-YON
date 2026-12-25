/**
 * C1: the Elite "Multi-job proposal workspace" is guarded on the SERVER (POST /api/multi-job-proposal).
 *
 * Every test runs against a mocked network (same mock backend shape as tests/ai-security.test.mjs): no real Supabase, no
 * database, no AI provider. The plan check lives in server/_lib/aiGate.ts (`requiredPlan: 'elite'`) and in
 * server/_lib/aiCredits.ts (`isEliteEntitled`); it must run after identity and the owner test and BEFORE the credit
 * reservation, BYOK handling and the model call. The ordinary /api/proposal stays open to every plan.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const SUPA = 'https://sandbox-fixture.supabase.test';
const ANON = 'anon-fixture-key';
const SERVICE = 'service-fixture-key';

for (const key of Object.keys(process.env)) {
  if (/OPENAI|OPEN_AI/i.test(key)) delete process.env[key];
}
process.env.SUPABASE_URL = SUPA;
process.env.SUPABASE_ANON_KEY = ANON;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
process.env.GUEST_QUOTA_SECRET = 'guest-fixture-secret-0123456789-abcdefghij';
process.env.OWNER_EMAILS = 'owner@sovereign-fixture.test';
process.env.OPENAI_API_KEY = 'sk-platform-fixture-0123456789';

const multiJobApi = (await import('../server/multi-job-proposal.ts')).default;
const proposalApi = (await import('../server/proposal.ts')).default;
const credits = await import('../server/_lib/aiCredits.ts');
const rateLimit = await import('../server/_lib/rateLimit.ts');
const realFetch = globalThis.fetch;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const makeToken = (sub, tag = 'sig') => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.${tag.padEnd(24, 'x')}`;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function newBackend() {
  const be = {
    tokens: new Map(), profiles: new Map(), ledger: new Map(),
    reserveCalls: 0, settleCalls: 0, openaiCalls: [], openaiMode: 'ok', profilesDown: false,
    profileReads: 0, nextId: 10,
  };
  be.addUser = ({ email, confirmed = true, profile } = {}) => {
    be.nextId += 1;
    const id = uuid(be.nextId);
    const token = makeToken(id, `t${be.nextId}`);
    be.tokens.set(token, { id, email: email || `${id}@fixture.test`, confirmed });
    if (profile !== null) {
      be.profiles.set(id, {
        id, user_id: id, remaining_credits: 100, single_pass_credits: 0, free_proposals_left: 0, free_cvs_left: 0,
        plan_type: 'standard', b2b_access: false, byok_unlocked: false, subscription_status: 'active', ...profile,
      });
    }
    return { id, token };
  };
  be.balance = (id) => be.profiles.get(id).remaining_credits;
  return be;
}

function install(be) {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input && input.url ? input.url : input);
    const headers = new Headers(init.headers || {});
    if (url.startsWith(`${SUPA}/auth/v1/user`)) {
      const token = (headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const u = be.tokens.get(token);
      if (!u) return jsonRes({ code: 401, msg: 'invalid JWT' }, 401);
      return jsonRes({ id: u.id, email: u.email, email_confirmed_at: u.confirmed ? '2026-01-01T00:00:00Z' : null, app_metadata: {} });
    }
    if (url.startsWith(`${SUPA}/rest/v1/profiles`)) {
      be.profileReads += 1;
      if (be.profilesDown) return jsonRes({ message: 'down' }, 503);
      const m = decodeURIComponent(url).match(/user_id\.eq\.([0-9a-f-]{36})/);
      const p = m && be.profiles.get(m[1]);
      return jsonRes(p ? [p] : []);
    }
    if (url.startsWith(`${SUPA}/rest/v1/rpc/`)) {
      const name = url.split('/rpc/')[1];
      const a = JSON.parse(String(init.body || '{}'));
      const p = be.profiles.get(a.user_id_input);
      const key = `${a.user_id_input}:${a.request_id_input}`;
      if (name === 'ai_action_reserve') {
        be.reserveCalls += 1;
        if (!p) return jsonRes({ status: 'no_profile' });
        if (be.ledger.has(key)) return jsonRes({ status: 'replay' });
        if (p.remaining_credits < a.amount_input) return jsonRes({ status: 'insufficient', remaining: p.remaining_credits });
        p.remaining_credits -= a.amount_input;
        be.ledger.set(key, { amount: a.amount_input, status: 'reserved' });
        return jsonRes({ status: 'reserved', source: 'monthly', charged: a.amount_input, remaining: p.remaining_credits });
      }
      if (name === 'ai_action_settle') {
        be.settleCalls += 1;
        const row = be.ledger.get(key);
        if (!row || !p) return jsonRes({ status: 'not_found' });
        if (a.outcome_input === 'commit') { row.status = 'committed'; return jsonRes({ status: 'committed' }); }
        p.remaining_credits += row.amount; row.status = 'refunded';
        return jsonRes({ status: 'refunded' });
      }
      return jsonRes({}, 404);
    }
    if (url.startsWith('https://api.openai.com/')) {
      be.openaiCalls.push({ auth: headers.get('authorization') });
      if (be.openaiMode === 'fail') return new Response('{"error":"boom"}', { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ proposal: 'Hi, I read the brief and can start with the integration this week. The first step is a short review of the current handoff.', painPoint: 'slow', title: 'Integration' }) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`unexpected network call: ${url}`);
  };
}

let ipCounter = 0;
function post(api, path, body, { token, headers = {} } = {}) {
  return api.POST(new Request(`https://app.fixture.test${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `198.51.100.${(ipCounter += 1) % 250}`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body ?? {}),
  }));
}
const BRIEF = { jobDescription: 'We need a React developer to build an analytics dashboard with charts.' };
const multi = (opts, body = BRIEF) => post(multiJobApi, '/api/multi-job-proposal', body, opts);
const ordinary = (opts, body = BRIEF) => post(proposalApi, '/api/proposal', body, opts);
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
  const e = console.error; console.error = () => {};
  try { await fn(); } finally { console.error = e; }
};

const NOW = Date.now();
const future = new Date(NOW + 5 * 86400000).toISOString();
const days = (n) => new Date(NOW - n * 86400000).toISOString();

describe('C1 isEliteEntitled: plan rules read from the database row', () => {
  const E = (row, email = 'x@fixture.test', confirmed = true) => credits.isEliteEntitled(row, email, confirmed);
  const base = { subscription_status: 'active', plan_type: 'standard' };

  test('Elite, active Enterprise / Agency, org-granted b2b_access and active B2B status are entitled', () => {
    assert.equal(E({ ...base, plan_type: 'elite' }), true);
    assert.equal(E({ ...base, plan_type: 'Elite' }), true);
    assert.equal(E({ ...base, plan_type: 'B2B_ENTERPRISE' }), true);
    assert.equal(E({ ...base, plan_type: 'enterprise' }), true);
    assert.equal(E({ ...base, plan_type: 'agency' }), true);
    assert.equal(E({ ...base, plan_type: 'free', b2b_subscription_status: 'active' }), true);
    assert.equal(E({ ...base, plan_type: 'free', b2b_access: true }), true);
  });

  test('Free, Single Pass, Standard and Pro are not entitled', () => {
    for (const plan_type of ['free', 'single_pass', 'standard', 'pro']) {
      assert.equal(E({ ...base, plan_type }), false, plan_type);
    }
    assert.equal(E({}), false);
  });

  test('a B2B trial is not Elite by default', () => {
    assert.equal(E({ ...base, plan_type: 'free', is_trial_active: true, trial_ends_at: future }), false);
    assert.equal(E({ ...base, plan_type: 'free', b2b_subscription_status: 'trialing' }), false);
    assert.equal(E({ subscription_status: 'trialing', plan_type: 'free', is_trial_active: true, trial_ends_at: future }), false);
  });

  test('canceled, unpaid, expired and past_due beyond the 7-day grace are refused; past_due inside the grace is not', () => {
    for (const subscription_status of ['canceled', 'unpaid', 'expired']) {
      assert.equal(E({ plan_type: 'elite', subscription_status }), false, subscription_status);
    }
    assert.equal(E({ plan_type: 'elite', subscription_status: 'past_due', past_due_since: days(8) }), false);
    assert.equal(E({ plan_type: 'elite', subscription_status: 'past_due', past_due_since: days(2) }), true);
    assert.equal(E({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'canceled', b2b_access: true }), false);
  });

  test('a paused Elite account stays Elite (the gate then answers account_paused); a paused Enterprise is refused', () => {
    assert.equal(E({ plan_type: 'elite', subscription_status: 'paused' }), true);
    assert.equal(E({ plan_type: 'B2B_ENTERPRISE', subscription_status: 'paused' }), false);
    assert.equal(E({ plan_type: 'free', subscription_status: 'paused', b2b_subscription_status: 'active' }), false);
  });

  test('owner (verified email), admin profile and legacy lifetime tier 3 are entitled; tier 2 and AppSumo labels are not', () => {
    assert.equal(E({ plan_type: 'free' }, 'owner@sovereign-fixture.test', true), true);
    assert.equal(E({ plan_type: 'free' }, 'owner@sovereign-fixture.test', false), false, 'an unconfirmed owner address is nobody');
    assert.equal(E({ plan_type: 'free', role: 'admin' }), true);
    assert.equal(E({ plan_type: 'free', is_admin: true }), true);
    assert.equal(E({ plan_type: 'free', legacy_lifetime_tier: 3, subscription_status: 'canceled' }), true);
    assert.equal(E({ plan_type: 'free', legacy_lifetime_tier: 2 }), false);
    assert.equal(E({ plan_type: 'appsumo_tier3', subscription_status: 'active' }), false);
    assert.equal(E({ plan_type: 'appsumo_b2b', subscription_status: 'active' }), false);
  });
});

describe('C1 /api/multi-job-proposal: the server decides, before any credit or model call', () => {
  test('a guest is refused with 401 auth_required and nothing is reserved or called', async () => {
    const res = await multi({});
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, 'auth_required');
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(res.headers.get('set-cookie'), null, 'no guest allowance is touched');
  });

  test('Free, Single Pass, Standard and Pro are refused with 403 elite_required and keep every credit', async () => {
    for (const plan_type of ['free', 'single_pass', 'standard', 'pro']) {
      const { id, token } = be.addUser({ profile: { plan_type } });
      const res = await multi({ token, headers: { 'Idempotency-Key': reqId(1) } });
      assert.equal(res.status, 403, plan_type);
      assert.equal((await res.json()).error, 'elite_required', plan_type);
      assert.equal(be.balance(id), 100, `${plan_type} was not charged`);
    }
    assert.equal(be.reserveCalls, 0, 'no reservation was attempted');
    assert.equal(be.settleCalls, 0);
    assert.equal(be.openaiCalls.length, 0, 'no model call');
  });

  test('a Pro user with a bring-your-own key is still refused (BYOK is not an entitlement here)', async () => {
    const { token } = be.addUser({ profile: { plan_type: 'pro', byok_unlocked: true } });
    const res = await multi({ token }, { ...BRIEF, customApiKey: 'sk-custom-fixture-0123456789' });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'elite_required');
    assert.equal(be.openaiCalls.length, 0);
    assert.equal(be.reserveCalls, 0);
  });

  test('Elite is served, charged one proposal (20 credits) and the model is called once', async () => {
    const { id, token } = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 5000 } });
    const res = await multi({ token, headers: { 'Idempotency-Key': reqId(2) } });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.match(json.proposal, /integration this week/);
    assert.equal(json.creditsCharged, 20);
    assert.equal(be.balance(id), 4980);
    assert.equal(be.openaiCalls.length, 1);
  });

  test('an active Enterprise / Agency account, an org member with b2b_access and an admin are served', async () => {
    for (const profile of [
      { plan_type: 'B2B_ENTERPRISE', remaining_credits: 500 },
      { plan_type: 'agency', remaining_credits: 500 },
      { plan_type: 'free', b2b_access: true, remaining_credits: 500 },
      { plan_type: 'free', b2b_subscription_status: 'active', remaining_credits: 500 },
      { plan_type: 'free', role: 'admin', remaining_credits: 500 },
      { plan_type: 'free', legacy_lifetime_tier: 3, remaining_credits: 500 },
    ]) {
      const { token } = be.addUser({ profile });
      const res = await multi({ token });
      assert.equal(res.status, 200, JSON.stringify(profile));
    }
    assert.equal(be.openaiCalls.length, 6);
  });

  test('a B2B trial is refused with elite_required and is not charged', async () => {
    const { id, token } = be.addUser({ profile: { plan_type: 'free', is_trial_active: true, trial_ends_at: future, b2b_subscription_status: 'trialing' } });
    const res = await multi({ token });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'elite_required');
    assert.equal(be.balance(id), 100);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('canceled, unpaid and past_due beyond the grace are refused; past_due inside the grace is served', async () => {
    for (const row of [
      { subscription_status: 'canceled' },
      { subscription_status: 'unpaid' },
      { subscription_status: 'past_due', past_due_since: days(9) },
    ]) {
      const { token } = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 5000, ...row } });
      const res = await multi({ token });
      assert.equal(res.status, 403, JSON.stringify(row));
      assert.equal((await res.json()).error, 'elite_required');
    }
    assert.equal(be.openaiCalls.length, 0);
    const { token } = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 5000, subscription_status: 'past_due', past_due_since: days(1) } });
    assert.equal((await multi({ token })).status, 200);
  });

  test('a paused Elite account is answered account_paused, never elite_required, and is not charged', async () => {
    const { id, token } = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 5000, subscription_status: 'paused' } });
    const res = await multi({ token });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'account_paused');
    assert.equal(be.balance(id), 5000);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('an unreadable profile is 503 entitlement_unavailable (never an allow); a missing profile is 403 profile_not_found', async () => {
    const down = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 5000 } });
    be.profilesDown = true;
    const res = await multi({ token: down.token });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'entitlement_unavailable');
    be.profilesDown = false;
    const none = be.addUser({ profile: null });
    const res2 = await multi({ token: none.token });
    assert.equal(res2.status, 403);
    assert.equal((await res2.json()).error, 'profile_not_found');
    assert.equal(be.reserveCalls, 0);
    assert.equal(be.openaiCalls.length, 0);
  });

  test('a verified owner is served without a profile; an unconfirmed owner address is treated as any other account', async () => {
    const owner = be.addUser({ email: 'owner@sovereign-fixture.test', confirmed: true, profile: null });
    const ok = await multi({ token: owner.token });
    assert.equal(ok.status, 200);
    const fake = be.addUser({ email: 'owner@sovereign-fixture.test', confirmed: false, profile: { plan_type: 'standard' } });
    const res = await multi({ token: fake.token });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'email_unconfirmed');
  });

  test('the plan comes from the database row, not from anything the client sends', async () => {
    const { id, token } = be.addUser({ profile: { plan_type: 'standard' } });
    const res = await multi({ token }, { ...BRIEF, plan: 'elite', plan_type: 'elite', tier: 'elite', userProfile: { plan_type: 'elite' }, isElite: true });
    assert.equal(res.status, 403);
    assert.equal(be.balance(id), 100);
    const res2 = await multi({ token, headers: { 'x-plan': 'elite', 'x-sovereign-plan': 'elite' } });
    assert.equal(res2.status, 403);
  });

  test('Elite keeps the ordinary credit rules: 402 when out of credits, 409 on a replayed request, refund on a failed model call', async () => {
    const poor = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 10 } });
    const r1 = await multi({ token: poor.token });
    assert.equal(r1.status, 402);
    assert.equal((await r1.json()).code, 'insufficient_credits');

    const rich = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 100 } });
    const a = await multi({ token: rich.token, headers: { 'Idempotency-Key': reqId(3) } });
    assert.equal(a.status, 200);
    const b = await multi({ token: rich.token, headers: { 'Idempotency-Key': reqId(3) } });
    assert.equal(b.status, 409);
    assert.equal(be.balance(rich.id), 80, 'charged once');

    be.openaiMode = 'fail';
    const failing = be.addUser({ profile: { plan_type: 'elite', remaining_credits: 100 } });
    const f = await multi({ token: failing.token });
    assert.notEqual(f.status, 200);
    assert.equal(be.balance(failing.id), 100, 'a failed generation is refunded');
  });

  test('GET is a public status probe and names the route', async () => {
    const res = await multiJobApi.GET(new Request('https://app.fixture.test/api/multi-job-proposal'));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).service, 'multi-job-proposal');
  });

  test('a body over the proposal limit is still refused before any plan lookup', silence(async () => {
    const { token } = be.addUser({ profile: { plan_type: 'elite' } });
    const res = await multi({ token }, { jobDescription: 'x'.repeat(600 * 1024) });
    assert.equal(res.status, 413);
    assert.equal(be.profileReads, 0);
  }));
});

describe('C1 the ordinary /api/proposal is unchanged', () => {
  test('Free-with-credits, Standard and Pro callers are still served and charged 20 credits', async () => {
    for (const plan_type of ['standard', 'pro', 'elite']) {
      const { id, token } = be.addUser({ profile: { plan_type, remaining_credits: 100 } });
      const res = await ordinary({ token });
      assert.equal(res.status, 200, plan_type);
      assert.equal(be.balance(id), 80, plan_type);
    }
  });

  test('there is no plan check on /api/proposal: a Standard caller is not asked for Elite', async () => {
    const { token } = be.addUser({ profile: { plan_type: 'standard', remaining_credits: 100 } });
    const res = await ordinary({ token });
    assert.notEqual((await res.json()).error, 'elite_required');
    // The default route options carry no requiredPlan; only multi-job-proposal.ts passes one.
    assert.match(read('server/proposal.ts'), /const ORDINARY_ROUTE: ProposalRouteOptions = \{ service: 'proposal' \};/);
    assert.doesNotMatch(read('server/proposal.ts'), /service: '[a-z-]+', requiredPlan/);
    assert.doesNotMatch(read('server/proposal.ts'), /operation: 'proposal', requiredPlan/);
  });
});

describe('C1 wiring (static)', () => {
  test('the route is served by the single api function; no new serverless function file is added', () => {
    assert.match(read('api/index.ts'), /import multiJobProposal from '\.\.\/server\/multi-job-proposal\.js';/);
    assert.match(read('api/index.ts'), /'\/api\/multi-job-proposal': multiJobProposal,/);
    assert.deepEqual(readdirSync(join(ROOT, 'api')).filter((f) => /\.(ts|js|mjs)$/.test(f)), ['index.ts']);
    assert.match(read('server/multi-job-proposal.ts'), /requiredPlan: 'elite'/);
  });

  test('the gate checks the plan after identity and BEFORE any reservation, BYOK handling or model call', () => {
    const gate = read('server/_lib/aiGate.ts');
    const plan = gate.indexOf("options.requiredPlan === 'elite' && !owner");
    assert.ok(plan > 0);
    assert.ok(gate.indexOf('await authenticateRequest(req)') < plan, 'after authentication');
    assert.ok(gate.indexOf('const owner = isVerifiedOwner') < plan, 'owner test comes first');
    assert.ok(plan < gate.indexOf('const customKeyPresent'), 'before BYOK');
    assert.ok(plan < gate.indexOf('await reserveAiAction('), 'before the reservation');
    assert.match(gate, /if \(!policy\.guestAllowed \|\| options\.requiredPlan \|\| operation === 'optimize_proposal'\)/);
    assert.match(gate, /error: 'entitlement_unavailable'/);
    assert.match(gate, /error: 'elite_required'/);
  });

  test('only the multi-job workspace asks for the multi-job route', () => {
    const offenders = [];
    const walk = (dir) => {
      for (const name of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = join(dir, name.name);
        if (name.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(name.name) && /route: 'multi-job'/.test(read(rel))) offenders.push(rel.replace(/\\/g, '/'));
      }
    };
    walk('src');
    assert.deepEqual(offenders.filter((f) => !/liveGenerate\.ts$|ghostActions\.ts$/.test(f)), []);
    assert.match(read('src/lib/actions/ghostActions.ts'), /\{ route: 'multi-job' \}/);
    assert.match(read('src/lib/liveGenerate.ts'), /options\?\.route === 'multi-job' \? '\/api\/multi-job-proposal' : '\/api\/proposal'/);
    for (const rel of ['src/pages/Dashboard.tsx', 'src/lib/aiService.ts', 'src/lib/proposals.ts']) {
      let text = '';
      try { text = read(rel); } catch { continue; }
      assert.doesNotMatch(text, /multi-job/, rel);
    }
  });

  test('the client turns elite_required into a clear message and the nav and page ask for Elite', () => {
    const paid = read('src/lib/paidOperations.ts');
    assert.match(paid, /elite_required: 'The Multi-job proposal workspace is part of the Elite plan/);
    assert.match(paid, /status === 403 && serverError === 'elite_required'\) return 'elite_required'/);
    assert.match(read('src/config/tierNav.ts'), /Multi-Job Proposals', icon: ClipboardList, required: 'elite'/);
    assert.match(read('src/pages/ProposalEngineModule.tsx'), /required="elite"/);
    assert.match(read('src/pages/ProposalEngineModule.tsx'), /feature="freelance_pitch"/);
  });

  test('the product limit is documented honestly', () => {
    const doc = read('docs/product/MULTI_JOB_SERVER_ENTITLEMENT_DESIGN.md');
    assert.match(doc, /Implemented/);
    assert.match(doc, /cannot stop a lower plan from writing a proposal through the ordinary/);
    const matrix = read('docs/product/FEATURE_ENTITLEMENT_MATRIX.md');
    assert.match(matrix, /\/api\/multi-job-proposal/);
  });
});
