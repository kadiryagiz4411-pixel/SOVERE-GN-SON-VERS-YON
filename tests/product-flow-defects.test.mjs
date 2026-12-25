import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const { finalizeGeneratedProposal, generatedDraftFactsOk } = await import('../server/_lib/cvIntegrity.ts');
const { analyzeATSMatch } = await import('../src/services/atsService.ts');

test('a proposal may repeat the candidate hourly rate from the profile', () => {
  const proposal = finalizeGeneratedProposal(
    'I can take this support-writing brief at $45/hr and start with a documented ticket review this week.',
    'Support writer\n$45/hr\n45',
    'Need a support writer for ticket documentation.',
  );
  assert.equal(proposal.ok, true);
});

test('Smart Match drops a cover letter that invents a metric', () => {
  assert.equal(
    generatedDraftFactsOk('I raised retention by 41% for the last client.', 'React TypeScript', 'Need a React dashboard.'),
    false,
  );
  assert.equal(
    generatedDraftFactsOk('I build React dashboards and can start with the chart work.', 'React TypeScript', 'Need a React dashboard.'),
    true,
  );
  assert.match(read('server/_lib/smartMatch.ts'), /generatedDraftFactsOk\(result\.coverLetter/);
});

test('ATS scoring uses the full resume and does not flag ordinary words as tables', async () => {
  const resume = `${'I write support replies and document fixes. '.repeat(120)} I also keep an iconic paragraph about customer updates.`;
  const job = 'Need someone to write support replies, document fixes, and send customer updates.';
  const result = await analyzeATSMatch(resume, job, false);
  assert.equal(result.formattingErrors.some((item) => item.issue === 'Possible table or image content'), false);
  assert.match(read('src/services/atsService.ts'), /compareDocumentTerms\(jdText, resumeText\)|deterministicScore\(\s*resumeText/);
  assert.doesNotMatch(read('src/services/atsService.ts'), /trimForLLM/);
});

test('optimizer, ATS rewrite, export, and agency parsing stay on the checked paths', () => {
  assert.match(read('src/pages/Dashboard.tsx'), /freeAllowanceRemaining\(profile, 'cv'\)/);
  assert.match(read('src/pages/Dashboard.tsx'), /guestCanAct\('cv'\)/);
  assert.match(read('src/components/dashboard/CVOptimizerModal.tsx'), /canUseIncludedCv/);
  assert.doesNotMatch(read('src/components/dashboard/CVOptimizerModal.tsx'), /Additional issue hidden until unlock/);
  assert.match(read('src/components/ATSAnalyzer.tsx'), /Sign in to rewrite resume bullets/);
  assert.doesNotMatch(read('src/components/ATSAnalyzer.tsx'), /hardSkillGaps\.length \* 8/);
  assert.doesNotMatch(read('src/components/ATSAnalyzer.tsx'), /include \{Math\.min\(15, result\.hardSkillGaps\.length\)\} missing keywords/);
  assert.match(read('src/lib/cvExport.ts'), /isPaid: false, \.\.\.options, fileName, type: 'cv'/);
  assert.doesNotMatch(read('src/lib/cvExport.ts'), /type: 'cv', isPaid: true/);
  assert.match(read('src/lib/cvExport.ts'), /w:color w:val="111111"/);
  assert.match(read('src/services/b2bEvaluationEngine.ts'), /readDocumentText\(file\)/);
  assert.doesNotMatch(read('src/services/b2bEvaluationEngine.ts'), /c >= 0x20 && c < 0x7f/);
  assert.doesNotMatch(read('src/components/dashboard/SmartMatchPanel.tsx'), /Saved to your Application Pipeline/);
  assert.match(read('src/components/dashboard/SmartMatchPanel.tsx'), /3 analyses per day/);
  assert.doesNotMatch(read('src/pages/Install.tsx'), /Works offline\. Generate proposals anywhere/);
  assert.match(read('src/pages/Dashboard.tsx'), /Card payments are temporarily unavailable/);
  assert.doesNotMatch(read('src/components/dashboard/CVOptimizerModal.tsx'), /isPaid: true, type: 'cv'/);
});

test('free CV exports keep the watermark on the last PDF page and in DOCX', () => {
  const source = read('src/lib/cvExport.ts');
  assert.match(source, /drawPageFooter\(doc, showWatermark, pageNum\.value\);\r?\n  paperExport = false;/);
  assert.match(source, /const footerXml = buildDocxFooter\(!opts\.isPaid\);/);
  assert.doesNotMatch(source, /buildDocxFooter\(cvPaper \? false/);
});

test('optimizer rewrite shows the delivered CV and does not invent a zero score', () => {
  const modal = read('src/components/dashboard/CVOptimizerModal.tsx');
  assert.match(modal, /isPaid=\{canUnlock \|\| rewriteDelivered\}/);
  assert.match(modal, /optimizedScore=\{score\}/);
  assert.doesNotMatch(modal, /optimizedScore=\{score \?\? 0\}/);
});

test('signed-in ATS teaser analyzes the full CV and returns every flaw', () => {
  const teaser = read('supabase/functions/ats-teaser/index.ts');
  assert.match(teaser, /cvText\.trim\(\)\.slice\(0, 20000\)/);
  assert.doesNotMatch(teaser, /slice\(0, 6000\)/);
  assert.match(teaser, /visible_flaws: allFlaws/);
  assert.doesNotMatch(teaser, /allFlaws\.slice\(0, 2\)/);
});

test('proposal and CV fact checks accept the candidate rate and do not treat a typed target as employment', () => {
  assert.match(read('server/proposal.ts'), /const parsedRate =/);
  assert.doesNotMatch(read('server/generate-cv.ts'), /targetRole,\r?\n        targetCompany,/);
  assert.match(read('server/generate-cv.ts'), /: String\(existingCvText \|\| ''\)/);
  assert.match(read('src/pages/CVBuilder.tsx'), /readDocumentText\(file\)/);
});

test('dead growth, guest share, free-plan blur, and plan gates match the server', () => {
  assert.match(read('src/pages/Dashboard.tsx'), /searchParams\.get\('rewrite'\) === '1'/);
  assert.match(read('src/pages/Dashboard.tsx'), /Sign in to create a share link/);
  assert.doesNotMatch(read('src/pages/Dashboard.tsx'), /proposalViewsUsed > FREE_VIEW_LIMIT/);
  assert.match(read('src/pages/Dashboard.tsx'), /isProPlan\(currentPlan\)/);
  assert.match(read('src/pages/CVAnalyzer.tsx'), /required="elite"/);
  assert.match(read('src/components/ProtectedRoute.tsx'), /email_confirmed_at/);
  assert.match(read('src/pages/Auth.tsx'), /sessionEmailConfirmed\(signedIn\.session\)/);
  assert.doesNotMatch(read('src/pages/Auth.tsx'), /sessionEmailConfirmed\(signedIn\)/);
  assert.match(read('server/billing/checkout.ts'), /rejected: 'invalid'/);
  assert.match(read('server/billing/webhook.ts'), /user\.emailConfirmed/);
  assert.match(read('server/billing/portal.ts'), /email_unconfirmed/);
  assert.match(read('server/org/invite-email.ts'), /email_unconfirmed/);
  assert.match(read('supabase/functions/_shared/b2bAccess.ts'), /email_unconfirmed/);
  assert.match(read('supabase/functions/generate-job-recommendations/index.ts'), /plan_type, subscription_tier/);
  assert.match(read('src/lib/apiKeyResolver.ts'), /return readStoredByok\(\)/);
  assert.doesNotMatch(read('src/lib/apiKeyResolver.ts'), /VITE_OPENAI_API_KEY/);
  assert.match(read('supabase/functions/manage-subscription/index.ts'), /email_confirmed_at/);
  assert.match(read('server/growth/router.ts'), /auth.kind === 'invalid'/);
  assert.match(read('server/_lib/aiGate.ts'), /operation === 'optimize_proposal'/);
  assert.match(read('server/extension/refresh.ts'), /email_unconfirmed/);
  assert.match(read('src/components/settings/AccountEnginePanel.tsx'), /manage-subscription/);
  assert.match(read('src/components/dashboard/JobRecommendations.tsx'), /isProPlan\(plan\)/);
  assert.match(read('src/pages/Dashboard.tsx'), /hasToneOptimization/);
  assert.match(read('src/lib/documentText.ts'), /more than 20 pages/);
  assert.match(read('supabase/functions/email-webhook/index.ts'), /success: sent/);
});

test('a proposal cannot claim employment that appears only in the job post', () => {
  const invented = finalizeGeneratedProposal(
    'I worked at Northwind and can start with the ticket handoff this week. The first step is a short review of the current queue.',
    'Support specialist who answers tickets.',
    'Northwind needs a support specialist for the ticket queue.',
  );
  assert.equal(invented.ok, false);
  const client = finalizeGeneratedProposal(
    'Hi, I read the Northwind support brief and can start with the ticket handoff this week. The first step is a short review of the current queue.',
    '',
    'Northwind needs a support specialist for the ticket queue.',
  );
  assert.equal(client.ok, true, client.ok ? '' : client.reason);
});

test('a proposal still cannot borrow a metric that appears only in the job post', () => {
  const proposal = finalizeGeneratedProposal(
    'I can reduce ticket backlog by 40% in the first month.',
    'Support writer\nDocumented ticket replies.',
    'Need a support writer who can reduce ticket backlog by 40%.',
  );
  assert.equal(proposal.ok, false);
});
