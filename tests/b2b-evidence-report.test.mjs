/**
 * Sovereign Agency: neutral document reports (Paddle AUP section 16 redesign).
 *
 * Proves that the active B2B workflow produces document reports only: what a CV states, where it mentions each
 * requirement the customer wrote (with a verified excerpt), and what it does not mention. There is no hiring label,
 * no risk or authenticity label, no ranking, no approve / reject, no overall suitability score. Billing, prices and
 * entitlements are unchanged, and historical records are kept but not shown as findings.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const lib = await import('../src/lib/b2b/evidenceReport.ts');
const money = await import('../src/config/money.ts');
const pricingSrc = read('src/config/pricing.ts');

const CV = [
  'Mia Stone',
  'Backend Engineer, Orbit Ltd, 2018-2023',
  'Skills: Go, PostgreSQL, Docker',
  'Built payment APIs in Go and operated them on Kubernetes.',
  'B.Sc. Computer Science, State University, 2016',
].join('\n');

describe('the evidence library', () => {
  test('the three copies are identical (browser, API route, edge function)', () => {
    const a = read('src/lib/b2b/evidenceReport.ts');
    assert.equal(read('server/_lib/evidenceReport.ts'), a);
    assert.equal(read('supabase/functions/_shared/evidenceReport.ts'), a);
  });

  test('a requirement the document mentions gets a verified excerpt and a requirement it does not mention is not read as absence', () => {
    const report = lib.buildTextMatchReport({ documentText: CV, requirements: ['Go', 'Haskell'], documentLabel: 'Mia Stone' });
    const go = report.requirements.find((r) => r.requirement === 'Go');
    const haskell = report.requirements.find((r) => r.requirement === 'Haskell');
    assert.equal(go.status, 'evidence_found');
    assert.ok(go.evidence.length > 0);
    for (const e of go.evidence) assert.ok(lib.excerptIsInDocument(e.excerpt, CV), `excerpt must come from the document: ${e.excerpt}`);
    assert.equal(haskell.status, 'no_evidence_found');
    assert.deepEqual(haskell.evidence, []);
    assert.match(haskell.note, /does not mean the person lacks it/);
    assert.equal(report.source, 'text_match');
    assert.match(report.notice, /not an assessment of the person and not a hiring recommendation/);
  });

  test('a report has no score, rank, category or recommendation anywhere in its shape', () => {
    const report = lib.buildTextMatchReport({ documentText: CV, requirements: ['Go', 'Docker', 'Haskell'], documentLabel: 'Mia Stone' });
    const keys = new Set();
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); }
    };
    walk(report);
    for (const forbidden of ['score', 'overallScore', 'rank', 'rankPosition', 'recommendation', 'verdict', 'category', 'risk', 'percentile', 'match_score']) {
      assert.equal(keys.has(forbidden), false, `report must not carry "${forbidden}"`);
    }
    assert.doesNotMatch(JSON.stringify(report), /STRONG_HIRE|NO_HIRE|HIGH_RISK|SUSPICIOUS|AUTHENTIC|shortlist/i);
  });

  test('model output is a proposal: invented excerpts, invented skills and judgment wording never reach the report', () => {
    const raw = {
      name_stated_in_document: 'Mia Stone',
      skills: [{ name: 'Go', excerpt: 'Skills: Go, PostgreSQL, Docker' }, { name: 'Haskell', excerpt: 'Ten years of Haskell' }],
      experience: [],
      qualifications: [],
      requirements: [
        { requirement: 'Haskell', mentions: [{ statement: 'Excellent Haskell expert, strong hire.', excerpt: 'Ten years of Haskell' }] },
        { requirement: 'Docker', mentions: [{ statement: 'A very strong candidate with Docker.', excerpt: 'Skills: Go, PostgreSQL, Docker' }] },
      ],
      ambiguities: ['This candidate is suspicious and likely lying about dates.', 'The document does not state an end date for the degree.'],
      hiring_verdict: 'STRONG_HIRE',
      overall_match_percentage: 97,
    };
    const report = lib.validateAiExtraction(raw, { documentText: CV, requirements: ['Haskell', 'Docker'], documentLabel: 'x' });
    assert.deepEqual(report.skills.map((s) => s.name), ['Go']);
    assert.equal(report.requirements.find((r) => r.requirement === 'Haskell').status, 'no_evidence_found');
    const docker = report.requirements.find((r) => r.requirement === 'Docker');
    assert.equal(docker.status, 'evidence_found');
    assert.doesNotMatch(JSON.stringify(docker), /very strong candidate/i, 'judgment wording is replaced by a neutral statement');
    assert.equal(report.ambiguities.some((a) => /suspicious|lying/i.test(a)), false);
    assert.doesNotMatch(JSON.stringify(report), /STRONG_HIRE|97|Ten years of Haskell|strong hire/i);
  });

  test('legacy records are preserved but never read as findings', () => {
    const legacy = { hiring_verdict: 'HIRE', risk_assessment: { risk_level: 'LOW' }, fraud_analysis: { authenticity_verdict: 'AUTHENTIC' }, overallScore: 91 };
    assert.equal(lib.readStoredReport(legacy), null);
    assert.equal(lib.readStoredReport(null), null);
    const report = lib.buildTextMatchReport({ documentText: CV, requirements: ['Go'], documentLabel: 'Mia' });
    assert.deepEqual(lib.readStoredReport({ schema_version: lib.EVIDENCE_SCHEMA_VERSION, evidence_report: report }), report);
    // a report stored next to legacy keys is read, and the legacy keys are not part of it
    const mixed = lib.readStoredReport({ ...legacy, evidence_report: report });
    assert.deepEqual(mixed, report);
    assert.doesNotMatch(JSON.stringify(mixed), /hiring_verdict|AUTHENTIC|overallScore/);
  });

  test('exports are long-format findings with excerpts, with no per-person total', () => {
    const report = lib.buildTextMatchReport({ documentText: CV, requirements: ['Go', 'Haskell'], documentLabel: 'Mia' });
    const rows = lib.reportToRows(report);
    assert.ok(rows.some((r) => r.item === 'Haskell' && r.status === 'No evidence found in this document' && r.excerpt === ''));
    assert.ok(rows.some((r) => r.item === 'Go' && r.excerpt));
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['excerpt', 'item', 'section', 'status']);
  });
});

describe('active B2B sources contain no hiring, risk or ranking behavior', () => {
  const ACTIVE = [
    'supabase/functions/b2b-evaluate-cv/index.ts',
    'supabase/functions/b2b-talent-search/index.ts',
    'supabase/functions/b2b-embed-candidate/index.ts',
    'server/batch/evaluate.ts',
    'src/lib/ai/evaluator.ts',
    'src/services/b2bEvaluationEngine.ts',
    'src/services/b2b/documentSearch.ts',
    'src/lib/sharing/shareLinks.ts',
    'src/lib/schemas/candidate.ts',
    'src/lib/actions/ghostActions.ts',
    'src/pages/B2BDashboard.tsx',
    'src/pages/SharePortal.tsx',
    'src/pages/EvaluatorModule.tsx',
    'src/pages/AnalyzerModule.tsx',
    'src/pages/CVAnalyzer.tsx',
    'src/pages/BatchUpload.tsx',
    'src/pages/TalentPool.tsx',
    'src/pages/CandidatePoolPage.tsx',
    'src/components/b2b/DocumentReportList.tsx',
    'src/components/b2b/EvidenceReportView.tsx',
    'src/components/b2b/BulkCVUploader.tsx',
    'src/components/b2b/SharedBatchResults.tsx',
    'src/components/b2b/TalentPool.tsx',
    'src/components/dashboard/DocumentCard.tsx',
    'src/components/dashboard/DocumentDrawer.tsx',
    'src/components/dashboard/DocumentGrid.tsx',
    'src/components/upload/UniversalBatchUpload.tsx',
    'src/utils/b2bExport.ts',
    'src/lib/export-utils.ts',
  ];

  test('no hiring or risk label in any active B2B source', () => {
    for (const file of ACTIVE) {
      const src = stripComments(read(file));
      assert.doesNotMatch(src, /STRONG_HIRE|NO_HIRE|HIGH_RISK|SUSPICIOUS|\bAUTHENTIC\b/, file);
      assert.doesNotMatch(src, /hiring_verdict|risk_assessment|fraud_analysis|authenticity_verdict|xai_audit_reason|micro_brief/, file);
      assert.doesNotMatch(src, /Strong Fit|Moderate Fit|Weak Fit/, file);
    }
  });

  test('no ranking, shortlist, approve / reject or overall suitability score in any active B2B source', () => {
    for (const file of ACTIVE) {
      const src = stripComments(read(file));
      assert.doesNotMatch(src, /rankedCandidates|rankPosition|rank_position|leaderboard|getScoreColor|\.sort\([^)]*(score|Score)/i, file);
      assert.doesNotMatch(src, /\bshortlist(ed)?\b|submit_client_decision|upsertDecision|approveCandidate|rejectCandidate|generateRejectionEmail/i, file);
      assert.doesNotMatch(src, /overallScore|overall_score|matchScore|match_score_percentage:\s*[^n\s]|suitability/i, file);
    }
  });

  test('the deleted ranking, verdict and similarity modules are gone', () => {
    for (const file of [
      'src/lib/actions/workflowEngine.ts', 'src/components/dashboard/CandidateCard.tsx', 'src/components/dashboard/CandidateGrid.tsx',
      'src/components/dashboard/CandidateDrawer.tsx', 'src/components/dashboard/AuditCard.tsx', 'src/lib/ai/technicalAudit.ts',
      'src/lib/ai/fraud-detector.ts', 'src/components/b2b/CandidateLeaderboard.tsx', 'src/components/b2b/CandidateScoreCard.tsx',
      'src/components/b2b/XAIAuditModal.tsx', 'src/components/b2b/CandidateBriefCard.tsx', 'src/components/b2b/BulkApplicantRanker.tsx',
      'src/services/b2b/fraudDetector.ts', 'src/services/b2b/talentSearch.ts', 'src/services/vectorSearch.ts',
    ]) {
      assert.equal(existsSync(join(ROOT, file)), false, `${file} must stay deleted`);
    }
  });

  test('the dashboard tabs are documents, upload, overview and shared: no leaderboard and no screening tab', () => {
    const dash = read('src/pages/B2BDashboard.tsx');
    assert.match(dash, /type Tab = "documents" \| "upload" \| "overview" \| "shared"/);
    assert.doesNotMatch(dash, /value="leaderboard"|value="screening"|value="analytics"|BulkApplicantRanker|CandidateLeaderboard/);
    assert.match(dash, /<DocumentReportList/);
    assert.match(dash, /Team Document Evidence Analysis/);
  });

  test('the share portal is read-only: no decision buttons, no decision RPC', () => {
    const portal = stripComments(read('src/pages/SharePortal.tsx'));
    const links = stripComments(read('src/lib/sharing/shareLinks.ts'));
    assert.doesNotMatch(portal, /Approve|Reject|approve\(|reject\(|<button[^>]*decision/i);
    assert.doesNotMatch(links, /submit_client_decision|get_share_decisions|client_decisions/);
    assert.match(links, /rpc\('get_share_portal'/);
  });

  test('the extension has no rankings flyout and no shortlist action', () => {
    for (const file of ['public/extension/content.js', 'public/extension/background.js', 'public/extension/sidepanel.js']) {
      const src = read(file);
      assert.doesNotMatch(src, /OPEN_RANKS_FLYOUT|FLYOUT_ACTION|Candidate rankings|Shortlist Candidate|sovereign-rank-host/, file);
    }
  });

  test('the extension page analysis of a CV returns document extraction only', () => {
    const src = stripComments(read('server/extension/parse-dom.ts'));
    assert.doesNotMatch(src, /whyThisCandidate|\bpros\b|\bcons\b|hiring manager|candidate scoring/i);
    assert.match(src, /skillsListed/);
    assert.match(src, /Never output scores, rankings, hire \/ reject recommendations/);
  });

  test('the model prompts forbid verdicts, ranking and authenticity inference', () => {
    assert.match(lib.EVIDENCE_EXTRACTION_SYSTEM_PROMPT, /do not evaluate, rate, rank, classify or make recommendations about people/i);
    assert.match(lib.EVIDENCE_EXTRACTION_SYSTEM_PROMPT, /Never produce scores, percentages, rankings, hire \/ reject \/ shortlist language/);
    assert.match(lib.EVIDENCE_EXTRACTION_SYSTEM_PROMPT, /opinion about honesty or authenticity/);
    const schema = JSON.stringify(lib.EVIDENCE_EXTRACTION_JSON_SCHEMA);
    assert.doesNotMatch(schema, /verdict|risk|fraud|authentic|score|percent|rank|recommend|strength|weakness|hire/i);
  });

  test('the retired endpoints and the similarity search are not called by the app', () => {
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(join(ROOT, dir))) {
        const rel = `${dir}/${name}`;
        if (statSync(join(ROOT, rel)).isDirectory()) { if (!/node_modules|integrations/.test(rel)) walk(rel); } else if (/\.(ts|tsx)$/.test(name)) files.push(rel);
      }
    };
    walk('src');
    for (const file of files) {
      const src = stripComments(read(file));
      assert.doesNotMatch(src, /b2b-talent-search|b2b-embed-candidate|search_talent_pool|get_candidates_ranked/, file);
    }
  });
});

describe('marketing, legal and in-product text describe the real behavior', () => {
  const PUBLIC = ['src/config/pricing.ts', 'src/lib/entitlements.ts', 'src/config/tierNav.ts', 'src/pages/Terms.tsx', 'src/pages/Privacy.tsx', 'index.html', 'src/components/share/SharedPortalFooter.tsx'];

  test('no public B2B text promises ranking, scoring of people, fraud detection or approval of candidates', () => {
    for (const file of PUBLIC) {
      const src = read(file);
      assert.doesNotMatch(src, /rank up to|upload and rank|ranked candidate|candidate leaderboard|Leaderboard CSV|Fraud, fluff|Fraud & Fluff|Fraud, Fluff|instant approval portal|Rank your next shortlist|hire recommendation labels|authenticity-risk indicators/i, file);
    }
  });

  test('Agency is described as team document evidence analysis, with only claims the code backs', () => {
    assert.match(pricingSrc, /description: "Team document evidence analysis for agencies and HR teams/);
    assert.match(pricingSrc, /read-only document reports/);
    assert.match(pricingSrc, /name: "Enterprise \/ Agency"/);
    assert.match(read('src/pages/B2BDashboard.tsx'), /Team Document Evidence Analysis/);
    // The capacity text names a limit that exists in the upload component.
    assert.match(pricingSrc, /Bulk upload of up to 2,000 CV files per upload/);
    assert.match(pricingSrc, /not a verified full-batch processing result/);
    assert.match(read('src/components/b2b/BulkCVUploader.tsx'), /MAX_BULK_UPLOAD_FILES/);
    assert.match(read('src/config/b2bLimits.ts'), /export const MAX_BULK_UPLOAD_FILES = 2000;/);
    // No monthly document quota exists in code, so none may be advertised.
    for (const file of ['src/config/pricing.ts', 'src/lib/entitlements.ts', 'src/prerender/StaticPages.tsx', 'index.html']) {
      assert.doesNotMatch(read(file), /3,000 (resumes|CVs|PDF)|per month for your team/i, file);
    }
    assert.doesNotMatch(pricingSrc, /Corporate command center|persistent memory bank/i);
  });
  test('Terms and Privacy state the no-mention caveat and that Sovereign makes no decisions about people', () => {
    const terms = read('src/pages/Terms.tsx');
    assert.match(terms, /no mention is not a finding that the person lacks that skill/);
    assert.match(terms, /does not score, rank, categorize or recommend people/);
    assert.match(read('src/pages/Privacy.tsx'), /does not score, rank, categorize or recommend the people in those documents/);
  });

  test('nothing claims Paddle has approved the redesign', () => {
    for (const file of [...PUBLIC, 'docs/PADDLE_REVIEW_PACKAGE.md']) {
      if (!existsSync(join(ROOT, file))) continue;
      assert.doesNotMatch(read(file), /Paddle (has )?approved (the|this|our) (redesign|workflow|Agency|Enterprise)|approved by Paddle/i, file);
    }
  });
});

describe('billing, prices and entitlements are unchanged', () => {
  test('Agency / Enterprise prices are exactly the previous ones', () => {
    assert.deepEqual(money.PLAN_PRICES_CENTS.enterprise, { monthly: 17899, annual: 161091 });
    assert.equal(money.PLAN_PRICES_USD.enterprise.monthly, 178.99);
    assert.equal(money.PLAN_PRICES_USD.enterprise.annual, 1610.91);
    assert.deepEqual(money.PLAN_PRICES_CENTS.standard, { monthly: 899, annual: 8291 });
    assert.deepEqual(money.PLAN_PRICES_CENTS.elite, { monthly: 4399, annual: 39591 });
  });

  test('monthly credits and the plan tiers are unchanged', () => {
    assert.match(pricingSrc, /standard: 500,\s*pro: 2500,\s*elite: 5000,\s*enterprise: 10000,/);
    for (const id of ['standard', 'pro', 'elite', 'enterprise', 'single_pass']) assert.match(pricingSrc, new RegExp(`id: "${id}"`));
  });

  test('the Agency capacity line states the verified per-upload limit and is still highlighted', () => {
    assert.match(read('src/lib/entitlements.ts'), /Bulk upload of up to 2,000 CV files per upload/);
    assert.match(read('src/lib/entitlements.ts'), /not a verified full-batch processing result/);
    assert.match(pricingSrc, /\/bulk upload of up to\/i\.test\(text\)/);
  });
  test('entitlement keys, permission keys, operation names and routes keep their identifiers', () => {
    const ent = read('src/lib/entitlements.ts');
    for (const key of ['BULK_CV_PARSER', 'MULTI_SEAT_ACCESS', 'AI_FRAUD_DETECTOR', 'XAI_COMPLIANCE_REPORTS', 'TALENT_POOL_VECTOR_SEARCH', 'BATCH_EXPORT_CSV', 'GDPR_COMPLIANCE_EXPORT', 'LEADERBOARD_EXPORT', 'CV_FRAUD_ANALYZER']) {
      assert.match(ent, new RegExp(`${key}: \\{`), `${key} must keep its identifier so existing entitlements still resolve`);
    }
    assert.match(read('src/lib/permissions.ts'), /fraud_detector: 'AI_FRAUD_DETECTOR'/);
    const route = read('server/batch/evaluate.ts');
    assert.match(route, /operation: 'batch_evaluate'/);
    assert.match(route, /MAX_BATCH_CANDIDATES/);
    assert.match(read('src/lib/ai/evaluator.ts'), /\/api\/batch\/evaluate/);
  });

  test('no billing, Paddle or credit file was edited by the redesign', () => {
    for (const file of ['server/paddle-webhook.ts', 'server/_lib/paddleWebhookVerify.ts', 'src/config/money.ts', 'src/config/paddlePlans.ts']) {
      if (!existsSync(join(ROOT, file))) continue;
      assert.doesNotMatch(stripComments(read(file)), /evidence|document report|b2b-evaluate-cv/i, file);
    }
  });
});

describe('historical records are preserved', () => {
  test('no migration or draft deletes or rewrites candidate evaluation, batch or decision rows', () => {
    const draftDir = join(ROOT, 'supabase', 'migration-drafts');
    const names = readdirSync(draftDir).filter((n) => /^2026122[1-9].*\.sql$/.test(n));
    for (const name of names) {
      const sql = readFileSync(join(draftDir, name), 'utf8');
      assert.doesNotMatch(sql, /DELETE FROM (public\.)?(candidate_evaluations|batch_evaluations|batch_candidates|candidate_decisions|client_decisions)/i, name);
      assert.doesNotMatch(sql, /TRUNCATE|DROP TABLE (public\.)?(candidate_evaluations|batch_evaluations|batch_candidates)/i, name);
    }
  });

  test('the code never deletes stored evaluations or decisions (only the half-saved batch it just created)', () => {
    for (const file of ['src/lib/ai/evaluator.ts', 'src/services/b2b/documentSearch.ts', 'src/lib/sharing/shareLinks.ts']) {
      const src = stripComments(read(file));
      assert.doesNotMatch(src, /from\('(candidate_evaluations|batch_evaluations|candidate_decisions|client_decisions)'\)\s*\.delete/, file);
    }
    assert.match(read('src/lib/ai/evaluator.ts'), /from\('batch_uploads'\)\.delete\(\)\.eq\('id', batchId\)/);
  });

  test('the edge function stores the report in ai_analysis and leaves the score columns empty', () => {
    const src = stripComments(read('supabase/functions/b2b-evaluate-cv/index.ts'));
    assert.match(src, /match_score_percentage: null/);
    assert.match(src, /confidence_score: null/);
    assert.match(src, /statistical_metrics: null/);
    assert.match(src, /ai_analysis: \{ schema_version: EVIDENCE_SCHEMA_VERSION, evidence_report: report, extraction \}/);
    assert.match(src, /extractStoredDocument/);
    assert.match(src, /\/api\/documents\/extract/);
  });

  test('legacy rows are labelled as earlier-version records in the UI, never rendered as findings', () => {
    const list = read('src/components/b2b/DocumentReportList.tsx');
    assert.match(list, /data-testid="legacy-record-note"/);
    assert.match(list, /earlier version/i);
    assert.match(read('src/components/b2b/SharedBatchResults.tsx'), /readStoredReport/);
  });
});
