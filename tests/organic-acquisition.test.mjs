import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import { ACQUISITION_PAGES } from '../src/lib/acquisitionContent.ts';
import { isKnownAppPath, notFoundHtml } from '../src/lib/appRoutes.ts';
import { reviewGig, validateGigInput } from '../src/lib/gigReview.ts';
import { reviewProposal, validateProposalInput } from '../src/lib/proposalReview.ts';
import { sanitizeAnalyticsParams } from '../src/lib/analytics.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const NEW_ROUTES = [
  '/freelance-jobs',
  '/upwork-proposal-guide',
  '/upwork-proposal-checker',
  '/proposal-checker',
  '/fiverr-gig-optimizer',
  '/fiverr-gig-description-guide',
  '/freelance-application-tracker',
  '/freelance-job-application-guide',
];

describe('organic acquisition routes and metadata', () => {
  test('each acquisition page has a distinct path, title, description, and H1', () => {
    const paths = ACQUISITION_PAGES.map((page) => page.path);
    const titles = ACQUISITION_PAGES.map((page) => page.title);
    const descriptions = ACQUISITION_PAGES.map((page) => page.description);
    const headings = ACQUISITION_PAGES.map((page) => page.h1);
    assert.deepEqual(paths, NEW_ROUTES);
    assert.equal(new Set(titles).size, titles.length);
    assert.equal(new Set(descriptions).size, descriptions.length);
    assert.equal(new Set(headings).size, headings.length);
    for (const page of ACQUISITION_PAGES) {
      assert.ok(page.intro.join(' ').length > 180, page.path);
      assert.ok(page.faqs.length >= 2, page.path);
      assert.ok(page.links.length >= 2, page.path);
      assert.match(page.primaryCta.to, /^(\/|#)/);
      if (page.path.includes('upwork') || page.path.includes('fiverr')) {
        assert.match(page.disclaimer || '', /not affiliated/i);
      }
    }
  });

  test('routes, canonicals, and prerender entries exist for the new pages', () => {
    const app = read('src/App.tsx');
    const prerender = read('src/prerender/entry.tsx');
    const sitemap = read('public/sitemap.xml');
    for (const path of NEW_ROUTES) {
      assert.match(app, new RegExp(`path="${path}"`));
      assert.equal(isKnownAppPath(path), true);
      assert.match(sitemap, new RegExp(`https://sovereignapp\\.pro${path}`));
    }
    assert.match(prerender, /ACQUISITION_PAGES/);
    assert.match(read('src/pages/AcquisitionPage.tsx'), /canonical=\{\`\$\{APP_DOMAIN\}\$\{page\.path\}\`\}/);
    assert.doesNotMatch(sitemap, /upwork-proposal\/|fiverr-proposal\/|\/proposal\/|\/resume\//);
  });

  test('proposal checker is no longer an alias of the match checker', () => {
    assert.match(read('src/App.tsx'), /path="\/proposal-checker" element=\{<AcquisitionPage \/>\}/);
    assert.doesNotMatch(read('src/pages/FitScoreChecker.tsx'), /Upwork Proposal/);
    assert.match(read('src/pages/FitScoreChecker.tsx'), /canonical=\{\`\$\{APP_DOMAIN\}\/fit-score\`\}/);
    assert.match(read('src/pages/ToolsDirectory.tsx'), /\/proposal-checker/);
    assert.match(read('src/pages/ToolsDirectory.tsx'), /\/fiverr-gig-optimizer/);
  });

  test('unknown paths are real 404s and known app paths stay reachable', () => {
    assert.equal(isKnownAppPath('/this-page-should-404'), false);
    assert.equal(isKnownAppPath('/dashboard'), true);
    assert.equal(isKnownAppPath('/auth/callback'), true);
    assert.equal(isKnownAppPath('/ats-resume-checker/software-engineer'), true);
    const html = notFoundHtml();
    assert.match(html, /noindex, follow/);
    assert.match(html, /Page not found/);
    assert.doesNotMatch(html, /AggregateRating|JobPosting|FAQPage/);
    assert.match(read('middleware.ts'), /status: 404/);
  });

  test('acquisition markup does not invent ratings, jobs, or FAQ rich-result schema', () => {
    const page = read('src/pages/AcquisitionPage.tsx');
    const content = read('src/lib/acquisitionContent.ts');
    assert.doesNotMatch(page, /AggregateRating|FAQPage|JobPosting/);
    assert.doesNotMatch(content, /AggregateRating|guaranteed ranking|hiring probability of/i);
    assert.match(content, /Illustrative example/);
    assert.match(content, /not a hiring probability/);
  });
});

describe('proposal checker validation and review', () => {
  const draft = 'Dear hiring manager, I am excited to apply. I am a passionate team player with extensive experience. I guarantee I am the best fit.';
  const job = 'We need a React dashboard and weekly progress notes. Node.js experience is required for the billing webhook.';

  test('empty, short, oversized, and malformed proposals are rejected', () => {
    assert.equal(validateProposalInput('').ok, false);
    assert.equal(validateProposalInput('Too short').ok, false);
    assert.equal(validateProposalInput(`${'word '.repeat(30)}\u0000hidden text that is long enough to review`).ok, false);
    assert.equal(validateProposalInput('A'.repeat(8001)).ok, false);
    assert.equal(validateProposalInput(draft, 'short').ok, false);
    assert.equal(validateProposalInput(draft, 'J'.repeat(8001)).ok, false);
  });

  test('a generic draft produces structured issues and a revised draft without invented claims', () => {
    const review = reviewProposal(draft, job);
    const ids = review.issues.map((issue) => issue.id);
    assert.ok(ids.includes('weak_opening'));
    assert.ok(ids.includes('generic_wording'));
    assert.ok(ids.includes('missing_requirements'));
    assert.ok(ids.includes('unsupported_claims'));
    assert.ok(review.improvements.length > 0);
    assert.equal(review.revisedDraft.includes('guarantee'), true);
    assert.doesNotMatch(review.revisedDraft, /five years|Fortune 500|increased revenue/i);
    assert.match(review.notes.join(' '), /does not add skills/);
  });

  test('a specific draft without a job brief does not invent missing requirements', () => {
    const specific = 'I will rebuild the React dashboard and send weekly progress notes. I maintained a similar dashboard for a previous client and can start with the billing webhook questions.';
    const review = reviewProposal(specific);
    assert.equal(review.missingRequirements.length, 0);
    assert.match(review.notes.join(' '), /missing requirements were not checked/);
  });
});

describe('gig optimizer validation and review', () => {
  test('empty, oversized, and malformed gig input is rejected', () => {
    assert.equal(validateGigInput({}).ok, false);
    assert.equal(validateGigInput({
      title: 'I will design a logo',
      description: 'short',
      category: 'logo design',
      audience: 'startups',
    }).ok, false);
    assert.equal(validateGigInput({
      title: 'T'.repeat(121),
      description: 'I will design a clear logo for a small shop and send the files you need.',
      category: 'logo design',
      audience: 'shops',
    }).ok, false);
    assert.equal(validateGigInput({
      title: 'I will design a logo',
      description: `I will design a clear logo for a small shop.\u0000 ${'More detail about the files. '.repeat(4)}`,
      category: 'logo design',
      audience: 'shops',
    }).ok, false);
  });

  test('a vague gig gets structured feedback and a suggestion built from the seller text', () => {
    const review = reviewGig({
      title: 'I will help with design',
      description: 'I do good work and I am passionate about helping clients with their projects every day.',
      category: 'logo design',
      audience: 'coffee shops',
      keywords: 'logo design, brand kit',
    });
    assert.ok(review.issues.length > 0);
    assert.ok(review.improvements.length > 0);
    assert.match(review.suggestedTitle, /design/i);
    assert.match(review.suggestedDescription, /coffee shops/);
    assert.match(review.notes.join(' '), /does not predict ranking/);
    assert.doesNotMatch(review.suggestedDescription, /3-day delivery|unlimited revisions/i);
  });
});

describe('privacy, credits, and internal links', () => {
  test('analytics sanitizer drops proposal and job text fields', () => {
    const clean = sanitizeAnalyticsParams({
      tool: 'proposal_checker',
      proposal_text: 'Dear client, here is my private draft.',
      job_description: 'Secret hiring brief',
      issue_count: 2,
    });
    assert.equal(clean.tool, 'proposal_checker');
    assert.equal(clean.issue_count, 2);
    assert.equal(clean.proposal_text, undefined);
    assert.equal(clean.job_description, undefined);
  });

  test('free tools do not call generation APIs or credit endpoints', () => {
    const files = [
      'src/lib/proposalReview.ts',
      'src/lib/gigReview.ts',
      'src/components/tools/ProposalReviewTool.tsx',
      'src/components/tools/GigOptimizerTool.tsx',
    ].map(read).join('\n');
    assert.doesNotMatch(files, /\/api\/proposal|\/api\/generate-cv|openai|fetch\(/i);
    assert.match(read('src/lib/analytics.ts'), /seo_landing_view/);
    assert.match(read('src/lib/analytics.ts'), /first_product_action/);
    assert.match(read('src/components/tools/ProposalReviewTool.tsx'), /free_tool_started/);
    assert.match(read('src/components/tools/GigOptimizerTool.tsx'), /free_tool_completed/);
  });

  test('acquisition pages link only to known internal routes', () => {
    for (const page of ACQUISITION_PAGES) {
      for (const link of page.links) assert.equal(isKnownAppPath(link.to), true, link.to);
      if (page.primaryCta.to.startsWith('/') && !page.primaryCta.to.startsWith('/auth')) {
        assert.equal(isKnownAppPath(page.primaryCta.to.split('?')[0]), true, page.primaryCta.to);
      }
    }
  });
});
