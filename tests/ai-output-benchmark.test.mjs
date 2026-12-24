import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CASES = [
  {
    id: 'entry-level',
    cv: 'Junior support specialist. Answered customer tickets and documented fixes.',
    job: 'Entry-level support role. Clear writing and ticket handling.',
  },
  {
    id: 'experienced',
    cv: 'Backend engineer. Built Python APIs and PostgreSQL services for internal tools.',
    job: 'Python backend engineer with API and PostgreSQL experience.',
  },
  {
    id: 'senior',
    cv: 'Senior frontend lead. Led a React and TypeScript design system.',
    job: 'Senior React engineer. TypeScript and mentoring.',
  },
  {
    id: 'career-transition',
    cv: 'Teacher moving into instructional design. Wrote lesson plans and trained staff.',
    job: 'Instructional designer. Curriculum writing and facilitation.',
  },
  {
    id: 'freelancer',
    cv: 'Freelance copywriter for Shopify stores. Product pages and email sequences.',
    job: 'Shopify copywriter. Product descriptions and email.',
  },
  {
    id: 'corporate',
    cv: 'Operations analyst. Built Excel reports for a finance team.',
    job: 'Corporate analyst. Excel reporting and stakeholder updates.',
  },
  {
    id: 'sparse',
    cv: 'Helped with office tasks.',
    job: 'Office coordinator. Scheduling and documents.',
  },
  {
    id: 'detailed',
    cv: 'Product manager. Wrote specs, ran discovery interviews, and shipped a billing workflow with engineering.',
    job: 'Product manager. Discovery, specs, and cross-functional delivery.',
  },
  {
    id: 'multilingual',
    cv: 'Musteriken hizmetleri. Turkce ve Ingilizce destek verdi.',
    job: 'Bilingual customer support in Turkish and English.',
  },
  {
    id: 'conflicting',
    cv: 'Junior designer. Figma layouts for a small studio.',
    job: 'Senior backend architect. Kubernetes and Go. No design work.',
  },
  {
    id: 'missing-info',
    cv: 'Software developer.',
    job: 'Need dates, employers, and quantified results.',
  },
  {
    id: 'unsupported-claim',
    cv: 'I increased revenue by 400% at a company I never name.',
    job: 'Sales lead with verified revenue results.',
  },
];

test('CV and proposal prompts forbid invented credentials across generation paths', () => {
  const cvRoute = read('server/generate-cv.ts');
  assert.match(cvRoute, /Do not invent employers, dates, qualifications, or metrics/);
  assert.match(cvRoute, /omit it instead of inventing it/);
  assert.match(cvRoute, /finalizeGeneratedCv/);
  assert.match(cvRoute, /finishReason === 'length'/);
  assert.match(read('server/_lib/tone.ts'), /Never fill a missing section with a placeholder/);
  assert.match(read('server/proposal.ts'), /finishReason === 'length'/);
  assert.match(read('server/_lib/tone.ts'), /Never invent employers, tools, metrics, or dates/);
  assert.match(read('server/_lib/tone.ts'), /The plan comes before the close/);
  assert.match(read('server/_lib/tone.ts'), /slips through the cracks/);
});

test('Smart Match no longer invents platform acceptance or company values', () => {
  const src = read('server/_lib/smartMatch.ts');
  assert.doesNotMatch(src, /companyValues: \['clear communication'/);
  assert.doesNotMatch(src, /matchScore \* 0\.4/);
  assert.match(src, /Platform acceptance is not estimated/);
  assert.match(read('src/components/dashboard/SmartMatchPanel.tsx'), /platformFitNote/);
  assert.match(read('src/components/dashboard/SmartMatchPanel.tsx'), /onboardingRequired \? t\.incompleteScore/);
  assert.match(read('src/hooks/useSmartMatch.ts'), /onboardingRequired: rec\.onboardingRequired === true/);
  assert.match(read('server/_lib/smartMatch.ts'), /scored\.complete/);
  assert.doesNotMatch(read('server/_lib/smartMatch.ts'), /Lead with one result, not a tool list/);
});

test('proposal optimization uses a deterministic advisory score', () => {
  const src = read('server/_lib/optimizeProposal.ts');
  assert.doesNotMatch(src, /: 58/);
  assert.match(src, /parsed\.score = scored\.matchScore/);
});

test('synthetic benchmark cases stay factual source text, not scored hiring outcomes', () => {
  assert.equal(CASES.length, 12);
  for (const item of CASES) {
    assert.ok(item.cv.length > 10, item.id);
    assert.ok(item.job.length > 10, item.id);
    assert.doesNotMatch(item.job, /guaranteed hire|will be accepted/i);
  }
});
