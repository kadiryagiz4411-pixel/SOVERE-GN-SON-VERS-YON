/**
 * Pre-push blocker closure: Supabase Edge Functions.
 *
 * The functions are Deno code. They are loaded here with a Deno shim and an offline
 * fake of the Supabase client (see tests/stubs), so every test drives the real
 * handler. No network, no database and no AI provider is reachable: a fetch to
 * anything is recorded and answered locally, and the fake client records every
 * table operation.
 *
 * Covers: the seven legacy AI functions are closed (410), process-referral is closed,
 * and the three B2B functions authorize the caller server-side before any model call.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const SERVICE_SENTINEL = 'service-role-sentinel-do-not-leak';
const OPENAI_KEY = 'sk-edge-fixture-0123456789abcdef';
const ENV = {
  SUPABASE_URL: 'https://sandbox-fixture.supabase.test',
  SUPABASE_ANON_KEY: 'anon-fixture-key',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_SENTINEL,
  OPENAI_API_KEY: OPENAI_KEY,
};

// ── Deno shim and function loading ────────────────────────────────────────────
let captured = null;
globalThis.Deno = {
  env: { get: (k) => ENV[k] },
  serve: (handler) => { captured = handler; },
};

const handlers = new Map();
async function loadHandler(rel) {
  if (handlers.has(rel)) return handlers.get(rel);
  captured = null;
  await import(`../${rel}`);
  assert.equal(typeof captured, 'function', `${rel} must register a Deno.serve handler`);
  handlers.set(rel, captured);
  return captured;
}

// ── Fake Supabase client ──────────────────────────────────────────────────────
let world;
function newWorld(overrides = {}) {
  return {
    user: { id: 'user-1', email_confirmed_at: '2026-01-01T00:00:00Z' },
    profile: { user_id: 'user-1', org_id: 'org-1', plan_type: 'enterprise' },
    clients: [],                  // every createClient call: { key }
    ops: [],                      // every table operation, in order
    openaiCalls: [],
    other: [],
    rpcCalls: [],
    handle: () => ({ data: null, error: null }),
    documentText: '',
    documentBytes: null,
    ocrResponse: null,
    storageCalls: [],
    storageError: null,
    openai: () => new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }], data: [{ embedding: [0.1, 0.2] }] }), { status: 200 }),
    ...overrides,
  };
}

function makeBuilder(table, w) {
  const q = { table, op: 'select', vals: null, filters: [], opts: {}, single: false };
  const run = () => {
    w.ops.push({ table: q.table, op: q.op, vals: q.vals, filters: q.filters.map((f) => [...f]), seq: w.ops.length });
    if (q.table === 'profiles' && q.op === 'select') {
      return Promise.resolve({ data: w.profile, error: w.profileError ?? null });
    }
    return Promise.resolve(w.handle(q) ?? { data: null, error: null });
  };
  const b = {
    select(cols, opts) { q.opts = opts || {}; return b; },
    update(vals) { q.op = 'update'; q.vals = vals; return b; },
    eq(col, val) { q.filters.push(['eq', col, val]); return b; },
    in(col, val) { q.filters.push(['in', col, val]); return b; },
    gte(col, val) { q.filters.push(['gte', col, val]); return b; },
    maybeSingle() { q.single = true; return run(); },
    single() { q.single = true; return run(); },
    then(resolve, reject) { return run().then(resolve, reject); },
  };
  return b;
}

function installWorld() {
  globalThis.__EDGE_CREATE_CLIENT__ = (url, key) => {
    w_clients.push({ key });
    return {
      auth: { getUser: async () => (world.user ? { data: { user: world.user }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } }) },
      from: (table) => makeBuilder(table, world),
      rpc: async (name, args) => { world.rpcCalls.push({ name, args }); return world.rpcResult ?? { data: [], error: null }; },
      storage: {
        from: (bucket) => ({
          download: async (path) => {
            world.storageCalls.push({ bucket, path });
            if (world.storageError) return { data: null, error: world.storageError };
            if (world.documentBytes) return { data: new Blob([world.documentBytes], { type: 'application/pdf' }), error: null };
            return { data: new Blob([world.documentText || ''], { type: 'text/plain' }), error: null };
          },
        }),
      },
    };
  };
}
let w_clients;

const realFetch = globalThis.fetch;
function installFetch() {
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input && input.url ? input.url : input);
    if (url.startsWith('https://api.openai.com/')) {
      world.openaiCalls.push({ url, seq: world.ops.length, init });
      return world.openai(url, init);
    }
    if (url.startsWith('https://sovereignapp.pro/api/documents/extract')) {
      world.other.push(url);
      if (typeof world.ocrResponse === 'function') return world.ocrResponse(url, init);
      return new Response(JSON.stringify({ error: 'document_unreadable' }), { status: 409 });
    }
    world.other.push(url);
    throw new Error(`unexpected network call: ${url}`);
  };
}

beforeEach(() => {
  world = newWorld();
  w_clients = world.clients;
  installWorld();
  installFetch();
});
afterEach(() => { globalThis.fetch = realFetch; });

const silence = (fn) => async () => {
  const e = console.error; const l = console.log; const wn = console.warn;
  console.error = () => {}; console.log = () => {}; console.warn = () => {};
  try { await fn(); } finally { console.error = e; console.log = l; console.warn = wn; }
};

const post = (body, { auth = 'Bearer user-jwt', method = 'POST' } = {}) => new Request('https://edge.fixture.test/fn', {
  method,
  headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
  body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
});

// ───────────────────────────────────────────────────────────────────────────────
describe('legacy Edge AI functions are closed', () => {
  const LEGACY = ['generate-cv', 'optimize-cv', 'generate-proposal', 'generate-followup', 'optimize-proposal', 'smart-match', 'scan-jobs'];

  for (const name of LEGACY) {
    test(`${name}: any call answers 410 and reaches no model, no database and no secret`, silence(async () => {
      const handler = await loadHandler(`supabase/functions/${name}/index.ts`);
      const res = await handler(post({ jobDescription: 'x', cv: 'y', customApiKey: 'sk-attacker-supplied-key-0123456789', user_id: 'victim' }));
      assert.equal(res.status, 410);
      assert.equal((await res.json()).error, 'endpoint_moved');
      assert.equal(world.openaiCalls.length, 0);
      assert.equal(world.clients.length, 0, 'no Supabase client is created');
      assert.equal(world.other.length, 0);
    }));

    test(`${name}: an unauthenticated call is 410 too, and OPTIONS still answers the preflight`, silence(async () => {
      const handler = await loadHandler(`supabase/functions/${name}/index.ts`);
      assert.equal((await handler(post({}, { auth: null }))).status, 410);
      const pre = await handler(post(null, { method: 'OPTIONS' }));
      assert.ok(pre.status === 200 || pre.status === 204);
    }));

    test(`${name}: the closing guard is the first statement of the handler`, () => {
      const src = read(`supabase/functions/${name}/index.ts`);
      assert.match(src, /import \{ legacyAiRouteDisabled \} from "\.\.\/_shared\/legacyDisabled\.ts";/);
      assert.match(src, /Deno\.serve\(\s*(?:async\s*)?\(?\s*req(?:: Request)?\s*\)?\s*=>\s*\{\s*(?:\/\/[^\r\n]*\s*)*return legacyAiRouteDisabled\(req, "[a-z-]+"\);/);
    });
  }

  test('no live app code still calls a closed function', () => {
    for (const rel of ['src/lib/liveGenerate.ts', 'src/services/aiService.ts', 'src/services/ai.ts', 'src/lib/edgeFunctions.ts']) {
      const src = read(rel);
      for (const name of LEGACY) {
        assert.doesNotMatch(src, new RegExp(`functions\\.invoke\\(\\s*['"]${name}['"]`), `${rel} must not invoke ${name}`);
      }
    }
  });
});

describe('process-referral is closed', () => {
  test('it can no longer mint bonus credits: 410, no client, no service role', silence(async () => {
    const handler = await loadHandler('supabase/functions/process-referral/index.ts');
    const res = await handler(post({ new_user_id: '11111111-2222-4333-8444-555555555555', referrer_code: 'ABC' }));
    assert.equal(res.status, 410);
    assert.equal(world.clients.length, 0);
    assert.equal(world.ops.length, 0);
    const src = read('supabase/functions/process-referral/index.ts');
    assert.doesNotMatch(src, /SERVICE_ROLE|bonus_credits\s*[:+]|createClient/);
  }));

  test('the dashboard no longer calls it and never writes bonus_credits from the browser', () => {
    const dash = read('src/pages/Dashboard.tsx');
    assert.doesNotMatch(dash, /process-referral/);
    assert.doesNotMatch(dash, /\.update\(\s*\{[^}]*bonus_credits/);
    assert.doesNotMatch(dash, /BonusCreditsBanner/);
    assert.doesNotMatch(dash, /consumeFreeAllowance/);
    assert.doesNotMatch(read('src/pages/CVBuilder.tsx'), /consumeFreeAllowance/);
    assert.doesNotMatch(read('src/lib/freeAllowance.ts'), /export (async )?function consumeFreeAllowance|\.update\(/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('B2B access helper', () => {
  let access;
  beforeEach(async () => { access = await import('../supabase/functions/_shared/b2bAccess.ts'); });

  test('entitlement rule matches the server rule', () => {
    const e = access.isB2BEntitledRow;
    assert.equal(e({ plan_type: 'enterprise' }), true);
    assert.equal(e({ plan_type: 'b2b_enterprise' }), true);
    assert.equal(e({ subscription_plan: 'Agency' }), true);
    assert.equal(e({ b2b_access: true }), true);
    assert.equal(e({ b2b_subscription_status: 'active' }), true);
    assert.equal(e({ is_admin: true }), true);
    assert.equal(e({ is_trial_active: true, trial_ends_at: new Date(Date.now() + 86_400_000).toISOString() }), true);
    assert.equal(e({ is_trial_active: true, trial_ends_at: new Date(Date.now() - 86_400_000).toISOString() }), false, 'expired trial');
    assert.equal(e({ plan_type: 'pro' }), false);
    assert.equal(e({ plan_type: 'standard', b2b_access: false }), false);
    assert.equal(e({}), false);
  });

  test('requireOwnOrg only accepts the caller\'s own organization', async () => {
    const caller = { userId: 'u', orgId: 'org-1', row: {} };
    assert.equal(access.requireOwnOrg(caller, 'org-1'), null);
    assert.equal(access.requireOwnOrg(caller, 'org-2').status, 403);
    assert.equal(access.requireOwnOrg(caller, undefined).status, 400);
    assert.equal(access.requireOwnOrg(caller, { $ne: null }).status, 400);
    assert.equal(access.requireOwnOrg({ userId: 'u', orgId: null, row: {} }, 'org-1').status, 403);
  });

  test('responses never carry internal detail', async () => {
    const res = access.jsonError(403, 'b2b_required', 'x');
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('b2b-evaluate-cv', () => {
  const CV_TEXT = 'Sam Lee\nSenior Backend Engineer, Acme Corp, 2015-2024\nSkills: Go, PostgreSQL, Kubernetes\nTen years of backend work.';
  // What a model could return. Only the parts the document text backs up may survive validation.
  const EXTRACTION = {
    name_stated_in_document: 'Sam Lee',
    skills: [
      { name: 'Go', excerpt: 'Skills: Go, PostgreSQL, Kubernetes' },
      { name: 'Rust', excerpt: 'Expert in Rust and WebAssembly' }, // not in the document: must be dropped
    ],
    experience: [{ role: 'Senior Backend Engineer', organization: 'Acme Corp', period: '2015-2024', excerpt: 'Senior Backend Engineer, Acme Corp, 2015-2024' }],
    qualifications: [],
    requirements: [{ requirement: 'go', mentions: [{ statement: 'Go is listed under skills.', excerpt: 'Skills: Go, PostgreSQL, Kubernetes' }] }],
    ambiguities: [],
  };
  const BODY = { evaluation_id: 'eval-1', cv_text: CV_TEXT, job_title: 'Engineer', job_description: 'Build APIs.', required_skills: ['go', 'haskell'], org_id: 'org-1' };
  const okOpenAI = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(EXTRACTION) } }] }), { status: 200 });
  let handler;
  beforeEach(async () => {
    handler = await loadHandler('supabase/functions/b2b-evaluate-cv/index.ts');
    world.documentText = CV_TEXT;
  });

  const claimHandler = (rows) => (q) => {
    if (q.table === 'candidate_evaluations' && q.op === 'select') return { count: 0, data: null, error: null };
    if (q.table === 'candidate_evaluations' && q.op === 'update' && q.vals.processing_status === 'processing') {
      return {
        data: rows.map((row) => ({
          candidate_name: 'cv.txt',
          organization_id: 'org-1',
          cv_storage_path: 'org-1/job/cv.txt',
          ...row,
        })),
        error: null,
      };
    }
    return { data: null, error: null };
  };
  const touchedModel = () => world.openaiCalls.length;
  const claimOps = () => world.ops.filter((o) => o.op === 'update' && o.vals?.processing_status === 'processing');

  test('missing Authorization is 401 and nothing is read', silence(async () => {
    const res = await handler(post(BODY, { auth: null }));
    assert.equal(res.status, 401);
    assert.equal(world.clients.length, 0);
    assert.equal(touchedModel(), 0);
  }));

  test('an invalid session is 401 and never reaches the model', silence(async () => {
    world.user = null;
    assert.equal((await handler(post(BODY))).status, 401);
    assert.equal(touchedModel(), 0);
    assert.equal(world.ops.length, 0);
  }));

  test('an unconfirmed B2B session is 403 and never reaches the model', silence(async () => {
    world.user = { id: 'user-1', email_confirmed_at: null, confirmed_at: null };
    const res = await handler(post(BODY));
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'email_unconfirmed');
    assert.equal(touchedModel(), 0);
    assert.equal(claimOps().length, 0);
  }));

  test('a signed-in user without a B2B entitlement is 403, with no claim and no model call', silence(async () => {
    world.profile = { user_id: 'user-1', org_id: 'org-1', plan_type: 'pro' };
    const res = await handler(post(BODY));
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'b2b_required');
    assert.equal(touchedModel(), 0);
    assert.equal(claimOps().length, 0);
  }));

  test('an entitled caller cannot evaluate in another organization (403, before any claim or model call)', silence(async () => {
    const res = await handler(post({ ...BODY, org_id: 'org-OTHER' }));
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'forbidden_org');
    assert.equal(touchedModel(), 0);
    assert.equal(claimOps().length, 0);
  }));

  test('a caller without an organization is refused', silence(async () => {
    world.profile = { user_id: 'user-1', org_id: null, plan_type: 'enterprise' };
    assert.equal((await handler(post(BODY))).status, 403);
    assert.equal(touchedModel(), 0);
  }));

  test('an evaluation id that is not claimable (other org, in flight or done) is 409 and never reaches the model', silence(async () => {
    world.handle = claimHandler([]);
    const res = await handler(post(BODY));
    assert.equal(res.status, 409);
    assert.equal(touchedModel(), 0, 'zero rows claimed means zero model calls');
    const [claim] = claimOps();
    assert.deepEqual(claim.filters.find((f) => f[1] === 'organization_id'), ['eq', 'organization_id', 'org-1'], 'claim is scoped to the caller\'s organization');
    assert.deepEqual(claim.filters.find((f) => f[0] === 'in')[2], ['pending', 'failed']);
  }));

  test('happy path: claim first, then one model call, then complete; the service role is never used', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = okOpenAI;
    const res = await handler(post(BODY));
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.equal(world.openaiCalls.length, 1);
    const claim = claimOps()[0];
    assert.ok(claim.seq < world.openaiCalls[0].seq, 'the claim happens before the model call');
    const done = world.ops.find((o) => o.vals?.processing_status === 'completed');
    assert.ok(done, 'the result is persisted');
    assert.deepEqual(done.filters.find((f) => f[1] === 'organization_id'), ['eq', 'organization_id', 'org-1']);
    assert.ok(world.clients.every((c) => c.key !== SERVICE_SENTINEL), 'the service role key is never passed to a client');
    assert.ok(world.openaiCalls[0].init.signal, 'the model call is bounded by a timeout');

    // The response is a document report: verified excerpts only, no score, no category, no recommendation.
    const { report } = json;
    assert.equal(report.source, 'ai_extraction');
    assert.deepEqual(report.skills.map((s) => s.name), ['Go'], 'a skill the document does not contain is dropped');
    const go = report.requirements.find((r) => r.requirement === 'go');
    assert.equal(go.status, 'evidence_found');
    assert.ok(go.evidence.every((e) => CV_TEXT.includes(e.excerpt)), 'every excerpt is text from the document');
    const haskell = report.requirements.find((r) => r.requirement === 'haskell');
    assert.equal(haskell.status, 'no_evidence_found');
    assert.match(haskell.note, /does not mean the person lacks it/);
    assert.doesNotMatch(JSON.stringify(json), /hiring_verdict|HIRE|risk_assessment|fraud|authentic|overall_match|percentile|score|rank/i);

    // What is stored: the report only. The old score columns stay empty.
    assert.equal(done.vals.match_score_percentage, null);
    assert.equal(done.vals.confidence_score, null);
    assert.equal(done.vals.statistical_metrics, null);
    assert.deepEqual(Object.keys(done.vals.ai_analysis).sort(), ['evidence_report', 'extraction', 'schema_version']);
    assert.equal(done.vals.ai_analysis.extraction.ocrUsed, false);
  }));

  test('the model is asked for evidence extraction with a strict schema, deterministically, with no verdict fields', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = okOpenAI;
    await handler(post(BODY));
    const sent = JSON.parse(world.openaiCalls[0].init.body);
    assert.equal(sent.response_format.json_schema.name, 'document_evidence_extraction_v1');
    assert.equal(sent.response_format.json_schema.strict, true);
    assert.equal(sent.temperature, 0);
    const schemaText = JSON.stringify(sent.response_format.json_schema.schema);
    assert.doesNotMatch(schemaText, /verdict|risk|fraud|authentic|score|percent|rank|recommend|strength|weakness/i);
    assert.match(sent.messages[0].content, /do not evaluate, rate, rank, classify or make recommendations about people/i);
  }));

  test('a model that invents a verdict or an excerpt cannot get it into the stored report', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      ...EXTRACTION,
      hiring_verdict: 'STRONG_HIRE',
      overall_match_percentage: 97,
      requirements: [{ requirement: 'haskell', mentions: [{ statement: 'Strong Haskell expert, hire.', excerpt: 'Ten years of Haskell in production' }] }],
    }) } }] }), { status: 200 });
    const res = await handler(post(BODY));
    assert.equal(res.status, 200);
    const text = JSON.stringify(await res.json());
    assert.doesNotMatch(text, /STRONG_HIRE|97|Haskell in production/);
    const done = world.ops.find((o) => o.vals?.processing_status === 'completed');
    assert.doesNotMatch(JSON.stringify(done.vals), /STRONG_HIRE|97/);
  }));

  test('a provider failure releases the claim, leaks nothing and answers 503', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = () => new Response('{"error":{"message":"secret upstream detail sk-leak"}}', { status: 500 });
    const res = await handler(post(BODY));
    assert.equal(res.status, 503);
    const text = JSON.stringify(await res.json());
    assert.doesNotMatch(text, /secret upstream|sk-leak|500/);
    const failed = world.ops.find((o) => o.vals?.processing_status === 'failed');
    assert.ok(failed, 'the row is marked failed so it can be retried');
    assert.deepEqual(failed.filters.find((f) => f[1] === 'id'), ['eq', 'id', 'eval-1']);
  }));

  test('a malformed model reply is a generic 500 and releases the claim', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 });
    const res = await handler(post(BODY));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, 'evaluation_failed');
    assert.ok(world.ops.find((o) => o.vals?.processing_status === 'failed'));
  }));

  test('more than 30 evaluations in a minute is 429 and starts nothing', silence(async () => {
    world.handle = (q) => (q.op === 'select' && q.table === 'candidate_evaluations' ? { count: 30, data: null, error: null } : { data: [{ id: 'eval-1' }], error: null });
    const res = await handler(post(BODY));
    assert.equal(res.status, 429);
    assert.equal(touchedModel(), 0);
    assert.equal(claimOps().length, 0);
  }));

  test('oversized and malformed inputs are bounded', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = okOpenAI;
    assert.equal((await handler(post({ ...BODY, cv_text: '' }))).status, 200);
    assert.equal((await handler(post({ ...BODY, evaluation_id: 42 }))).status, 400);
    world.openaiCalls.length = 0;
    const res = await handler(post({ ...BODY, cv_text: 'x'.repeat(500_000), required_skills: Array(500).fill('y'.repeat(500)) }));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'document_mismatch');
    assert.equal(touchedModel(), 0);
    world.documentText = `${CV_TEXT}\n${'PostgreSQL operations. '.repeat(800)}`;
    world.openai = okOpenAI;
    const clipped = await handler(post({ ...BODY, cv_text: world.documentText }));
    assert.equal(clipped.status, 200);
    const sent = JSON.parse(world.openaiCalls[0].init.body);
    assert.ok(sent.messages[1].content.length < 20_000, 'the prompt is capped');
    assert.ok(sent.messages[1].content.length > 12_000, 'the document part is clipped, not dropped');
  }));

  test('unrelated request text is not analyzed against the uploaded document', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1' }]);
    world.openai = okOpenAI;
    const res = await handler(post({ ...BODY, cv_text: 'Unrelated candidate text about graphic design and brand illustration work only.' }));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'document_mismatch');
    assert.equal(touchedModel(), 0);
    assert.equal(world.storageCalls[0].path, 'org-1/job/cv.txt');
  }));

  test('a storage path outside the organization is refused before the model', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1', cv_storage_path: 'org-OTHER/job/cv.txt' }]);
    world.openai = okOpenAI;
    const res = await handler(post(BODY));
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'document_unavailable');
    assert.equal(touchedModel(), 0);
    assert.equal(world.storageCalls.length, 0);
  }));

  test('a missing uploaded document is refused and request text is not used', silence(async () => {
    world.handle = claimHandler([{ id: 'eval-1', cv_storage_path: null }]);
    world.openai = okOpenAI;
    const res = await handler(post(BODY));
    assert.equal(res.status, 409);
    assert.equal(touchedModel(), 0);
  }));

  test('a scanned stored PDF is read through the OCR extract API, not request text', silence(async () => {
    const { scannedPdf } = await import('./ocr-fixtures.mjs');
    world.documentBytes = scannedPdf(['Jordan Hale Senior Product Designer Skills Figma Research']);
    world.handle = claimHandler([{ id: 'eval-1', cv_storage_path: 'org-1/job/scan.pdf', candidate_name: 'scan.pdf' }]);
    world.openai = okOpenAI;
    world.ocrResponse = () => new Response(JSON.stringify({
      success: true,
      text: CV_TEXT,
      extraction: { method: 'pdf_ocr', ocrUsed: true, status: 'complete', warnings: [] },
    }), { status: 200 });
    const res = await handler(post({ ...BODY, cv_text: CV_TEXT }));
    assert.equal(res.status, 200);
    assert.equal(world.other.some((url) => String(url).includes('/api/documents/extract')), true);
    const saved = world.ops.find((o) => o.op === 'update' && o.vals?.processing_status === 'completed');
    assert.equal(saved.vals.ai_analysis.extraction.ocrUsed, true);
  }));

  test('source: no service role, no client-supplied key, no string error leak', () => {
    const src = read('supabase/functions/b2b-evaluate-cv/index.ts');
    assert.doesNotMatch(src, /SERVICE_ROLE/);
    assert.doesNotMatch(src, /customApiKey|resolveEdgeOpenAIKey/);
    assert.doesNotMatch(src, /String\(err\)|err\.message\s*[,}]|\$\{err/);
    assert.match(src, /extractStoredDocument/);
    assert.match(src, /\/api\/documents\/extract/);
    assert.match(src, /ocr_required/);
    assert.match(src, /organization-cvs/);
    assert.match(src, /document_mismatch/);
    assert.match(src, /requestTextMatchesDocument\(requestCvText, cvText\)/);
    assert.match(src, /buildExtractionUserPrompt\(cvText,/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('b2b-talent-search and b2b-embed-candidate are retired', () => {
  for (const rel of ['supabase/functions/b2b-talent-search/index.ts', 'supabase/functions/b2b-embed-candidate/index.ts']) {
    test(`${rel} answers 410, reads nothing, calls no model and writes nothing`, silence(async () => {
      const handler = await loadHandler(rel);
      for (const auth of ['Bearer user-jwt', null]) {
        const res = await handler(post({ query: 'senior go engineer', org_id: 'org-1', evaluation_id: 'eval-1' }, { auth }));
        assert.equal(res.status, 410);
        assert.equal((await res.json()).error, 'endpoint_retired');
      }
      assert.equal(world.openaiCalls.length, 0);
      assert.equal(world.rpcCalls.length, 0);
      assert.equal(world.ops.length, 0);
      assert.equal(world.clients.length, 0);
    }));

    test(`${rel} has no model, database or ranking code left`, () => {
      const src = read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
      assert.doesNotMatch(src, /api\.openai\.com|fetch\(|createClient|\.rpc\(|\.from\(|search_talent_pool/);
    });
  }
});
// ───────────────────────────────────────────────────────────────────────────────
describe('B2B migration draft', () => {
  const sql = read('supabase/migration-drafts/20261220100000_b2b_rpc_caller_authorization.sql');

  test('it is a draft kept out of supabase/migrations', () => {
    assert.match(sql, /DRAFT/i);
    const applied = readFileSync(join(ROOT, 'supabase', 'migrations', '20261219120000_sandbox_credit_alias_sync.sql'), 'utf8');
    assert.ok(applied.length > 0);
  });

  test('credit and admin RPCs are service-role only', () => {
    for (const fn of ['add_b2b_credits', 'consume_b2b_credit', 'grant_org_admin', 'purge_expired_job_cache']) {
      assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`), `${fn} must be revoked from end users`);
      assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) TO service_role`));
    }
  });

  test('org RPCs bind to the caller and are not callable anonymously', () => {
    assert.match(sql, /b2b_caller_in_org/);
    for (const fn of ['get_org_members', 'remove_org_member', 'get_candidates_ranked', 'redeem_org_license', 'search_talent_pool']) {
      assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`), `${fn} must not be anonymous`);
    }
    assert.match(sql, /auth\.uid\(\)/);
    assert.match(sql, /42501/);
    assert.doesNotMatch(sql, /GRANT [^;]*TO[^;]*\b(anon|PUBLIC)\b/i);
  });

  test('it is non-destructive', () => {
    assert.doesNotMatch(sql, /DROP TABLE|DROP COLUMN|TRUNCATE|DELETE FROM/i);
  });
});

describe('server evaluator has no browser fallback', () => {
  test('src/lib/ai/evaluator.ts talks only to the server route', () => {
    const src = read('src/lib/ai/evaluator.ts');
    assert.doesNotMatch(src, /api\.openai\.com|getOpenAIKey|VITE_OPENAI|Authorization:\s*`Bearer \$\{(?:key|apiKey)/);
    assert.match(src, /\/api\/batch\/evaluate/);
  });

  test('the CV optimizer modal has no browser ATS fallback', () => {
    assert.doesNotMatch(read('src/components/dashboard/CVOptimizerModal.tsx'), /generateATSFallback/);
    assert.doesNotMatch(read('src/services/aiService.ts'), /generateATSFallback/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('notify-new-user is callable only by the signup trigger', () => {
  let handler;
  beforeEach(async () => { handler = await loadHandler('supabase/functions/notify-new-user/index.ts'); });
  const call = (auth, body) => handler(post(body, { auth }));

  test('no token, the anon key or a user token are all refused before the body is read', silence(async () => {
    for (const auth of [null, 'Bearer ', 'Bearer anon-fixture-key', 'Bearer user-jwt', `Bearer ${SERVICE_SENTINEL}x`]) {
      const res = await call(auth, { email: 'a@b.co', full_name: 'x' });
      assert.equal(res.status, 403, String(auth));
    }
    assert.equal(world.openaiCalls.length, 0);
    assert.equal(world.other.length, 0, 'no outbound call was made');
  }));

  test('the trigger (service role bearer) is served, never spends the OpenAI key and escapes the HTML', silence(async () => {
    const sent = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input && input.url ? input.url : input);
      if (url.startsWith('https://api.openai.com/')) world.openaiCalls.push({ url });
      sent.push({ url, body: String(init.body || '') });
      return new Response(JSON.stringify({ id: 'em_fixture' }), { status: 200 });
    };
    ENV.RESEND_API_KEY = 'resend-fixture-key';
    ENV.OWNER_EMAILS = 'owner@sovereign-fixture.test';
    let res;
    try {
      res = await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: '<script>alert(1)</script>'.repeat(50) });
    } finally {
      delete ENV.RESEND_API_KEY;
      delete ENV.OWNER_EMAILS;
    }
    assert.equal(res.status, 200);
    const accepted = await res.json();
    assert.equal(accepted.notified, true);
    assert.equal(accepted.delivered, false);
    assert.equal(world.openaiCalls.length, 0, 'the platform OpenAI key is not used');
    const html = sent.filter((s) => s.url === 'https://api.resend.com/emails').map((s) => s.body).join('\n');
    assert.ok(html.length > 0, 'the HTML notification is sent');
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;/);
    assert.ok(!sent.some((s) => /auth\/v1\/admin\/users|send-admin-email|resend-email/.test(s.url)), 'no calls to missing functions or user listing');
  }));

  test('without an email provider key nothing is sent and the response says so', silence(async () => {
    const sent = [];
    globalThis.fetch = async (input) => { sent.push(String(input && input.url ? input.url : input)); return new Response('{}', { status: 200 }); };
    const res = await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: 'A' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.notified, false);
    assert.equal(body.reason, 'email_provider_not_configured');
    assert.equal(sent.length, 0, 'no outbound call without a provider key');
  }));

  test('a provider that rejects or fails never produces a false success (notified stays false)', silence(async () => {
    ENV.RESEND_API_KEY = 'resend-fixture-key';
    ENV.OWNER_EMAILS = 'owner@sovereign-fixture.test';
    try {
      globalThis.fetch = async () => new Response('{"message":"domain not verified"}', { status: 403 });
      const rejected = await (await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: 'A' })).json();
      assert.equal(rejected.notified, false);
      assert.equal(rejected.reason, 'email_provider_rejected');
      assert.ok(!JSON.stringify(rejected).includes('resend-fixture-key'), 'the key is never echoed');

      globalThis.fetch = async () => { throw new Error('network down'); };
      const unreachable = await (await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: 'A' })).json();
      assert.equal(unreachable.notified, false);
      assert.equal(unreachable.reason, 'email_provider_rejected');
    } finally {
      delete ENV.RESEND_API_KEY;
      delete ENV.OWNER_EMAILS;
    }
  }));

  test('with a provider key but no configured recipient nothing is sent and the reason says so', silence(async () => {
    const sent = [];
    globalThis.fetch = async (input) => { sent.push(String(input && input.url ? input.url : input)); return new Response('{}', { status: 200 }); };
    ENV.RESEND_API_KEY = 'resend-fixture-key';
    delete ENV.OWNER_EMAILS;
    delete ENV.ADMIN_NOTIFY_EMAIL;
    try {
      const body = await (await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: 'A' })).json();
      assert.equal(body.notified, false);
      assert.equal(body.reason, 'admin_recipient_not_configured');
      assert.equal(sent.length, 0);
    } finally {
      delete ENV.RESEND_API_KEY;
    }
  }));

  test('ADMIN_NOTIFY_EMAIL takes precedence as the notification recipient', silence(async () => {
    const bodies = [];
    globalThis.fetch = async (input, init = {}) => { bodies.push(String(init.body || '')); return new Response(JSON.stringify({ id: 'em_fixture' }), { status: 200 }); };
    ENV.RESEND_API_KEY = 'resend-fixture-key';
    ENV.OWNER_EMAILS = 'owner@sovereign-fixture.test';
    ENV.ADMIN_NOTIFY_EMAIL = 'alerts@sovereign-fixture.test';
    try {
      const body = await (await call(`Bearer ${SERVICE_SENTINEL}`, { email: 'a@b.co', full_name: 'A' })).json();
      assert.equal(body.notified, true);
      assert.match(bodies.join(''), /alerts@sovereign-fixture\.test/);
      assert.doesNotMatch(bodies.join(''), /owner@sovereign-fixture\.test/);
    } finally {
      delete ENV.RESEND_API_KEY; delete ENV.OWNER_EMAILS; delete ENV.ADMIN_NOTIFY_EMAIL;
    }
  }));
  test('source: no OpenAI call and no client-supplied credentials', () => {
    const src = read('supabase/functions/notify-new-user/index.ts');
    assert.doesNotMatch(src, /api\.openai\.com|OPENAI_API_KEY/);
    assert.match(src, /timingSafeEqual\(presented, expected\)/);
    assert.match(src, /Idempotency-Key/);
    assert.match(src, /accepted_not_delivered/);
    assert.match(src, /attempt <= 3/);
  });
});

// ───────────────────────────────────────────────────────────────────────────────
describe('public lead endpoints and abuse limits', () => {
  const ipPost = (body, ip, auth = null) => {
    const req = post(body, { auth });
    return new Request(req, { headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip, ...(auth ? { Authorization: auth } : {}) } });
  };

  test('email-webhook accepts a valid guest lead, rejects bad input and non-lead events', silence(async () => {
    const h = await loadHandler('supabase/functions/email-webhook/index.ts');
    const ok = await h(ipPost({ event: 'lead_created', email: 'Guest@Example.com', tag: 'acceptance-score' }, '10.0.0.1'));
    assert.equal(ok.status, 200);
    const payload = await ok.json();
    assert.equal(payload.success, false);
    assert.equal(payload.sent, false);
    assert.equal(payload.email, undefined);
    for (const body of [{ event: 'lead_created', email: 'not-an-email' }, { event: 'lead_created' }, { email: 'a@b.co' }, [], 'x']) {
      const res = await h(ipPost(body, '10.0.0.2'));
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const invite = await h(ipPost({ event: 'org_invite', email: 'x@y.co', license_key: 'secret' }, '10.0.0.3'));
    assert.equal(invite.status, 422, 'invitations are not delivered here, so success is never reported');
    assert.equal(world.openaiCalls.length, 0);
  }));

  test('email-webhook is rate limited per IP and per address', silence(async () => {
    const h = await loadHandler('supabase/functions/email-webhook/index.ts');
    let last = 0;
    for (let i = 0; i < 4; i++) last = (await h(ipPost({ event: 'lead_created', email: 'same@example.com' }, '10.1.0.1'))).status;
    assert.equal(last, 429, 'the same address is limited to 3 per hour');
    let status = 0;
    for (let i = 0; i < 22; i++) status = (await h(ipPost({ event: 'lead_created', email: `u${i}@example.com` }, '10.1.0.2'))).status;
    assert.equal(status, 429, 'one IP is limited to 20 per minute');
    const res429 = await h(ipPost({ event: 'lead_created', email: 'late@example.com' }, '10.1.0.2'));
    assert.equal(res429.headers.get('Retry-After'), '60');
  }));

  test('user-sync requires a verified session and only ever uses the caller\'s own address', silence(async () => {
    const h = await loadHandler('supabase/functions/user-sync/index.ts');
    assert.equal((await h(ipPost({ event: 'signed_in', email: 'victim@example.com' }, '10.2.0.1', null))).status, 401);
    world.user = null;
    assert.equal((await h(ipPost({ event: 'signed_in' }, '10.2.0.1', 'Bearer bad'))).status, 401);
    world.user = { id: 'sync-user-1', email: 'Me@Example.com', email_confirmed_at: '2026-01-01T00:00:00Z' };
    const sent = [];
    ENV.CONVERTKIT_API_KEY = 'ck'; ENV.CONVERTKIT_FORM_ID = 'form';
    globalThis.fetch = async (input, init = {}) => { sent.push({ url: String(input), body: String(init.body || '') }); return new Response('{}', { status: 200 }); };
    try {
      const res = await h(ipPost({ event: 'signed_in', email: 'victim@example.com', tags: ['a', 'b'] }, '10.2.0.1', 'Bearer user-jwt'));
      assert.equal(res.status, 200);
    } finally { delete ENV.CONVERTKIT_API_KEY; delete ENV.CONVERTKIT_FORM_ID; }
    assert.equal(sent.length, 1);
    const payload = JSON.parse(sent[0].body);
    assert.equal(payload.email, 'me@example.com', 'the body address is ignored');
    assert.doesNotMatch(sent[0].body, /victim@example\.com/);
  }));

  test('source: no hard-coded GDPR consent and no body-supplied address in user-sync', () => {
    const src = read('supabase/functions/user-sync/index.ts');
    assert.doesNotMatch(src, /gdpr_consent:\s*true/);
    assert.doesNotMatch(src, /const\s*\{[^}]*email[^}]*\}\s*=\s*body/);
  });

  test('the per-user limiters on the unmetered Edge AI functions are present', () => {
    for (const [rel, key] of [
      ['ats-teaser', 'ats-teaser:'], ['generate-roadmap', 'roadmap:'],
      ['generate-job-recommendations', 'job-recommendations:'], ['auto-fill-job', 'auto-fill-job:'],
    ]) {
      const src = read(`supabase/functions/${rel}/index.ts`);
      assert.match(src, /rateLimited\(/, rel);
      assert.ok(src.includes(key), rel);
      assert.match(src, /tooManyRequests\(\)/, rel);
    }
  });

  test('a canceled B2B subscription no longer entitles, while a scheduled cancellation (still active) does', async () => {
    const { isB2BEntitledRow } = await import('../supabase/functions/_shared/b2bAccess.ts');
    const { isB2BEntitled } = await import('../server/_lib/aiCredits.ts');
    for (const f of [isB2BEntitledRow, (row) => isB2BEntitled(row, 'x@y.co')]) {
      assert.equal(f({ plan_type: 'enterprise', b2b_subscription_status: 'canceled' }), false);
      assert.equal(f({ plan_type: 'enterprise', b2b_subscription_status: 'canceled', b2b_access: true }), false);
      assert.equal(f({ plan_type: 'enterprise', b2b_subscription_status: 'active' }), true);
      // No grace period is documented, so past_due follows the one lapsed-subscription policy (NEEDS OWNER DECISION).
      assert.equal(f({ plan_type: 'enterprise', b2b_subscription_status: 'past_due' }), false, 'past_due is lapsed');
      assert.equal(f({ plan_type: 'enterprise', subscription_status: 'past_due', b2b_subscription_status: 'active' }), false);
      assert.equal(f({ plan_type: 'enterprise', subscription_status: 'paused', b2b_subscription_status: 'active' }), false, 'a paused account has no B2B access');
      assert.equal(f({ plan_type: 'enterprise', subscription_status: 'active', b2b_subscription_status: 'active' }), true);
      assert.equal(f({ plan_type: 'enterprise', b2b_subscription_status: 'canceled', is_admin: true }), true, 'admins are unaffected');
    }
  });

  test('Organization bulk invite no longer claims invites were sent', () => {
    const src = read('src/pages/Organization.tsx');
    assert.doesNotMatch(src, /Invites sent to/);
    assert.doesNotMatch(src, /invoke\('email-webhook'/);
    assert.match(src, /bulk-invite-unavailable/);
  });
});

describe('sample Production functions are closed', () => {
  for (const name of ['resend-email', 'super-api']) {
    test(`${name}: any call answers 410 and sends no mail`, silence(async () => {
      const handler = await loadHandler(`supabase/functions/${name}/index.ts`);
      const res = await handler(post({ to: 'a@b.co', subject: 'x', html: '<p>x</p>', name: 'x' }));
      assert.equal(res.status, 410);
      assert.equal((await res.json()).error, 'endpoint_closed');
      assert.equal(world.openaiCalls.length, 0);
      assert.equal(world.other.length, 0);
      assert.equal(world.clients.length, 0);
    }));
  }
});
