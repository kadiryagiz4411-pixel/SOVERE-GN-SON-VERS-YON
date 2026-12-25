import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const { classifyAiFailure, aiFailureResponse } = await import('../server/_lib/aiFailure.ts');
const { matchBand } = await import('../server/_lib/matchScore.ts');
const edgeTone = await import('../supabase/functions/_shared/aiTone.ts');

test('provider failures are classified so the client can tell retryable from hard errors', () => {
  assert.deepEqual(classifyAiFailure(Object.assign(new Error('x'), { name: 'TimeoutError' })), { status: 504, code: 'ai_timeout' });
  assert.deepEqual(classifyAiFailure(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), { status: 504, code: 'ai_timeout' });
  assert.deepEqual(classifyAiFailure(new Error('OpenAI API error: 429 Too Many Requests')), { status: 503, code: 'ai_rate_limited' });
  assert.deepEqual(classifyAiFailure(new Error('OpenAI API error: 500 Internal Server Error')), { status: 500, code: 'ai_error' });
  assert.deepEqual(classifyAiFailure(null), { status: 500, code: 'ai_error' });
});

test('an AI failure response never leaks provider details and marks retryability', async () => {
  const rate = aiFailureResponse(new Error('OpenAI API error: 429 sk-secret-detail'));
  assert.equal(rate.status, 503);
  assert.equal(rate.headers.get('Retry-After'), '30');
  const body = await rate.json();
  assert.equal(body.success, false);
  assert.equal(body.code, 'ai_rate_limited');
  assert.equal(body.retryable, true);
  assert.ok(!JSON.stringify(body).includes('sk-secret'));
  const hard = await aiFailureResponse(new Error('boom')).json();
  assert.equal(hard.retryable, false);
});

test('prompts forbid fabricated proof and any promised outcome (server, Edge and shared copies)', () => {
  for (const rel of ['server/_lib/tone.ts', 'supabase/functions/_shared/aiTone.ts', 'src/lib/ai/humanVoice.ts']) {
    const src = read(rel);
    assert.ok(!/One raw example of a similar mess you already cleaned up/.test(src), `${rel} still asks the model to invent a past project`);
    assert.ok(/Use ONLY facts present in the candidate profile/.test(src), `${rel} must restrict PROOF to the supplied profile`);
    assert.ok(/Never invent employers, tools, metrics, or dates/.test(src), `${rel} lost the no-invention rule`);
    assert.ok(/Never promise or imply a guaranteed outcome/.test(src), `${rel} must forbid guaranteed-outcome language`);
  }
});

test('match bands describe keyword fit, not a probability of being accepted', () => {
  for (const score of [0, 30, 50, 70, 95]) assert.ok(!/probab/i.test(matchBand(score)));
  assert.ok(!/High Probability/.test(read('public/extension/sidepanel.js')));
  assert.ok(!/High Probability/.test(read('src/lib/matchScore.ts')));
});

test('no UI promises a hiring outcome, a guaranteed ATS score or an ATS bypass', () => {
  const files = [
    'src/components/GuaranteeBadge.tsx',
    'src/components/ResumeArmorPanel.tsx',
    'public/extension/sidepanel.html',
    'src/components/entitlements/UpgradeModal.tsx',
    'src/components/FeatureUpgradeModal.tsx',
  ];
  const banned = /ATS Bypass|80%\+ ATS|ATS Score Guaranteed|Interview Guarantee|Credit Back Promise|30-Day (Guarantee|Credit)|Pay once, use forever|78% (higher|better)/i;
  for (const rel of files) assert.ok(!banned.test(read(rel)), `${rel} contains a misleading guarantee or statistic`);
  assert.ok(!fs.existsSync(path.join(root, 'src/components/UpgradeModal.tsx')), 'the dead lifetime-pricing modal must stay deleted');
  assert.match(read('src/components/GuaranteeBadge.tsx'), /Refunds follow the Refund Policy/);
  assert.match(read('src/components/GuaranteeBadge.tsx'), /no interview,\s+offer or hiring outcome is guaranteed/);
});

test('Smart Match labels scores as estimates and shows the non-AI notice', () => {
  const panel = read('src/components/dashboard/SmartMatchPanel.tsx');
  assert.ok(!/platformAcceptance: 'Platform Acceptance Rates'/.test(panel));
  assert.ok((panel.match(/estimateNote:/g) || []).length >= 4, 'every language needs the estimate note');
  assert.match(panel, /result\.aiGenerated === false && result\.notice/);
  assert.match(panel, /AI-generated, not real listings/);
});

test('the proposal route never shows unparsed model JSON as the proposal', () => {
  const src = read('server/proposal.ts');
  assert.match(src, /unparsedJson/);
  assert.match(src, /aiFailureResponse\(error\)/);
});
test('the Edge tone stripper keeps every rule intact (a missing comma once turned one into an index expression)', () => {
  const out = edgeTone.stripAiTone('This game-changer will navigate the market and leverage synergy.');
  assert.match(out, /real improvement/);
  assert.ok(!/game[- ]changer/i.test(out));
  assert.ok(!/leverag/i.test(out));
});