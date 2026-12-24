import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { finalizeGeneratedCv, repairGeneratedCv } = await import('../server/_lib/cvIntegrity.ts');
const { parseDocumentSections } = await import('../src/lib/documentParse.ts');

const LIVE_GUEST_CV = `PROFESSIONAL SUMMARY
I'm a junior support specialist with a focus on resolving customer tickets and documenting solutions. I ship clear status updates and thrive in a role that values careful writing and efficient ticket handling.

EXPERIENCE
- Responded to customer tickets promptly, ensuring timely resolution of issues.
- Documented fixes and processes to improve team knowledge and efficiency.
- Wrote clear and concise status updates for customers to keep them informed.

EDUCATION
[Your Degree]
[Your Institution]

SKILLS
- Customer support ticketing systems
- Clear and effective written communication`;

test('placeholder education lines are removed from a generated CV', () => {
  const repaired = repairGeneratedCv(LIVE_GUEST_CV);
  assert.doesNotMatch(repaired, /\[Your Degree\]/);
  assert.doesNotMatch(repaired, /\[Your Institution\]/);
  assert.doesNotMatch(repaired, /^EDUCATION$/m);
  assert.match(repaired, /PROFESSIONAL SUMMARY/);
  assert.match(repaired, /customer tickets/);
  const finalized = finalizeGeneratedCv(LIVE_GUEST_CV);
  assert.equal(finalized.ok, true);
});

test('a CV that is only placeholders is rejected', () => {
  const finalized = finalizeGeneratedCv('[Your Name]\n[Your Degree]\n[Your Institution]');
  assert.equal(finalized.ok, false);
});

test('document view hides placeholder-only education lines', () => {
  const sections = parseDocumentSections(LIVE_GUEST_CV);
  assert.equal(sections.some((section) => section.title === 'Education'), false);
  assert.equal(sections.some((section) => section.paragraphs.some((line) => line.includes('[Your'))), false);
});

test('CV generation refuses leftover placeholders and omits missing sections', () => {
  const route = fs.readFileSync(path.join(root, 'server/generate-cv.ts'), 'utf8');
  const tone = fs.readFileSync(path.join(root, 'server/_lib/tone.ts'), 'utf8');
  assert.match(route, /finalizeGeneratedCv/);
  assert.match(tone, /Never fill a missing section with a placeholder/);
  assert.match(tone, /\[Your Degree\]/);
});

test('ATS keyword matching uses whole-skill matching and does not suggest invented metrics', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/atsService.ts'), 'utf8');
  assert.match(src, /textContainsSkill\(resumeText, kw\)/);
  assert.doesNotMatch(src, /resumeText\.toLowerCase\(\)\.includes\(kw\)/);
  assert.doesNotMatch(src, /revenue by 30%/);
  assert.match(src, /Do not add figures you cannot support/);
});

test('guest dashboard does not claim credits are exhausted while a free proposal remains', () => {
  const dashboard = fs.readFileSync(path.join(root, 'src/pages/Dashboard.tsx'), 'utf8');
  const history = fs.readFileSync(path.join(root, 'src/components/dashboard/CreditActivityPanel.tsx'), 'utf8');
  assert.match(dashboard, /bypassesCredits \|\| guestProposalAvailable/);
  assert.match(dashboard, /guestProposalAvailable=\{guestProposalAvailable\}/);
  assert.match(history, /guestProposalAvailable \? t\.guestOut : t\.out/);
});

test('apply-queue matched skills are not filled from the job listing', () => {
  const client = fs.readFileSync(path.join(root, 'src/lib/opportunityFallback.ts'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server/opportunities.ts'), 'utf8');
  assert.match(client, /skills_matched: match\.matchedSkills,/);
  assert.doesNotMatch(client, /match\.matchedSkills\.length \? match\.matchedSkills : item\.skills/);
  assert.match(server, /skills_matched: scored\.matchedSkills,/);
});
