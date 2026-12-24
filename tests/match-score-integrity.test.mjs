import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await import('../server/_lib/matchScore.ts');
const client = await import('../src/lib/matchScore.ts');
const { evaluateFitScore } = await import('../src/lib/fitScore.ts');

test('client and server match scoring stay identical', () => {
  const left = fs.readFileSync(path.join(root, 'src/lib/matchScore.ts'), 'utf8');
  const right = fs.readFileSync(path.join(root, 'server/_lib/matchScore.ts'), 'utf8');
  assert.equal(left, right);
});

test('ambiguous catalog words are not treated as skills without a skill phrase', () => {
  assert.equal(server.extractRequiredSkills('Please go to the office and review the rest of the brief.').includes('go'), false);
  assert.equal(server.extractRequiredSkills('Please go to the office and review the rest of the brief.').includes('rest'), false);
  assert.equal(server.extractRequiredSkills('Hiring a Go developer with REST API experience').includes('go'), true);
  assert.equal(server.extractRequiredSkills('Hiring a Go developer with REST API experience').includes('rest'), true);
});

test('short skill names do not match unrelated words', () => {
  assert.equal(server.textContainsSkill('we are building a rapid email platform', 'ui'), false);
  assert.equal(server.textContainsSkill('google ads campaign', 'go'), false);
  assert.equal(server.textContainsSkill('said the team shipped', 'ai'), false);
  assert.equal(server.textContainsSkill('UI design for the dashboard', 'ui'), true);
  assert.equal(client.textContainsSkill('React and TypeScript', 'react'), true);
});

test('an incomplete profile does not receive a match estimate', () => {
  assert.equal(server.isOnboardingComplete({ skills: [] }), false);
  assert.equal(server.isOnboardingComplete({ skills: ['React'] }), false);
  const scored = server.scoreOpportunity({ skills: ['React'] }, 'React developer', 'Need React and TypeScript');
  assert.equal(scored.complete, false);
  assert.equal(scored.matchScore, 0);
  assert.match(scored.message || '', /at least two skills/);
});

test('document comparison scores listed draft skills without inventing profile tags', () => {
  const scored = server.scoreOpportunity(
    { skills: ['react', 'typescript'] },
    'React role',
    'Need a React and TypeScript engineer',
    '',
    ['react', 'typescript'],
    { documentComparison: true },
  );
  assert.equal(scored.complete, true);
  assert.ok(scored.matchedSkills.includes('react'));
  assert.ok(scored.matchScore > 0);
});

test('short skill names in a draft do not inflate a mismatch fit estimate', () => {
  const result = evaluateFitScore(
    'We are building a rapid email platform for a Google Ads campaign. The team said they shipped last quarter. Need someone to write campaign copy.',
    'I design UI for dashboards and write product documentation. I have not worked on email platforms, ads, or campaign copy.',
  );
  assert.equal(result.matched.includes('ui'), false);
  assert.ok(result.score < 50);
  assert.equal(result.panic, true);
});

test('non-technical drafts are scored by shared work terms, not only a software skill catalog', () => {
  const result = evaluateFitScore(
    'Need a support writer to answer customer tickets, document fixes, and send clear status updates. The work is remote and ticket-based. No coding is required.',
    'I write customer support replies, document product fixes, and send clear status updates for remote ticket-based teams. I do not write code.',
  );
  assert.ok(result.keyword > 20, `keyword overlap stayed too low: ${result.keyword}`);
  assert.ok(result.score > 20, `fit estimate stayed too low: ${result.score}`);
  assert.match(result.warning, /Advisory fit estimate/);
});

test('trailing periods and generic work words do not become required terms', () => {
  const terms = server.distinctiveDocumentTerms('Need TypeScript. Experience with React dashboards.');
  assert.equal(terms.includes('typescript.'), false);
  assert.equal(terms.includes('typescript'), true);
  assert.equal(terms.includes('experience'), false);
});

test('the public fit checker explains an advisory estimate', () => {
  const result = evaluateFitScore(
    'We need a React and TypeScript engineer to rebuild our customer dashboard. The work includes API integration and accessible forms.',
    'I build React and TypeScript dashboards. Recent work covered API integration and accessible forms for a customer portal.',
  );
  assert.ok(result.score > 0);
  assert.match(result.warning, /Advisory fit estimate/);
  assert.match(result.summary, /not a prediction|usable overlap/i);
});
