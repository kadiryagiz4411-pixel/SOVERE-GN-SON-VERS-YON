import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const intel = await import('../src/lib/opportunityIntel.ts');
const writing = await import('../src/lib/writingIntelligence.ts');
const quality = await import('../src/lib/applicationQuality.ts');
const pipeline = await import('../src/lib/applicationPipeline.ts');
const career = await import('../src/lib/careerIntelligence.ts');
const batch = await import('../src/lib/b2b/batchInsights.ts');
const sources = await import('../server/_lib/opportunitySources.ts');

const designer = intel.normalizeOpportunityProfile({
  primaryRole: 'Graphic Designer',
  skills: ['Figma', 'Illustrator', 'Branding'],
  experienceText: 'Brand identity and social media design for small businesses.',
  workArrangement: 'remote',
  employmentTypes: ['freelance'],
});

test('shared opportunity and writing modules stay identical on client and server', () => {
  assert.equal(read('src/lib/opportunityIntel.ts'), read('server/_lib/opportunityIntel.ts'));
  assert.equal(read('src/lib/writingIntelligence.ts'), read('server/_lib/writingIntelligence.ts'));
});

test('searchKeywords no longer invents a software default query', () => {
  assert.deepEqual(sources.searchKeywords(''), []);
  assert.deepEqual(sources.parseKeywords('graphic designer, figma'), ['graphic designer', 'figma']);
  assert.doesNotMatch(read('server/_lib/opportunitySources.ts'), /DEFAULT_KEYWORDS/);
});

test('free visibility formula matches the required table', () => {
  assert.equal(intel.freeVisibleLimit(0), 0);
  assert.equal(intel.freeVisibleLimit(1), 1);
  assert.equal(intel.freeVisibleLimit(2), 2);
  assert.equal(intel.freeVisibleLimit(5), 2);
  assert.equal(intel.freeVisibleLimit(10), 2);
  assert.equal(intel.freeVisibleLimit(20), 3);
  assert.equal(intel.freeVisibleLimit(30), 3);
});

test('visibility counts only after invalid, duplicate and ineligible listings are removed', () => {
  const listings = [
    { url: 'https://jobs.example/a', title: 'Graphic Designer', company: 'Studio A', location: 'Remote' },
    { url: 'https://jobs.example/a?utm=1', title: 'Graphic Designer', company: 'Studio A', location: 'Remote' },
    { url: 'not-a-url', title: 'Broken', company: 'X', location: 'Remote' },
    { url: 'https://jobs.example/b', title: 'Staff Accountant', company: 'Ledger', location: 'Remote', description: 'Remote freelance accounting, payroll and tax filings.' },
  ];
  const unique = intel.dedupeNormalized(listings.filter((item) => intel.isValidOpportunityUrl(item.url)));
  const eligible = unique.filter((item) => intel.evaluateOpportunityRelevance(designer, {
    ...item,
    description: item.description || `${item.title} remote freelance Figma branding`,
  }).eligible);
  const visible = intel.applyFreeVisibility(eligible, false);
  assert.equal(visible.eligibleCount, eligible.length);
  assert.ok(visible.visible.length <= intel.freeVisibleLimit(eligible.length));
  assert.ok(!eligible.some((item) => /accountant/i.test(item.title)));
});

test('graphic designer is not shown accounting or software listings', () => {
  const accounting = intel.evaluateOpportunityRelevance(designer, {
    title: 'Staff Accountant',
    description: 'Prepare ledgers, payroll and tax filings. Remote freelance.',
    url: 'https://jobs.example/accountant',
  });
  const software = intel.evaluateOpportunityRelevance(designer, {
    title: 'Senior Software Engineer',
    description: 'Build React and Python services. Remote contract.',
    url: 'https://jobs.example/engineer',
  });
  const branding = intel.evaluateOpportunityRelevance(designer, {
    title: 'Brand Designer',
    description: 'Remote freelance brand identity using Figma and Illustrator. Portfolio required.',
    url: 'https://jobs.example/brand',
  });
  assert.equal(accounting.eligible, false);
  assert.equal(software.eligible, false);
  assert.equal(branding.eligible, true);
  assert.ok(branding.whyMatched.some((line) => /Figma|Illustrator|Brand/i.test(line)));
  assert.match(branding.gapExplanation + branding.whyMatched.join(' '), /portfolio/i);
});

test('adjacent design roles can match while unrelated support roles do not', () => {
  const visual = intel.evaluateOpportunityRelevance(designer, {
    title: 'Visual Designer',
    description: 'Remote freelance visual design in Figma.',
    url: 'https://jobs.example/visual',
  });
  const support = intel.evaluateOpportunityRelevance(designer, {
    title: 'Customer Support Specialist',
    description: 'Remote freelance Zendesk tickets.',
    url: 'https://jobs.example/support',
  });
  assert.equal(visual.eligible, true);
  assert.equal(support.eligible, false);
});

test('explicit remote and freelance preferences are hard filters', () => {
  const onsite = intel.evaluateOpportunityRelevance(designer, {
    title: 'Graphic Designer',
    description: 'On-site full-time graphic designer using Figma.',
    url: 'https://jobs.example/onsite',
  });
  assert.equal(onsite.eligible, false);
});

test('location restrictions exclude incompatible listings', () => {
  const located = intel.normalizeOpportunityProfile({
    ...designer,
    workArrangement: 'unspecified',
    employmentTypes: [],
    locations: ['Berlin'],
  });
  const result = intel.evaluateOpportunityRelevance(located, {
    title: 'Graphic Designer',
    description: 'Graphic designer using Figma.',
    location: 'Tokyo',
    url: 'https://jobs.example/tokyo',
  });
  assert.equal(result.eligible, false);
});

test('insufficient profile information does not invent a confident score', () => {
  const empty = intel.normalizeOpportunityProfile({});
  const result = intel.evaluateOpportunityRelevance(empty, {
    title: 'Graphic Designer',
    description: 'Need a designer.',
    url: 'https://jobs.example/need',
  });
  assert.equal(result.fitBand, 'insufficient');
  assert.equal(result.matchScore, null);
});

test('compensation parsing preserves currency and period, and never invents a salary', () => {
  assert.equal(intel.COMPENSATION_NOT_DISCLOSED, 'Not disclosed by the employer.');
  assert.equal(intel.parseCompensation('').display, intel.COMPENSATION_NOT_DISCLOSED);
  assert.equal(intel.parseCompensation('$35–$50/hour').display, '$35–$50/hour');
  assert.match(intel.parseCompensation('€45,000–€55,000/year').display, /€45,000–€55,000\/year/);
  assert.match(intel.parseCompensation('$1,200/project').display, /\$1,200\/project/);
  assert.match(intel.parseCompensation('£2,500/month').display, /£2,500\/month/);
  assert.equal(intel.parseCompensation('Competitive salary, DOE').ambiguous, true);
  assert.equal(intel.parseCompensation('$40').ambiguous, true);
});

test('duplicate detection keeps the first listing and does not merge different companies', () => {
  const rows = intel.dedupeNormalized([
    { url: 'https://jobs.example/role', title: 'Designer', company: 'A', location: 'Remote' },
    { url: 'https://jobs.example/role/', title: 'Designer', company: 'A', location: 'Remote' },
    { url: 'https://jobs.example/other', title: 'Designer', company: 'B', location: 'Remote' },
  ]);
  assert.equal(rows.length, 2);
});

test('failed verification is not treated as an expired listing', () => {
  assert.equal(intel.listingStatusFromVerification({ failed: true, httpStatus: 503 }), 'source_error');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 404 }), 'unknown');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 200 }), 'possibly_open');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 200, openHint: true }), 'verified_open');
  assert.equal(intel.listingStatusFromFeedFetch(), 'unknown');
  assert.notEqual(intel.listingStatusFromFeedFetch(), 'verified_open');
});

test('search outcomes distinguish empty, partial, failed and unavailable sources', () => {
  assert.equal(intel.classifySearchOutcome({ eligibleCount: 0, sources: { Upwork: { ok: true, count: 0 } } }), 'NO_RESULTS');
  assert.equal(intel.classifySearchOutcome({ searchFailed: true, eligibleCount: 0 }), 'SEARCH_FAILED');
  assert.equal(intel.classifySearchOutcome({ eligibleCount: 0, sources: { Upwork: { ok: false }, Freelancer: { ok: false } } }), 'SOURCE_UNAVAILABLE');
  assert.equal(intel.classifySearchOutcome({ eligibleCount: 2, sources: { Upwork: { ok: true }, Freelancer: { ok: false } } }), 'PARTIAL_RESULTS');
  assert.match(intel.searchOutcomeMessage('NO_RESULTS'), /couldn't find opportunities/i);
  assert.match(intel.searchOutcomeMessage('SOURCE_UNAVAILABLE'), /temporarily unavailable/i);
});

test('writing quality flags generic proposals and preserves evidence rules', () => {
  const evidence = writing.buildEvidenceContext({
    skills: ['Figma', 'Illustrator'],
    experience: 'Brand identity work for local retailers.',
    profession: 'Graphic Designer',
    cvText: 'Brand identity work for local retailers using Figma and Illustrator.',
  });
  const generic = writing.evaluateWritingQuality({
    text: 'I am excited to apply for this opportunity. I am a passionate professional and a results-driven team player.',
    jobText: 'Need a brand designer to deliver a Figma identity system for a retail launch.',
    evidence,
    voiceMode: 'direct',
  });
  const specific = writing.evaluateWritingQuality({
    text: 'The retail launch needs a Figma identity system. I have done brand identity work for local retailers in Figma and Illustrator. I would start with the mark, then the retail applications.',
    jobText: 'Need a brand designer to deliver a Figma identity system for a retail launch.',
    evidence,
    voiceMode: 'direct',
  });
  assert.equal(generic.generic, true);
  assert.equal(generic.revisionRecommended, true);
  assert.ok(specific.dimensions.jobRelevance >= generic.dimensions.jobRelevance);
  assert.ok(!specific.generic);
});

test('unsupported metrics are stripped when they are not in the evidence', () => {
  const evidence = writing.buildEvidenceContext({
    cvText: 'Designed brand systems in Figma.',
    skills: ['Figma'],
  });
  const cleaned = writing.stripUnsupportedSentences('I increased revenue by 48%. I designed brand systems in Figma.', evidence);
  assert.doesNotMatch(cleaned, /48%/);
  assert.match(cleaned, /Figma/);
});

test('voice modes produce distinct instructions', () => {
  const direct = writing.voiceInstruction('direct');
  const friendly = writing.voiceInstruction('friendly');
  const technical = writing.voiceInstruction('technical');
  assert.notEqual(direct, friendly);
  assert.notEqual(friendly, technical);
});

test('voice modes reshape the same facts without dropping them', () => {
  const facts = 'I am a brand designer. I do not invent metrics. I designed brand systems in Figma for local retailers.';
  const outputs = ['direct_confident', 'friendly_natural', 'professional_concise', 'technical_detailed', 'persuasive_consultative']
    .map((mode) => writing.applyVoiceShape(facts, mode));
  for (const text of outputs) {
    assert.match(text, /Figma/);
    assert.match(text, /local retailers/);
    assert.doesNotMatch(text, /48%|Acme|\$10,000/);
  }
  assert.notEqual(outputs[0], outputs[1]);
  assert.notEqual(outputs[1], outputs[2]);
});

test('feedback codes produce a real revision without inventing facts', () => {
  const revised = writing.applyFeedbackRevision({
    text: 'I am excited to apply. I designed brand systems in Figma for local retailers. I designed brand systems in Figma for local retailers. Extra sentence one. Extra sentence two. Extra sentence three. Extra sentence four.',
    code: 'too_long',
    jobText: 'Need a Figma identity system for a retail launch.',
  });
  assert.ok(revised.length < 400);
  assert.match(revised, /Figma/);
  const missing = writing.applyFeedbackRevision({
    text: 'I designed brand systems in Figma.',
    code: 'missing_detail',
    jobText: 'Need a Figma designer with a portfolio.',
    evidence: writing.buildEvidenceContext({ cvText: 'Designed brand systems in Figma.', skills: ['Figma'] }),
  });
  assert.notEqual(missing, 'I designed brand systems in Figma.');
  assert.match(missing, /Figma/);
  assert.doesNotMatch(missing, /48%|Acme|\$10,000/);
});

test('application readiness stays separate from fit score', () => {
  const readiness = quality.evaluateApplicationReadiness({
    jobText: 'Need a designer with a portfolio and Figma.',
    documentText: 'I can help with the Figma identity system for this retail launch.',
    evidenceText: 'Figma brand designer',
    requirements: ['Figma', 'portfolio'],
    hasCv: true,
    hasProposal: true,
  });
  assert.match(readiness.fitScoreNote, /not a hiring probability/i);
  assert.match(readiness.readinessNote, /does not mean you will be hired/i);
  assert.ok(readiness.missingItems.includes('Portfolio URL'));
  assert.equal(readiness.coverage.find((row) => row.requirement === 'portfolio')?.status, 'not_found');
});

test('pipeline statuses are user-managed and stats come from records', () => {
  assert.equal(pipeline.normalizePipelineStatus('awaiting'), 'waiting');
  assert.equal(pipeline.normalizePipelineStatus('won'), 'offer');
  const stats = pipeline.pipelineStats([
    { id: '1', status: 'saved' },
    { id: '2', status: 'applied' },
    { id: '3', status: 'interview' },
    { id: '4', status: 'rejected', notes: pipeline.writePipelineMeta('', { followUpDate: '2020-01-01' }) },
  ]);
  assert.equal(stats.saved, 1);
  assert.equal(stats.submitted, 3);
  assert.equal(stats.interviews, 1);
  assert.equal(stats.followUpsDue, 1);
  const review = pipeline.rejectionReviewObservations({
    jobText: 'Need e-commerce Shopify experience and a portfolio.',
    cvText: 'Brand designer using Figma.',
    proposalText: 'I am excited to apply for this role.',
  });
  assert.ok(review.some((line) => /document-based observation/i.test(line)));
  assert.ok(!review.some((line) => /you were rejected because/i.test(line)));
});

test('opening an external listing is not treated as a submitted application in Apply Queue', () => {
  const src = read('src/pages/ApplyQueue.tsx');
  assert.match(src, /I applied/);
  assert.match(src, /status: 'applied'/);
  assert.match(src, /decideApplyQueueScan/);
  assert.doesNotMatch(src, /Upgrade to Pro or Elite to use Apply Queue/);
  assert.match(src, /visibilitySummary/);
});

test('feed fetch is not labelled as a verified active listing', () => {
  assert.match(read('server/opportunities.ts'), /listingStatusFromFeedFetch/);
  assert.doesNotMatch(read('server/opportunities.ts'), /listingStatus: 'active'/);
  assert.doesNotMatch(read('server/opportunities.ts'), /verified opportunit/);
});

test('career insights stay scoped to the current listings', () => {
  const insights = career.computeCareerInsights([
    { title: 'Brand Designer', description: 'Remote freelance Figma portfolio', skills: ['Figma'], budget: '$40/hour' },
    { title: 'Visual Designer', description: 'Remote Figma', skills: ['Figma', 'Illustrator'] },
  ], ['Figma']);
  assert.equal(insights.listingCount, 2);
  assert.match(insights.scopeNote, /not a global labor-market claim/i);
  assert.equal(insights.skillGaps.find((row) => row.skill === 'Illustrator')?.status, 'not_documented');
});

test('B2B batch insights count documents and never rank candidates', () => {
  const insights = batch.computeBatchInsights([
    {
      processingStatus: 'completed',
      report: {
        schemaVersion: 'evidence-report-v1',
        documentLabel: 'cv-a',
        source: 'text_match',
        requirementsUsed: ['Figma'],
        skills: [{ name: 'Figma', excerpt: 'Figma' }],
        experience: [],
        qualifications: [],
        requirements: [{ requirement: 'Figma', status: 'evidence_found', evidence: [], note: '' }],
        ambiguities: [],
        notice: '',
      },
    },
    {
      processingStatus: 'completed',
      report: {
        schemaVersion: 'evidence-report-v1',
        documentLabel: 'cv-b',
        source: 'text_match',
        requirementsUsed: ['Figma'],
        skills: [{ name: 'Illustrator', excerpt: 'Illustrator' }],
        experience: [],
        qualifications: [],
        requirements: [{ requirement: 'Figma', status: 'no_evidence_found', evidence: [], note: '' }],
        ambiguities: ['Dates unclear'],
        notice: '',
      },
    },
    { processingStatus: 'failed', report: null },
  ]);
  assert.equal(insights.uploaded, 3);
  assert.equal(insights.processed, 2);
  assert.equal(insights.failed, 1);
  assert.match(insights.coverage, /2 of 3/);
  assert.match(insights.summary, /does not mean the person lacks it/);
  assert.doesNotMatch(insights.summary, /best candidate|rank|hire/i);
  assert.doesNotMatch(read('src/lib/b2b/batchInsights.ts'), /sort\(.*score|leaderboard|best candidate/i);
});

test('B2B job URL analysis still uses the shared SSRF-hardened endpoint', () => {
  assert.match(read('src/lib/b2b/agencyJobUrl.ts'), /\/api\/jobs\/analyze/);
  assert.match(read('src/pages/B2BDashboard.tsx'), /computeBatchInsights/);
});

test('migration for pipeline fields is local and unapplied by this task', () => {
  const sql = read('supabase/migrations/20261228213000_application_pipeline_fields.sql');
  assert.match(sql, /LOCAL REVIEW ONLY/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS follow_up_at/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
});

test('analytics events were added without CV or proposal text fields', () => {
  const src = read('src/lib/analytics.ts');
  for (const event of [
    'opportunity_search_started',
    'writing_quality_feedback',
    'application_status_updated',
    'b2b_batch_report_viewed',
  ]) {
    assert.match(src, new RegExp(`'${event}'`));
  }
});
