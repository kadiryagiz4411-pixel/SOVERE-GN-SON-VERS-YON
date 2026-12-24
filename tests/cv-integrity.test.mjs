import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { finalizeGeneratedCv, finalizeGeneratedProposal, orderProposalDraft, repairGeneratedCv } = await import('../server/_lib/cvIntegrity.ts');
const { sanitizeAiText } = await import('../server/_lib/sanitize.ts');
const { armorResume } = await import('../src/services/resumeArmor.ts');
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
  const finalized = finalizeGeneratedCv(LIVE_GUEST_CV, LIVE_GUEST_CV);
  assert.equal(finalized.ok, true);
});

test('a proposal close written before the plan is moved after the bullets', () => {
  const ordered = orderProposalDraft(`You've got a backlog of customer tickets that need attention.
I can step in and document the fixes.
Here's how I'd handle the first week:
Let's hop on a quick call this week to discuss how I can help.
- Review all open tickets
- Document fixes`);
  const closeAt = ordered.indexOf('quick call');
  const bulletAt = ordered.indexOf('Review all open tickets');
  assert.ok(bulletAt >= 0 && closeAt > bulletAt);
});

test('a CV that is only placeholders is rejected', () => {
  const finalized = finalizeGeneratedCv('[Your Name]\n[Your Degree]\n[Your Institution]', 'Alex Rivera, support specialist');
  assert.equal(finalized.ok, false);
});

test('the security-test CV fixture stays grounded in its source text', () => {
  const finalized = finalizeGeneratedCv(
    'Experienced engineer. Built and shipped three production systems.',
    'Ten years building payment systems at scale.',
  );
  assert.equal(finalized.ok, true, finalized.ok ? '' : finalized.reason);
});

test('a generated CV is rejected when there is no source to check it against', () => {
  const finalized = finalizeGeneratedCv('PROFESSIONAL SUMMARY\nSupport specialist who documents ticket fixes for the next shift.');
  assert.equal(finalized.ok, false);
});

test('a generated CV cannot add an employer, school, or skill that the source does not contain', () => {
  const source = 'Alex Rivera\nSupport Specialist, Northwind, 2021\nAnswered customer tickets.\nSkills: ticketing';
  const employer = finalizeGeneratedCv(`${source}\nEXPERIENCE\nSupport Specialist at Google\n- Answered customer tickets.`, source);
  assert.equal(employer.ok, false);
  const school = finalizeGeneratedCv(`${source}\nEDUCATION\nState University`, source);
  assert.equal(school.ok, false);
  const skill = finalizeGeneratedCv(`${source}\nSKILLS\n- Python\n- ticketing`, source);
  assert.equal(skill.ok, false);
  const kept = finalizeGeneratedCv(`${source}\nEXPERIENCE\nSupport Specialist at Northwind\n- Answered customer tickets.\nSKILLS\n- ticketing`, source);
  assert.equal(kept.ok, true);
});

test('a proposal may name the client from the job description when the profile is empty', () => {
  const proposal = finalizeGeneratedProposal(
    'Hi, I read the Northwind support brief and can start with the ticket handoff this week. The first step is a short review of the current queue.',
    '',
    'Northwind needs a support specialist for the ticket queue.',
  );
  assert.equal(proposal.ok, true, proposal.ok ? '' : proposal.reason);
  const invented = finalizeGeneratedProposal(
    'Hi, I studied at State University and can start with the ticket handoff this week. The first step is a short review of the current queue.',
    '',
    'Northwind needs a support specialist for the ticket queue.',
  );
  assert.equal(invented.ok, false);
});

test('generated CVs drop repeated bullets and reject figures that were not in the source', () => {
  const source = 'Alex Rivera\nSupport Specialist, Northwind, 2021\nAnswered customer tickets.';
  const repeated = finalizeGeneratedCv(`${source}\nEXPERIENCE\n- Answered customer tickets.\n- Answered customer tickets.\n- Documented the fix for the next shift.`, source);
  assert.equal(repeated.ok, true);
  if (repeated.ok) assert.equal(repeated.cv.match(/^- Answered customer tickets\.$/gm)?.length, 1);

  const invented = finalizeGeneratedCv(`${source}\nEXPERIENCE\n- Cut ticket backlog by 40%.\n- Answered customer tickets.`, source);
  assert.equal(invented.ok, false);

  const kept = finalizeGeneratedCv('Alex Rivera\nSupport Specialist\nCut ticket backlog by 40% while documenting fixes for the next shift.', 'Cut ticket backlog by 40%');
  assert.equal(kept.ok, true);
});

test('generated CVs reject a repeated section header', () => {
  const finalized = finalizeGeneratedCv(
    'PROFESSIONAL SUMMARY\nSupport specialist with ticket experience.\nEXPERIENCE\n- Answered tickets.\nEXPERIENCE\n- Documented fixes.',
    'Support specialist with ticket experience. Answered tickets. Documented fixes.',
  );
  assert.equal(finalized.ok, false);
});

test('proposals reject guarantees, invented links, and repeated sentences', () => {
  const source = 'I document customer tickets and write clear status updates. The client needs a support writer. https://example.com/brief';
  const good = finalizeGeneratedProposal(
    'Your ticket queue needs a writer who already documents fixes. I write clear status updates and keep the next shift able to continue the work. The first milestone is a documented backlog review.',
    source,
  );
  assert.equal(good.ok, true);

  const guaranteed = finalizeGeneratedProposal(
    'Your ticket queue needs a writer who already documents fixes. I guarantee you will be hired for this support role after the first review.',
    source,
  );
  assert.equal(guaranteed.ok, false);

  const inventedLink = finalizeGeneratedProposal(
    'Your ticket queue needs a writer who already documents fixes. See the portfolio at https://invented.example/work for the same ticket writing.',
    source,
  );
  assert.equal(inventedLink.ok, false);

  const repeated = finalizeGeneratedProposal(
    'Your ticket queue needs a writer who already documents fixes for the next shift. Your ticket queue needs a writer who already documents fixes for the next shift.',
    source,
  );
  assert.equal(repeated.ok, false);
});

test('an all-caps skills line stays in the exported document', () => {
  const sections = parseDocumentSections('SKILLS\nJAVASCRIPT, REACT, NODE.JS\nEXPERIENCE\n- Answered tickets.');
  const text = sections.flatMap((section) => [section.title, ...section.paragraphs, ...section.bullets]).join('\n');
  assert.match(text, /JAVASCRIPT, REACT, NODE\.JS|Javascript, React, Node\.Js/i);
});

test('a proposal cannot borrow a metric that appears only in the job post', () => {
  const proposal = finalizeGeneratedProposal(
    'I cut churn by 23% for the last support team and can start with a documented ticket review this week.',
    'Support writer who documents ticket fixes.',
    'The role needs someone who cut churn by 23%.',
  );
  assert.equal(proposal.ok, false);
});

test('document view hides placeholder-only education lines', () => {
  const sections = parseDocumentSections(LIVE_GUEST_CV);
  assert.equal(sections.some((section) => section.title === 'Education'), false);
  assert.equal(sections.some((section) => section.paragraphs.some((line) => line.includes('[Your'))), false);
});

test('CV DOCX contact lines follow the paper header instead of a dark bar', () => {
  const src = fs.readFileSync(path.join(root, 'src/lib/cvExport.ts'), 'utf8');
  assert.match(src, /const contactColor = paper \? '334155' : '94A3B8'/);
  assert.match(src, /w:fill="\$\{headerFill\}"/);
  assert.doesNotMatch(src, /contactParts[\s\S]{0,280}w:fill="191919"/);
});

test('CV generation refuses leftover placeholders and omits missing sections', () => {
  const route = fs.readFileSync(path.join(root, 'server/generate-cv.ts'), 'utf8');
  const tone = fs.readFileSync(path.join(root, 'server/_lib/tone.ts'), 'utf8');
  assert.match(route, /finalizeGeneratedCv\(sanitized, candidateSource\)/);
  assert.match(fs.readFileSync(path.join(root, 'server/proposal.ts'), 'utf8'), /finalizeGeneratedProposal/);
  assert.match(fs.readFileSync(path.join(root, 'server/proposal.ts'), 'utf8'), /rateText/);
  assert.match(tone, /Never fill a missing section with a placeholder/);
  assert.match(tone, /\[Your Degree\]/);
});

test('ATS keyword matching uses whole-skill matching and does not suggest invented metrics', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/atsService.ts'), 'utf8');
  assert.match(src, /compareDocumentTerms\(jdText, resumeText\)/);
  assert.doesNotMatch(src, /resumeText\.toLowerCase\(\)\.includes\(kw\)/);
  assert.doesNotMatch(src, /revenue by 30%/);
  assert.match(src, /Do not add figures you cannot support/);
  assert.doesNotMatch(src, /api\.openai\.com/);
  assert.match(src, /\/api\/ats-narrative/);
  assert.match(src, /mode: "ats-fix"/);
  assert.doesNotMatch(src, /mode: "ats-narrative"/);
});

test('sanitizer keeps real artificial-intelligence wording and does not invent a closer', () => {
  assert.match(sanitizeAiText('Built artificial intelligence tools for support tickets.'), /artificial intelligence/);
  assert.doesNotMatch(sanitizeAiText('Looking forward to hearing from you.'), /talk this week/);
});

test('resume armor does not claim missing skills were embedded', () => {
  const result = armorResume('Alex\nAnswered customer tickets and documented fixes.', 'Need Python and ticket handling.');
  assert.doesNotMatch(result.armored, /Embedded|Ready on|measurable outcome/);
  assert.match(result.armored, /Not evidenced yet/);
});

test('guest dashboard greets visitors without calling them returning members', () => {
  const src = fs.readFileSync(path.join(root, 'src/pages/Dashboard.tsx'), 'utf8');
  assert.match(src, /welcomeGuest: 'Welcome'/);
  assert.match(src, /welcomeGuest \?\? 'Welcome'/);
});

test('mobile dashboard feature descriptions wrap instead of forcing a wide nowrap line', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/components/dashboard/FeaturePanel.tsx'), 'utf8'), /mt-0\.5 truncate/);
  assert.match(fs.readFileSync(path.join(root, 'src/components/dashboard/FeaturePanel.tsx'), 'utf8'), /break-words/);
  assert.match(fs.readFileSync(path.join(root, 'src/components/AppShell.tsx'), 'utf8'), /min-w-0 flex-1 overflow-x-clip/);
});

test('guest dashboard does not claim credits are exhausted while a free proposal remains', () => {
  const dashboard = fs.readFileSync(path.join(root, 'src/pages/Dashboard.tsx'), 'utf8');
  const history = fs.readFileSync(path.join(root, 'src/components/dashboard/CreditActivityPanel.tsx'), 'utf8');
  assert.match(dashboard, /bypassesCredits \|\| guestAllowanceAvailable/);
  assert.match(dashboard, /guestCanAct\('cv'\)/);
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
