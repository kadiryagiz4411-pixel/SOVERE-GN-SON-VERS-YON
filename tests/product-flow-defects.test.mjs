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
