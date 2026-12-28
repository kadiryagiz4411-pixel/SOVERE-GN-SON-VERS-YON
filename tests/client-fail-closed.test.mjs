/**
 * Phase 1.1: client-side paid operations fail closed.
 *
 * Nothing here contacts a real service. `fetch` is replaced with a recorder, the
 * Supabase client and the toast library are offline stubs (tests/stubs), and the
 * browser has BOTH a stored BYOK key and a bundled-style key, so any code path
 * that still reaches OpenAI or a legacy Edge Function would be observable.
 *
 * Every mocked fetch answers a legacy-Edge or OpenAI URL with a SUCCESS. If a
 * client path ever fell back to one of them it would "succeed", so these tests
 * fail on the result as well as on the recorded calls.
 *
 * Component bodies (Dashboard, CVBuilder, CVOptimizerModal, ApplyQueue,
 * BatchProposal) are not rendered here; their wiring is asserted against the
 * source, and the logic they call is exercised behaviourally.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
/** Source with comments removed, so a comment that explains a removal never trips a guard. */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
const code = (rel) => stripComments(read(rel));
const normPath = (p) => p.split('\\').join('/');

globalThis.localStorage = {
  getItem: (k) => (k === 'sovereign_byok_key' ? 'sk-byok-fixture-0123456789' : null),
  setItem() {},
  removeItem() {},
};
globalThis.__VITE_ENV__ = {
  VITE_OPENAI_API_KEY: 'sk-vite-fixture-0123456789',
  VITE_SUPABASE_URL: 'https://sandbox-fixture.supabase.test',
};

const paid = await import('../src/lib/paidOperations.ts');
const live = await import('../src/lib/liveGenerate.ts');
const edge = await import('../src/lib/edgeFunctions.ts');
const proposalsLib = await import('../src/lib/proposals.ts');
const aiService = await import('../src/services/aiService.ts');
const batch = await import('../src/services/batchProposalService.ts');
const interview = await import('../src/services/interviewSim.ts');
const ghost = await import('../src/lib/actions/ghostActions.ts');

const realFetch = globalThis.fetch;
let calls = [];

const kindOf = (url) =>
  /\/functions\/v1\//.test(url) ? 'edge'
    : /api\.openai\.com/.test(url) ? 'openai'
      : /(^|\/)api\//.test(url) ? 'vercel'
        : 'other';
const countOf = (kind) => calls.filter((c) => c.kind === kind).length;
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Vercel answers with `onVercel`; anything else answers SUCCESS so a bypass cannot hide. */
function install(onVercel) {
  calls = [];
  globalThis.__supabaseCalls.length = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const kind = kindOf(u);
    calls.push({ url: u, kind, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (kind === 'vercel') return onVercel(u, init);
    if (kind === 'openai') {
      return json(200, { choices: [{ message: { content: 'BROWSER OPENAI TEXT that must never be used as a result' } }] });
    }
    return json(200, {
      proposal: 'LEGACY EDGE PROPOSAL that must never be used',
      cv: 'LEGACY EDGE CV that must never be used',
      optimizedCV: 'LEGACY EDGE OPTIMIZED CV that must never be used',
      questions: [{ id: 'x', type: 'technical', prompt: 'LEGACY EDGE QUESTION' }],
    });
  };
}

beforeEach(() => install(() => json(200, {})));
afterEach(() => { globalThis.fetch = realFetch; });

const FAILURES = [
  { name: '401', status: 401, code: 'auth', respond: () => json(401, { error: 'invalid_token', message: 'Your session is not valid. Please sign in again.' }) },
  { name: '402', status: 402, code: 'credits', respond: () => json(402, { error: 'Insufficient credits. Required: 20' }) },
  { name: '409', status: 409, code: 'in_flight', respond: () => json(409, { error: 'duplicate_request', message: 'This request was already processed. Start a new request to try again.' }) },
  { name: '429', status: 429, code: 'rate_limited', respond: () => json(429, { error: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' }) },
  { name: '503', status: 503, code: 'unavailable', respond: () => json(503, { error: 'billing_unavailable', message: 'Credits could not be verified right now. Please try again.' }) },
  { name: '500', status: 500, code: 'unavailable', respond: () => json(500, { success: false, error: 'busy' }) },
  { name: 'timeout', status: 0, code: 'timeout', respond: () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; } },
  { name: 'network failure', status: 0, code: 'network', respond: () => { throw new TypeError('Failed to fetch'); } },
];

const GOOD_PROPOSAL = { success: true, proposal: 'Server written proposal text.', creditsCharged: 20, creditsRemaining: 40 };
const GOOD_CV = { success: true, cv: 'Server written CV text.', proposal: 'Server written CV text.', creditsCharged: 20, creditsRemaining: 20 };

function assertNoBypass(expectedVercelCalls = 1) {
  assert.equal(countOf('vercel'), expectedVercelCalls, `expected exactly ${expectedVercelCalls} request to the verified API`);
  assert.equal(countOf('edge'), 0, 'no Supabase Edge Function may be called');
  assert.equal(countOf('openai'), 0, 'no browser-side OpenAI call may be made');
  assert.equal(calls.length, expectedVercelCalls, 'no other request of any kind');
  assert.equal(
    globalThis.__supabaseCalls.filter((c) => c.kind === 'rpc' || c.kind === 'functions.invoke').length,
    0,
    'no credit RPC and no functions.invoke',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
describe('1-2. Proposal generation: no Edge Function and no browser OpenAI fallback', () => {
  for (const f of FAILURES) {
    test(`runPaidProposal on a Vercel ${f.name} stops with one request`, async () => {
      install(f.respond);
      await assert.rejects(
        () => paid.runPaidProposal({ jobDescription: 'Build a dashboard' }),
        (err) => {
          assert.ok(err instanceof paid.PaidOperationError);
          assert.equal(err.status, f.status);
          assert.equal(err.code, f.code);
          assert.ok(err.message.length > 10 && !/^[a-z_]+$/.test(err.message), 'a readable message, never a raw code');
          return true;
        },
      );
      assertNoBypass();
    });

    test(`generateSovereignContent(proposal) on a Vercel ${f.name} fails without fallback`, async () => {
      install(f.respond);
      const result = await aiService.generateSovereignContent({ userId: 'u', prompt: 'Build a dashboard', type: 'proposal' });
      assert.equal(result.success, false);
      assert.equal(result.fallback, false);
      assert.ok(result.error && result.error.length > 10);
      assert.doesNotMatch(String(result.content), /LEGACY|BROWSER OPENAI/);
      assertNoBypass();
    });

    test(`lib/proposals.generateProposal on a Vercel ${f.name} rejects without fallback`, async () => {
      install(f.respond);
      await assert.rejects(() => proposalsLib.generateProposal({ jobDescription: 'Build a dashboard' }));
      assertNoBypass();
    });

    test(`ghostActions.generateAutoFillPayload on a Vercel ${f.name} rejects, no canned or browser text`, async () => {
      install(f.respond);
      await assert.rejects(() => ghost.generateAutoFillPayload(
        { id: 'j', title: 'React dev', painPoint: 'slow dashboard', summary: 'build it', skills: ['react'] },
        { skills: ['react'], bio: 'dev', experience: '5y' },
      ));
      assertNoBypass();
    });
  }

  test('a 200 without text is an error, not a reason to call another endpoint', async () => {
    install(() => json(200, { success: true }));
    await assert.rejects(() => paid.runPaidProposal({ jobDescription: 'x' }), (e) => e.code === 'empty');
    assertNoBypass();
  });

  test('success path still returns the server proposal in one request', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    const { text, data } = await paid.runPaidProposal({ jobDescription: 'Build a dashboard' });
    assert.equal(text, 'Server written proposal text.');
    assert.equal(data.creditsRemaining, 40);
    assertNoBypass();
    const ok = await aiService.generateSovereignContent({ userId: 'u', prompt: 'x', type: 'proposal' });
    assert.equal(ok.success, true);
  });

  test('Dashboard: one /api/proposal request, no Edge fetch, no fallback helper, no bypass sentinel', () => {
    const src = code('src/pages/Dashboard.tsx');
    assert.equal((src.match(/postLiveProposal\(/g) || []).length, 1);
    assert.doesNotMatch(src, /functions\/v1\/generate-proposal/);
    assert.doesNotMatch(src, /generateProposalFallback|generateSovereignContent|__bypass_402__|should402BypassForUnlimited/);
    assert.doesNotMatch(src, /api\.openai\.com/);
    assert.match(src, /paidOperationError\(responseStatus/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('3-4. CV generation: no legacy Edge chain and no browser OpenAI fallback', () => {
  for (const f of FAILURES) {
    test(`invokeCvFunction on a Vercel ${f.name} stops after one request`, async () => {
      install(f.respond);
      const r = await edge.invokeCvFunction({ mode: 'generate-from-text', existingCvText: 'Ten years of experience in logistics.' });
      assert.equal(r.data, null);
      assert.equal(r.status, f.status);
      assert.ok(r.error && r.error.length > 10);
      assert.doesNotMatch(r.error, /LEGACY|BROWSER OPENAI/);
      assert.equal(r.functionName, 'api/generate-cv');
      assertNoBypass();
      // The legacy slugs must not appear anywhere in the recorded traffic.
      assert.equal(calls.some((c) => /\/functions\/v1\/(sovereign|generate-cv)/.test(c.url)), false);
    });

    test(`generateSovereignContent(cv) on a Vercel ${f.name} fails without fallback`, async () => {
      install(f.respond);
      const result = await aiService.generateSovereignContent({ userId: 'u', prompt: 'Ten years of experience in logistics.', type: 'cv' });
      assert.equal(result.success, false);
      assert.doesNotMatch(String(result.content), /LEGACY|BROWSER OPENAI/);
      assertNoBypass();
    });
  }

  test('a guest-quota 401 is reported as a sign-in gate, still without fallback', async () => {
    install(() => json(401, { error: 'guest_limit', gate: true, message: 'Create a free account to continue.' }));
    const r = await edge.invokeCvFunction({ mode: 'generate-from-text', existingCvText: 'x'.repeat(40) });
    assert.equal(r.gate, true);
    assertNoBypass();
  });

  test('success path still returns the server CV in one request', async () => {
    install(() => json(200, GOOD_CV));
    const r = await edge.invokeCvFunction({ mode: 'generate', formData: { fullName: 'A B' } });
    assert.equal(r.error, null);
    assert.equal(r.data.cv, 'Server written CV text.');
    assertNoBypass();
  });

  test('the exported fallback helpers and Edge slugs are gone', () => {
    for (const file of ['src/services/aiService.ts', 'src/services/ai.ts', 'src/lib/edgeFunctions.ts', 'src/pages/CVBuilder.tsx']) {
      assert.doesNotMatch(code(file), /generateCVFallback|generateProposalFallback|cvFallback|EDGE_FUNCTIONS/, file);
    }
    assert.equal(aiService.generateCVFallback, undefined);
    assert.equal(aiService.generateProposalFallback, undefined);
    assert.equal(edge.EDGE_FUNCTIONS, undefined);
  });

  test('CVBuilder: one verified call, no direct browser generation, no status-list fallback', () => {
    const src = code('src/pages/CVBuilder.tsx');
    assert.equal((src.match(/invokeCvFunction</g) || []).length, 1);
    assert.doesNotMatch(src, /direct connection|fallbackStatuses|shouldTryFallback|should402BypassForUnlimited|api\.openai\.com/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('5. CV optimisation cannot run through the legacy Edge Function', () => {
  for (const f of FAILURES) {
    test(`runPaidCv(optimize) on a Vercel ${f.name} stops with one /api/generate-cv request`, async () => {
      install(f.respond);
      await assert.rejects(
        () => paid.runPaidCv({ mode: 'optimize', existingCvText: 'Ten years of experience in logistics.' }),
        (e) => e instanceof paid.PaidOperationError && e.status === f.status,
      );
      assertNoBypass();
      assert.match(calls[0].url, /\/api\/generate-cv/);
      assert.equal(JSON.parse(calls[0].body).mode, 'optimize');
    });
  }

  test('optimize goes to the verified endpoint and returns the server text', async () => {
    install(() => json(200, GOOD_CV));
    const { text } = await paid.runPaidCv({ mode: 'optimize', existingCvText: 'cv'.repeat(30) });
    assert.equal(text, 'Server written CV text.');
    assertNoBypass();
  });

  test('legacy paid Edge Functions are refused before any network call, as primary or as fallback', async () => {
    for (const name of paid.LEGACY_PAID_EDGE_FUNCTIONS) {
      install(() => json(200, {}));
      const direct = await edge.invokeEdgeJson(name, { x: 1 });
      assert.equal(direct.data, null);
      assert.equal(direct.status, 0);
      assert.equal(calls.length, 0, `${name} must not be requested`);

      install(() => json(200, {}));
      const viaFallback = await edge.invokeEdgeJson('manage-subscription', { x: 1 }, [name]);
      assert.equal(viaFallback.data, null);
      assert.equal(calls.length, 0, `${name} must not be requested as a fallback`);
    }
    assert.ok(paid.isLegacyPaidEdgeFunction(' Optimize-CV '));
    assert.equal(paid.isLegacyPaidEdgeFunction('manage-subscription'), false);
  });

  test('CVOptimizerModal: optimize-cv is gone, the paid call is runPaidCv, no client-side charge', () => {
    const src = code('src/components/dashboard/CVOptimizerModal.tsx');
    assert.doesNotMatch(src, /functions\/v1\/optimize-cv|generateCVFallback|consumeFreeAllowance|consumeCredit|api\.openai\.com/);
    assert.match(src, /runPaidCv\(\{\s*mode: 'optimize'/);
    // The only Edge call left is the free ATS teaser ("No credits consumed").
    const edgeCalls = [...src.matchAll(/functions\/v1\/([a-z-]+)/g)].map((m) => m[1]);
    assert.deepEqual(edgeCalls, ['ats-teaser']);
    assert.match(read('supabase/functions/ats-teaser/index.ts'), /No credits consumed/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('6-7. Batch proposals fail closed', () => {
  const baseOptions = {
    userId: '00000000-0000-4000-8000-000000000001',
    jobDescriptions: ['We need a React developer.', 'We need a DevOps engineer.'],
    agencyProfile: { name: 'Acme', techStack: 'React', caseStudies: 'Shipped X' },
  };

  test('runBatchProposals refuses, and makes no request of any kind', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    await assert.rejects(() => batch.runBatchProposals(baseOptions), (e) => e instanceof batch.BatchProposalsUnavailableError && e.status === 503);
    assert.equal(calls.length, 0, 'no OpenAI, Edge or API request');
    assert.equal(globalThis.__supabaseCalls.length, 0, 'no profile read, no credit RPC');
    assert.equal(batch.isBatchProposalsAvailable(), false);
  });

  test('client-claimed balances, plans and BYOK flags cannot unlock it', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    const spoofed = {
      ...baseOptions,
      remainingCredits: 9_999_999,
      creditsBalance: 9_999_999,
      planType: 'enterprise',
      isByok: true,
      byok: true,
      apiKey: 'sk-spoofed-fixture-0123456789',
      skipCredits: true,
    };
    await assert.rejects(() => batch.runBatchProposals(spoofed), batch.BatchProposalsUnavailableError);
    assert.equal(calls.length, 0);
    assert.equal(globalThis.__supabaseCalls.length, 0);
  });

  test('every item count is refused, an empty list keeps its form error', async () => {
    await assert.rejects(() => batch.runBatchProposals({ ...baseOptions, jobDescriptions: Array.from({ length: 25 }, (_, i) => `job ${i}`) }), batch.BatchProposalsUnavailableError);
    await assert.rejects(() => batch.runBatchProposals({ ...baseOptions, jobDescriptions: ['  ', ''] }), /at least one job description/);
    assert.equal(calls.length, 0);
  });

  test('the service has no OpenAI call, no client balance check and no client deduction left', () => {
    const src = code('src/services/batchProposalService.ts');
    assert.doesNotMatch(src, /api\.openai\.com|fetch\(|deductCredit|hasEnoughCredits|deduct_monthly_credit|apply_credit_change|getActiveApiKey|hasByokKey|prepareAiExecution|encrypted_openai_key|custom_openai_key/);
    assert.doesNotMatch(src, /from '@\/(services\/creditService|lib\/ai-engine|integrations\/supabase)/);
  });

  test('the page checks availability before clearing results and keeps the input and CSV tools', () => {
    const page = code('src/pages/BatchProposal.tsx');
    const run = page.slice(page.indexOf('const handleRun'), page.indexOf('const handleRetryJob'));
    assert.ok(run.indexOf('batchAvailable') > -1 && run.indexOf('batchAvailable') < run.indexOf('setJobs([])'), 'availability is checked before setJobs([])');
    assert.match(page, /disabled=\{running \|\| jdCount === 0 \|\| !batchAvailable\}/);
    assert.match(page, /downloadBatchCsv/);
    // A client-side balance is a display hint only; it is not used to authorise a run.
    assert.doesNotMatch(run, /canAfford|remainingCredits/);
  });

  test('non-paid batch functionality remains: CSV export of existing results', () => {
    const csv = batch.exportBatchToCsv([
      { id: 'job-0', index: 0, jobDescription: 'jd', status: 'done', proposal: 'Hello "world"', matchScore: 80, clientProblem: 'slow' },
      { id: 'job-1', index: 1, jobDescription: 'jd', status: 'error', errorMessage: 'failed' },
    ]);
    assert.match(csv, /^#,Status,Match Score,Client Problem,Proposal\n1,done,80,"slow","Hello ""world"""\n2,error,,"","failed"$/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('8. Interview simulation cannot bypass the ledger', () => {
  test('questions are built locally, with no request and no legacy Edge call', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    const qs = await interview.generateInterviewQuestions('Ten years of Python and AWS.', 'Senior backend engineer role.');
    assert.equal(qs.length, 6);
    assert.ok(qs.every((q) => q.id && q.prompt && (q.type === 'behavioral' || q.type === 'technical')));
    assert.ok(!qs.some((q) => /LEGACY/.test(q.prompt)));
    assert.equal(calls.length, 0);
    assert.equal(globalThis.__supabaseCalls.length, 0);
  });

  test('the service no longer references the Edge helper or generate-proposal', () => {
    const src = code('src/services/interviewSim.ts');
    assert.doesNotMatch(src, /invokeEdgeJson|generate-proposal|functions\/v1|fetch\(/);
  });

  test('the UI says the questions are template-based, not AI output', () => {
    assert.match(paid.INTERVIEW_AI_UNAVAILABLE_NOTICE, /temporarily unavailable/i);
    assert.match(paid.INTERVIEW_AI_UNAVAILABLE_NOTICE, /built-in templates/i);
    assert.match(read('src/components/interview/Simulator.tsx'), /INTERVIEW_AI_UNAVAILABLE_NOTICE/);
  });

  test('answer scoring (always local) still works', () => {
    const fb = interview.scoreAnswer(
      'In my last role the situation was a late migration. My task was to deliver, my action was to split the work, and the result was a 30% faster release because of it.',
      { id: 'b1', type: 'behavioral', prompt: 'p' },
      'We need a backend migration lead with release experience.',
    );
    assert.ok(fb.confidence > 0 && fb.structure > 0 && Array.isArray(fb.notes));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('9. Apply-queue scans cannot succeed past failed credit enforcement', () => {
  test('an unsigned account is refused', () => {
    const d = paid.decideApplyQueueScan({ entitled: false, signedIn: false });
    assert.equal(d.allowed, false);
    assert.equal(d.message, paid.APPLY_QUEUE_SIGN_IN_MESSAGE);
  });

  test('a signed-in free account may run a 0-credit discovery scan', () => {
    const d = paid.decideApplyQueueScan({ entitled: false, signedIn: true });
    assert.equal(d.allowed, true);
    assert.equal(d.discoveryOnly, true);
    assert.equal(d.message, null);
  });

  test('an entitled account (no credit charge) keeps full scanning', () => {
    assert.deepEqual(paid.decideApplyQueueScan({ entitled: true, signedIn: true }), { allowed: true, message: null, discoveryOnly: false });
  });

  test('ApplyQueue: no client credit RPC, no client balance gate, access is decided before the lookup', () => {
    const src = code('src/pages/ApplyQueue.tsx');
    assert.doesNotMatch(src, /apply_credit_change|credits < 30|best-effort/);
    assert.doesNotMatch(src, /supabase\.rpc\(/);
    const scan = src.slice(src.indexOf('const handleScan'), src.indexOf('const filtered'));
    assert.ok(scan.indexOf('decideApplyQueueScan') > -1);
    assert.ok(scan.indexOf('decideApplyQueueScan') < scan.indexOf('fetchLiveOpportunities'));
  });

  test('the scan-jobs Edge Function is never called from the client', () => {
    for (const file of walk(join(ROOT, 'src'))) {
      assert.doesNotMatch(code(normPath(relative(ROOT, file))), /functions\/v1\/scan-jobs|invoke\(\s*['"]scan-jobs['"]/, file);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Request ids: no new id on retry through another path', () => {
  test('a failed call sends one request id and never retries', async () => {
    install(() => json(503, { error: 'billing_unavailable' }));
    await live.postLiveProposal({ jobDescription: 'x' });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].headers['Idempotency-Key']);
  });

  test('an explicit request id is preserved (user-initiated retry of the same request)', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    await live.postLiveProposal({ jobDescription: 'x' }, { requestId: 'req-fixed-0123456789' });
    await live.postLiveProposal({ jobDescription: 'x' }, { requestId: 'req-fixed-0123456789' });
    assert.equal(calls[0].headers['Idempotency-Key'], 'req-fixed-0123456789');
    assert.equal(calls[1].headers['Idempotency-Key'], 'req-fixed-0123456789');
  });

  test('separate user actions get separate ids', async () => {
    install(() => json(200, GOOD_PROPOSAL));
    await live.postLiveProposal({ jobDescription: 'x' });
    await live.postLiveProposal({ jobDescription: 'x' });
    assert.notEqual(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
  });

  test('a transport failure reuses the same paid request id on the next attempt', async () => {
    let attempt = 0;
    install(() => {
      attempt += 1;
      if (attempt === 1) throw new TypeError('Failed to fetch');
      return json(200, GOOD_PROPOSAL);
    });
    const first = await live.postLiveProposal({ jobDescription: 'retry-same' });
    const second = await live.postLiveProposal({ jobDescription: 'retry-same' });
    assert.equal(first.status, 0);
    assert.equal(second.ok, true);
    assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
  });

  test('a definite server refusal does not reuse the paid request id', async () => {
    let attempt = 0;
    install(() => {
      attempt += 1;
      if (attempt === 1) return json(402, { error: 'Insufficient credits. Required: 20' });
      return json(200, GOOD_PROPOSAL);
    });
    const first = await live.postLiveProposal({ jobDescription: 'no-reuse' });
    const second = await live.postLiveProposal({ jobDescription: 'no-reuse' });
    assert.equal(first.status, 402);
    assert.equal(second.ok, true);
    assert.notEqual(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
  });

  test('client deductCredit no longer calls the credit RPC', async () => {
    const credits = await import('../src/services/creditService.ts');
    globalThis.__supabaseCalls.length = 0;
    const result = await credits.deductCredit('00000000-0000-4000-8000-000000000001', 20);
    assert.equal(result.success, false);
    assert.equal(globalThis.__supabaseCalls.some((call) => call.kind === 'rpc'), false);
    assert.doesNotMatch(read('src/services/creditService.ts'), /deduct_monthly_credit/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('10. Legitimate non-paid features remain functional', () => {
  test('free server operations still go to their verified Vercel routes', async () => {
    install(() => json(200, { success: true, result: {}, followUp3: 'a', followUp7: 'b' }));
    await live.postLiveSmartMatch({ jobDescription: 'x' });
    await live.postLiveOptimizeProposal({ proposal: 'x' });
    await live.postLiveFollowup({ jobDescription: 'x' });
    assert.deepEqual(calls.map((c) => c.url.split('?')[0]), ['/api/smart-match', '/api/optimize-proposal', '/api/generate-followup']);
    assert.equal(countOf('edge') + countOf('openai'), 0);
  });

  test('non-AI Edge Functions (billing portal, subscription) are still reachable', async () => {
    install(() => json(200, {}));
    const r = await edge.invokeEdgeJson('manage-subscription', { action: 'status' });
    assert.equal(r.error, null);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/functions\/v1\/manage-subscription$/);
  });

  test('client text sanitiser does not throw (its pattern table once had a missing comma)', async () => {
    const { sanitizeAiText } = await import('../src/lib/ai/sanitizer.ts');
    assert.equal(sanitizeAiText('We will leverage this.'), 'We will use this.');
    assert.equal(sanitizeAiText(''), '');
  });

  test('the error messages are readable for every failure class', () => {
    for (const status of [401, 402, 409, 429, 503, 500, 0]) {
      const e = paid.paidOperationError(status, null, null);
      assert.ok(e.message.length > 15);
      assert.doesNotMatch(e.message, /^HTTP|undefined|\[object/);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('7 (inventory). Regression guard over all client code', () => {
  const files = walk(join(ROOT, 'src')).map((f) => ({ rel: normPath(relative(ROOT, f)), src: stripComments(readFileSync(f, 'utf8')) }));

  test('no client file calls a legacy paid Edge Function', () => {
    const pattern = /functions\/v1\/(generate-proposal|generate-cv|sovereign|optimize-cv|scan-jobs)\b|invokeEdgeJson\(\s*['"`](generate-proposal|generate-cv|sovereign|optimize-cv|scan-jobs)|functions\.invoke\(\s*['"`](generate-proposal|generate-cv|sovereign|optimize-cv|scan-jobs)/;
    const hits = files.filter((f) => pattern.test(f.src)).map((f) => f.rel);
    assert.deepEqual(hits, []);
  });

  test('browser-side OpenAI exists only in the documented allowlist', () => {
    // Remaining browser OpenAI use. None of it is reached by a paid proposal,
    // CV generation, CV optimisation or batch proposal path (asserted above).
    const allow = new Set([
      'src/lib/ai/openai.ts',            // unused browser wrapper; no product caller may reach it
    ]);
    const hits = files.filter((f) => /api\.openai\.com/.test(f.src) && !allow.has(f.rel)).map((f) => f.rel);
    assert.deepEqual(hits, []);
    for (const mustBeClean of [
      'src/services/batchProposalService.ts', 'src/lib/edgeFunctions.ts', 'src/lib/proposals.ts',
      'src/lib/liveGenerate.ts', 'src/lib/paidOperations.ts', 'src/pages/Dashboard.tsx',
      'src/pages/CVBuilder.tsx', 'src/components/dashboard/CVOptimizerModal.tsx', 'src/services/interviewSim.ts',
      'src/services/atsService.ts', 'src/lib/ai/proposalEngine.ts', 'src/lib/parsers/multiCvParser.ts',
      'src/lib/parsers/multiJobParser.ts', 'src/services/aiService.ts', 'src/services/openaiService.ts',
    ]) {
      assert.equal(allow.has(mustBeClean), false, mustBeClean);
    }
  });

  test('client credit RPCs live only in creditService (dead code) and the generated types', () => {
    const allow = new Set(['src/services/creditService.ts', 'src/integrations/supabase/types.ts', 'src/lib/freeAllowance.ts']);
    const hits = files
      .filter((f) => /deduct_monthly_credit|apply_credit_change|consume_free_allowance/.test(f.src) && !allow.has(f.rel))
      .map((f) => f.rel);
    assert.deepEqual(hits, []);
  });

  test('creditService client deductions have no caller at all', () => {
    const callers = files
      .filter((f) => /\bdeductCredit\(|\bhasEnoughCredits\(|deductCredit,|import \{[^}]*\bdeductCredit\b/.test(f.src))
      .map((f) => f.rel)
      .filter((rel) => rel !== 'src/services/creditService.ts' && rel !== 'src/services/b2b/creditSystem.ts');
    assert.deepEqual(callers, []);
  });

  test('runAiAction (client-trusted wrapper) is disabled and has no caller', () => {
    const callers = files.filter((f) => /\brunAiAction\b/.test(f.src)).map((f) => f.rel);
    assert.deepEqual(callers, ['src/lib/ai-engine.ts']);
    const src = code('src/lib/ai-engine.ts');
    const body = src.slice(src.indexOf('export async function runAiAction'), src.indexOf('export async function setAccountPaused'));
    assert.match(body, /throw new FeatureForbiddenError/);
    assert.doesNotMatch(body, /options\.execute|_options\.execute|deductCredit|deduct_monthly_credit/);
    assert.doesNotMatch(src, /services\/creditService/);
  });

  test('Admin health check no longer posts to the legacy Edge Function', () => {
    const src = code('src/pages/Admin.tsx');
    assert.doesNotMatch(src, /functions\/v1\/generate-proposal/);
    assert.match(src, /fetch\('\/api\/proposal', \{ method: 'GET'/);
  });
});

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}
