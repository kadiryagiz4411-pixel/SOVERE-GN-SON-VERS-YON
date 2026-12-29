import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createJobAnalyzeHandler } from '../server/jobs/analyze.ts';

const read = (path) => readFileSync(path, 'utf8');

const SAMPLE_CV = `Alex Morgan
Berlin, Germany
PROFESSIONAL SUMMARY
Full-Stack Software Engineer with 6 years of experience shipping web applications using React, TypeScript, Node.js, and PostgreSQL.
EXPERIENCE
Senior Software Engineer — Northstar Labs (2022 - Present)
- Designed and maintained TypeScript and React customer portals.
SKILLS
TypeScript, React, Node.js, PostgreSQL, Docker`;

test('public CV matcher reuses the job analysis API and does not add a second AI backend', () => {
  const page = read('src/pages/CvJobMatch.tsx');
  assert.match(page, /analyzeJobListing/);
  assert.doesNotMatch(page, /openai|OpenAI|smartMatch/i);
  assert.match(page, /Supported/);
  assert.match(page, /Partially supported/);
  assert.match(page, /Not found/);
  assert.match(page, /Unclear/);
  assert.match(page, /not a hiring probability/);
  assert.match(page, /cv_job_match_started/);
  assert.doesNotMatch(page, /trackEvent\([^)]*cvText/);
  assert.doesNotMatch(page, /cv_text|resume_text|job_description/);
  assert.match(read('src/App.tsx'), /path="\/cv-job-match"/);
  assert.match(read('public/sitemap.xml'), /https:\/\/sovereignapp\.pro\/cv-job-match/);
  assert.match(read('src/prerender/entry.tsx'), /path: '\/cv-job-match'/);
  assert.match(read('src/pages/ToolsDirectory.tsx'), /\/cv-job-match/);
  assert.match(read('src/lib/analytics.ts'), /cv_job_match_started/);
  assert.match(read('src/lib/analytics.ts'), /'\/cv-job-match'/);
});

test('guest CV comparison returns requirement evidence and the advisory disclaimer', async () => {
  const handler = createJobAnalyzeHandler({
    authenticateRequest: async () => ({ kind: 'guest' }),
    checkRateLimit: () => ({ allowed: true }),
  });
  const res = await handler(new Request('https://sovereignapp.pro/api/jobs/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mode: 'manual',
      workflow: 'cv',
      jobDescription: 'Senior engineer. Requirements: TypeScript, React, Node.js, PostgreSQL, AWS, and Kubernetes. Build APIs and review designs.',
      cvText: SAMPLE_CV,
    }),
  }));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.success, true);
  assert.match(json.cvComparison.fitDisclaimer, /not a hiring probability/i);
  assert.ok(json.cvComparison.requirementEvidence.some((row) => row.status === 'supported'));
  assert.ok(json.cvComparison.requirementEvidence.some((row) => row.status === 'not_found' && /AWS|Kubernetes/i.test(row.requirement)));
  const supported = json.cvComparison.requirementEvidence.find((row) => row.status === 'supported' && row.excerpt);
  if (supported) assert.ok(SAMPLE_CV.includes(supported.excerpt) || SAMPLE_CV.split('\n').some((line) => line.includes(supported.excerpt)));
});

test('short CV text does not invent a comparison, and rate limits still apply', async () => {
  const open = createJobAnalyzeHandler({
    authenticateRequest: async () => ({ kind: 'guest' }),
    checkRateLimit: () => ({ allowed: true }),
  });
  const short = await open(new Request('https://sovereignapp.pro/api/jobs/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mode: 'manual',
      workflow: 'cv',
      jobDescription: 'Senior engineer. Requirements: TypeScript, React, Node.js, and PostgreSQL for API work.',
      cvText: 'too short',
    }),
  }));
  assert.equal(short.status, 200);
  const shortJson = await short.json();
  assert.equal(shortJson.cvComparison, null);

  const limited = createJobAnalyzeHandler({
    authenticateRequest: async () => ({ kind: 'guest' }),
    checkRateLimit: () => ({ allowed: false, retryAfterSec: 30 }),
  });
  const blocked = await limited(new Request('https://sovereignapp.pro/api/jobs/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mode: 'manual',
      workflow: 'cv',
      jobDescription: 'Senior engineer. Requirements: TypeScript, React, Node.js, and PostgreSQL for API work.',
      cvText: SAMPLE_CV,
    }),
  }));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '30');
});

test('invalid bearer tokens are not treated as guests on the matcher API', async () => {
  const handler = createJobAnalyzeHandler({
    authenticateRequest: async () => ({ kind: 'invalid' }),
    checkRateLimit: () => ({ allowed: true }),
  });
  const res = await handler(new Request('https://sovereignapp.pro/api/jobs/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer invalid' },
    body: JSON.stringify({
      mode: 'manual',
      workflow: 'cv',
      jobDescription: 'Senior engineer. Requirements: TypeScript, React, Node.js, and PostgreSQL for API work.',
      cvText: SAMPLE_CV,
    }),
  }));
  assert.equal(res.status, 401);
});
