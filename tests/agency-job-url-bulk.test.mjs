import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createJobAnalyzeHandler } from '../server/jobs/analyze.ts';
import {
  buildAgencyRequirementList,
  mapJobAnalysisToAgencyDraft,
} from '../src/lib/b2b/agencyJobUrl.ts';
import {
  buildPoolItemKey,
  buildUploadItemKey,
  deduplicateTalentPoolRecords,
  mergeBatchItems,
  reconstructFactualTextFromReport,
  runAgencyBatch,
} from '../src/lib/b2b/agencyBulkProcessor.ts';
import { getAgencyWorkflowCopy } from '../src/lib/b2b/agencyStatusText.ts';
import { buildTextMatchReport } from '../src/lib/b2b/evidenceReport.ts';
import { MAX_BULK_UPLOAD_FILES } from '../src/config/b2bLimits.ts';

const REPO_ROOT = process.cwd();
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const ORG_A = '11111111-1111-1111-1111-111111111111';
const ORG_B = '22222222-2222-2222-2222-222222222222';

const SAMPLE_JOB_POSTING = {
  id: 'job-agency-1',
  organization_id: ORG_A,
  title: 'Senior Backend Engineer',
  description: 'Build Go and PostgreSQL APIs on Kubernetes.',
  required_skills: ['Go', 'PostgreSQL', 'Docker'],
  nice_to_have_skills: ['Kubernetes'],
  seniority_level: 'senior',
  employment_type: 'full_time',
  location: 'Berlin, Germany',
  created_by: 'user-1',
  is_active: true,
  candidate_count: 0,
  created_at: '2026-12-27T10:00:00Z',
};

const SAMPLE_CV_TEXT = [
  'Mia Stone',
  'Backend Engineer, Orbit Ltd, 2019-2025',
  'Skills: Go, PostgreSQL, Docker',
  'Built distributed payment APIs in Go backed by PostgreSQL and Docker.',
  'B.Sc. Computer Science, Technical University, 2018',
].join('\n');

// ============================================================================
// 1. SHARED JOB URL INGESTION IN AGENCY MODE
// ============================================================================

describe('Agency Job URL — shared /api/jobs/analyze ingestion & criteria extraction', () => {
  it('reuses POST /api/jobs/analyze in workflow=agency mode with SSRF protection and without individual CV/proposal matchers', async () => {
    const handler = createJobAnalyzeHandler({
      authenticateRequest: async () => ({ kind: 'user', userId: 'agency-user-1', email: 'hr@acme.example' }),
    });

    // SSRF block still enforced in agency mode
    const ssrfReq = new Request('https://sovereignapp.pro/api/jobs/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'url', workflow: 'agency', url: 'http://169.254.169.254/latest/meta-data/' }),
    });
    const ssrfRes = await handler(ssrfReq);
    assert.equal(ssrfRes.status, 400);
    const ssrfJson = await ssrfRes.json();
    assert.equal(ssrfJson.code, 'ssrf_blocked');

    // Manual extraction in agency mode returns clean normalized analysis only
    const okReq = new Request('https://sovereignapp.pro/api/jobs/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'manual',
        workflow: 'agency',
        url: 'https://careers.acmecloud.example/jobs/backend-go',
        jobDescription: `Senior Backend Engineer — Acme Cloud
Location: Berlin, Germany (Hybrid)
Responsibilities:
- Design and operate high-throughput Go microservices backed by PostgreSQL and Docker.
- Mentor engineers and lead architecture design reviews.
Requirements:
- 5+ years of production backend engineering experience with Go, PostgreSQL, and Docker.
- Bachelor's degree in Computer Science or equivalent experience.
Preferred Qualifications:
- Production Kubernetes and Terraform experience.`,
      }),
    });
    const okRes = await handler(okReq);
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.cvComparison, null);
    assert.equal(okJson.experienceMatch, null);

    const draft = mapJobAnalysisToAgencyDraft(okJson.analysis);
    assert.equal(draft.title, 'Senior Backend Engineer');
    assert.equal(draft.seniorityLevel, 'senior');
    assert.equal(draft.sourceUrl, 'https://careers.acmecloud.example/jobs/backend-go');
    assert.ok(draft.requiredSkills.some((s) => s.toLowerCase() === 'postgresql'));
    assert.ok(draft.requiredSkills.some((s) => s.toLowerCase() === 'docker'));
    assert.ok(draft.criteria.length >= 2);

    const reqList = buildAgencyRequirementList(
      { required_skills: draft.requiredSkills, nice_to_have_skills: draft.niceToHaveSkills },
      draft.criteria,
    );
    assert.ok(reqList.length >= draft.requiredSkills.length);
    assert.ok(reqList.length <= 40);
  });
});

// ============================================================================
// 2. ORGANIZATION ISOLATION & TALENT POOL DEDUPLICATION
// ============================================================================

describe('Agency Bulk Processor — organization isolation, deduplication, retry & partial-failure recovery', () => {
  it('filters out cross-organization Talent Pool records and deduplicates repeated storage paths', () => {
    const records = [
      {
        id: 'doc-1',
        job_posting_id: 'job-old-1',
        organization_id: ORG_A,
        candidate_name: 'Mia Stone',
        candidate_email: null,
        cv_storage_path: `${ORG_A}/job-old-1/mia.pdf`,
        ai_analysis: null,
        processing_status: 'completed',
        error_message: null,
        created_at: '2026-12-20T10:00:00Z',
        updated_at: '2026-12-20T10:00:00Z',
      },
      {
        id: 'doc-2',
        job_posting_id: 'job-old-2',
        organization_id: ORG_A,
        candidate_name: 'Mia Stone',
        candidate_email: null,
        cv_storage_path: `${ORG_A}/job-old-1/mia.pdf`, // duplicate storage path
        ai_analysis: null,
        processing_status: 'completed',
        error_message: null,
        created_at: '2026-12-21T10:00:00Z',
        updated_at: '2026-12-21T10:00:00Z',
      },
      {
        id: 'doc-other-org',
        job_posting_id: 'job-b',
        organization_id: ORG_B,
        candidate_name: 'Other Org CV',
        candidate_email: null,
        cv_storage_path: `${ORG_B}/job-b/secret.pdf`,
        ai_analysis: null,
        processing_status: 'completed',
        error_message: null,
        created_at: '2026-12-22T10:00:00Z',
        updated_at: '2026-12-22T10:00:00Z',
      },
    ];

    const deduped = deduplicateTalentPoolRecords(records, ORG_A);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].id, 'doc-1');
  });

  it('refuses cross-organization Talent Pool items and path traversal storage paths without calling storage or AI', async () => {
    const calls = [];
    const ports = {
      findExisting: async () => { calls.push('findExisting'); return null; },
      uploadFile: async () => { calls.push('uploadFile'); return 'x'; },
      createRecord: async () => { calls.push('createRecord'); return 'id'; },
      resetRecordForRetry: async () => { calls.push('reset'); },
      extractFileText: async () => { calls.push('extract'); return SAMPLE_CV_TEXT; },
      downloadStoredText: async () => { calls.push('download'); return SAMPLE_CV_TEXT; },
      evaluateDocument: async () => { calls.push('evaluate'); },
    };

    const crossOrgRecord = {
      id: 'doc-b',
      job_posting_id: 'job-b',
      organization_id: ORG_B,
      candidate_name: 'Secret B',
      candidate_email: null,
      cv_storage_path: `${ORG_B}/job-b/secret.pdf`,
      ai_analysis: null,
      processing_status: 'completed',
      error_message: null,
      created_at: '2026-12-20T10:00:00Z',
      updated_at: '2026-12-20T10:00:00Z',
    };

    const traversalRecord = {
      ...crossOrgRecord,
      id: 'doc-trav',
      organization_id: ORG_A,
      cv_storage_path: `${ORG_A}/../${ORG_B}/secret.pdf`,
    };

    const updates = new Map();
    const res = await runAgencyBatch({
      items: [
        { key: 'k1', kind: 'talent_pool', label: 'Secret B', sourceRecord: crossOrgRecord, status: 'queued', progress: 0, attempts: 0 },
        { key: 'k2', kind: 'talent_pool', label: 'Traversal', sourceRecord: traversalRecord, status: 'queued', progress: 0, attempts: 0 },
      ],
      jobPosting: SAMPLE_JOB_POSTING,
      requirements: ['Go', 'PostgreSQL'],
      orgId: ORG_A,
      ports,
      onUpdate: (k, p) => updates.set(k, { ...(updates.get(k) || {}), ...p }),
    });

    assert.equal(res.failed, 2);
    assert.equal(res.completed, 0);
    assert.deepEqual(calls, []);
    assert.equal(updates.get('k1').status, 'failed');
    assert.equal(updates.get('k2').status, 'failed');
  });

  it('prevents duplicate CV records on reprocessing and reuses evaluationId on retry with partial-failure recovery', async () => {
    const uploadedFiles = [];
    const createdRecords = [];
    const resetRecords = [];
    const evaluatedIds = [];
    let shouldFailSecond = true;

    const existingCompletedPath = `${ORG_A}/job-agency-1/already-done.pdf`;

    const ports = {
      findExisting: async ({ storagePath }) => {
        if (storagePath === existingCompletedPath) {
          return { id: 'eval-existing-done', processing_status: 'completed', cv_storage_path: existingCompletedPath };
        }
        return null;
      },
      uploadFile: async (file) => {
        const p = `${ORG_A}/job-agency-1/${file.name}`;
        uploadedFiles.push(p);
        return p;
      },
      createRecord: async ({ label, storagePath }) => {
        const id = `eval-${createdRecords.length + 1}`;
        createdRecords.push({ id, label, storagePath });
        return id;
      },
      resetRecordForRetry: async (id) => {
        resetRecords.push(id);
      },
      extractFileText: async (file) => {
        if (file.name === 'flaky.pdf' && shouldFailSecond) {
          throw new Error('Corrupt or temporary extraction error');
        }
        return SAMPLE_CV_TEXT;
      },
      downloadStoredText: async () => SAMPLE_CV_TEXT,
      evaluateDocument: async ({ evaluationId }) => {
        evaluatedIds.push(evaluationId);
      },
      sleep: async () => {},
    };

    const fileOk = new File([SAMPLE_CV_TEXT], 'ok.pdf', { type: 'application/pdf' });
    const fileFlaky = new File([SAMPLE_CV_TEXT], 'flaky.pdf', { type: 'application/pdf' });

    const poolAlreadyDone = {
      id: 'pool-1',
      job_posting_id: 'old-job',
      organization_id: ORG_A,
      candidate_name: 'Already Analyzed',
      candidate_email: null,
      cv_storage_path: existingCompletedPath,
      ai_analysis: null,
      processing_status: 'completed',
      error_message: null,
      created_at: '2026-12-20T10:00:00Z',
      updated_at: '2026-12-20T10:00:00Z',
    };

    let state = [
      { key: buildUploadItemKey(fileOk), kind: 'upload', label: 'ok', file: fileOk, status: 'queued', progress: 0, attempts: 0 },
      { key: buildUploadItemKey(fileFlaky), kind: 'upload', label: 'flaky', file: fileFlaky, status: 'queued', progress: 0, attempts: 0 },
      { key: buildPoolItemKey(poolAlreadyDone), kind: 'talent_pool', label: 'Already Analyzed', sourceRecord: poolAlreadyDone, storagePath: existingCompletedPath, status: 'queued', progress: 0, attempts: 0 },
    ];

    const applyUpdate = (key, patch) => {
      state = state.map((it) => (it.key === key ? { ...it, ...patch } : it));
    };

    // Pass 1: 1 succeeds, 1 fails, 1 existing completed is skipped without duplicate row
    const run1 = await runAgencyBatch({
      items: state,
      jobPosting: SAMPLE_JOB_POSTING,
      requirements: ['Go', 'PostgreSQL', 'Docker'],
      orgId: ORG_A,
      ports,
      onUpdate: applyUpdate,
    });

    assert.equal(run1.completed, 1);
    assert.equal(run1.failed, 1);
    assert.equal(run1.skipped, 1);
    assert.equal(createdRecords.length, 2); // ok.pdf + flaky.pdf only (NOT poolAlreadyDone)
    assert.equal(uploadedFiles.length, 2);

    // Pass 2: Retry ONLY the failed item -> MUST reuse its existing evaluationId & storagePath (ZERO new upload, ZERO duplicate DB row)
    shouldFailSecond = false;
    const failedBeforeRetry = state.find((it) => it.label === 'flaky');
    assert.ok(failedBeforeRetry.evaluationId);
    assert.ok(failedBeforeRetry.storagePath);

    const run2 = await runAgencyBatch({
      items: state,
      jobPosting: SAMPLE_JOB_POSTING,
      requirements: ['Go', 'PostgreSQL', 'Docker'],
      orgId: ORG_A,
      ports,
      onUpdate: applyUpdate,
    });

    assert.equal(run2.completed, 1);
    assert.equal(run2.failed, 0);
    assert.equal(createdRecords.length, 2, 'Retry must NOT insert a duplicate evaluation row');
    assert.equal(uploadedFiles.length, 2, 'Retry must NOT re-upload a duplicate storage file');
    assert.ok(resetRecords.includes(failedBeforeRetry.evaluationId));
    assert.ok(evaluatedIds.includes(failedBeforeRetry.evaluationId));
  });

  it('automatically retries transient 429 rate limits and falls back to factual EvidenceReport text when storage file is absent', async () => {
    let evalCalls = 0;
    const verifiedReport = buildTextMatchReport({
      documentText: SAMPLE_CV_TEXT,
      requirements: ['Go', 'PostgreSQL'],
      documentLabel: 'Mia Stone',
    });
    const factualText = reconstructFactualTextFromReport(verifiedReport);
    assert.ok(factualText.includes('Mia Stone'));
    assert.ok(factualText.includes('Go'));
    assert.ok(!factualText.includes('Haskell'));

    const recordWithoutStorage = {
      id: 'pool-nostorage',
      job_posting_id: 'old-job',
      organization_id: ORG_A,
      candidate_name: 'Mia Stone',
      candidate_email: null,
      cv_storage_path: null,
      ai_analysis: { schema_version: 'evidence-report-v1', evidence_report: verifiedReport },
      processing_status: 'completed',
      error_message: null,
      created_at: '2026-12-20T10:00:00Z',
      updated_at: '2026-12-20T10:00:00Z',
    };

    const statuses = [];
    const res = await runAgencyBatch({
      items: [
        { key: 'pool-1', kind: 'talent_pool', label: 'Mia Stone', sourceRecord: recordWithoutStorage, status: 'queued', progress: 0, attempts: 0 },
      ],
      jobPosting: SAMPLE_JOB_POSTING,
      requirements: ['Go', 'PostgreSQL'],
      orgId: ORG_A,
      maxRateLimitRetries: 1,
      readReportFallback: () => verifiedReport,
      ports: {
        findExisting: async () => null,
        uploadFile: async () => { throw new Error('should not upload'); },
        createRecord: async () => 'eval-reused-text',
        resetRecordForRetry: async () => {},
        extractFileText: async () => '',
        downloadStoredText: async () => '',
        evaluateDocument: async ({ cvText }) => {
          evalCalls += 1;
          assert.ok(cvText.includes('Go'));
          if (evalCalls === 1) throw new Error('Too many analyses (429). Please wait a minute.');
        },
        sleep: async () => {},
      },
      onUpdate: (_k, p) => { if (p.status) statuses.push(p.status); },
    });

    assert.equal(res.completed, 1);
    assert.equal(evalCalls, 2);
    assert.ok(statuses.includes('retrying'));
  });

  it('enforces MAX_BULK_UPLOAD_FILES capacity ceiling and deduplicates queued keys in mergeBatchItems', () => {
    const a = { key: 'upload:a.pdf::10::1', kind: 'upload', label: 'a', status: 'queued', progress: 0, attempts: 0 };
    const b = { key: 'upload:b.pdf::10::1', kind: 'upload', label: 'b', status: 'queued', progress: 0, attempts: 0 };
    const c = { key: 'upload:c.pdf::10::1', kind: 'upload', label: 'c', status: 'queued', progress: 0, attempts: 0 };

    const merged = mergeBatchItems([a], [a, b, c], 2);
    assert.equal(merged.duplicatesSkipped, 1);
    assert.equal(merged.added, 1);
    assert.equal(merged.capRejected, 1);
    assert.equal(merged.items.length, 2);
    assert.equal(MAX_BULK_UPLOAD_FILES, 2000);
  });
});

// ============================================================================
// 3. EVIDENCE COVERAGE, LOCALIZED STATUS & COMPLIANCE / SEPARATION CHECKS
// ============================================================================

describe('Agency UI compliance, localized status copy & workflow separation', () => {
  it('provides concise live processing status labels in all supported interface languages', () => {
    for (const lang of ['en', 'tr', 'de', 'fr', 'unknown']) {
      const copy = getAgencyWorkflowCopy(lang);
      assert.ok(copy.extract.length > 0);
      assert.ok(copy.statusAnalyzing.length > 0);
      assert.ok(copy.progressSummary(3, 5, 1).includes('3/5'));
    }
  });

  it('keeps Agency bulk workflow strictly separate from individual CV Builder / Proposal UI and Paddle-AUP compliant', () => {
    const agencyFiles = [
      'src/components/b2b/AgencyJobUrlWorkspace.tsx',
      'src/lib/b2b/agencyJobUrl.ts',
      'src/lib/b2b/agencyBulkProcessor.ts',
      'src/lib/b2b/agencyStatusText.ts',
      'src/pages/B2BDashboard.tsx',
      'src/components/b2b/DocumentReportList.tsx',
    ];

    for (const rel of agencyFiles) {
      const src = stripComments(readRepo(rel));
      assert.doesNotMatch(src, /JobUrlCvWorkflow|JobUrlProposalWorkflow|CVBuilder|runPaidCv|runPaidProposal/, `${rel} must not reuse individual CV/Proposal UI`);
      assert.doesNotMatch(src, /STRONG_HIRE|NO_HIRE|HIGH_RISK|SUSPICIOUS|\bAUTHENTIC\b|Strong Fit|Moderate Fit|Weak Fit/, rel);
      assert.doesNotMatch(src, /rankedCandidates|rankPosition|leaderboard|overallScore|overall_score|matchScore|\bshortlist(ed)?\b|approveCandidate|rejectCandidate/i, rel);
    }

    const b2bDash = readRepo('src/pages/B2BDashboard.tsx');
    assert.match(b2bDash, /AgencyJobUrlWorkspace/);
    assert.match(b2bDash, /DocumentReportList/);
    assert.match(b2bDash, /BulkCVUploader/);
    assert.match(b2bDash, /JobPostingManager/);
    assert.match(b2bDash, /SharedBatchResults/);
  });
});
