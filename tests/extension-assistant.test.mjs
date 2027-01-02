import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await import('../public/extension/page-state.js');
await import('../public/extension/analysis.js');
await import('../public/extension/generation.js');
await import('../public/extension/document-export.js');
const pageState = globalThis.SovereignPageState;
const analysis = globalThis.SovereignAnalysis;
const generation = globalThis.SovereignGeneration;
const exporter = globalThis.SovereignDocumentExport;
const fontBytes = new Uint8Array(readFileSync(join(root, 'public/extension/fonts/NotoSans-Regular.ttf')));

async function pdfText(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: bytes, disableWorker: true }).promise;
  let text = '';
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    text += `${content.items.map((item) => item.str).join(' ')}\n`;
  }
  return { text, pages: doc.numPages };
}

describe('extension permission reuse', () => {
  test('an already granted domain is reused without another request', () => {
    assert.deepEqual(pageState.permissionOutcome({
      url: 'https://jobs.example.test/roles/backend',
      alreadyGranted: true,
      userGesture: true,
    }), { action: 'reuse', origins: ['https://jobs.example.test/*'] });
  });

  test('a new domain is requested only from a user click', () => {
    assert.equal(pageState.permissionOutcome({
      url: 'https://other.example.test/jobs/1',
      alreadyGranted: false,
      userGesture: true,
    }).action, 'request');
    assert.equal(pageState.permissionOutcome({
      url: 'https://other.example.test/jobs/1',
      alreadyGranted: false,
      userGesture: false,
    }).action, 'need-click');
  });

  test('denied and revoked permission messages stay distinct from extraction failure', () => {
    const intended = { tabId: 3, url: 'https://jobs.example.test/roles/backend' };
    assert.match(pageState.decidePageRead({ intended, current: intended, permission: 'denied' }).reason, /until you allow it/);
    assert.match(pageState.decidePageRead({ intended, current: intended, permission: 'needed' }).reason, /Press Read current page again/);
    assert.match(pageState.decidePageRead({ intended, current: intended, permission: 'revoked' }).reason, /removed/);
    assert.doesNotMatch(pageState.decidePageRead({ intended, current: intended, permission: 'denied' }).reason, /could not read/i);
    assert.deepEqual(pageState.pageReadOrigins('https://jobs.example.test/roles/other'), ['https://jobs.example.test/*']);
    assert.deepEqual(pageState.pageReadOrigins('https://sovereignapp.pro/dashboard'), []);
  });

  test('manifest host access stays limited to Sovereign until the user grants a site', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'public/extension/manifest.json'), 'utf8'));
    assert.deepEqual(manifest.host_permissions, [
      'https://sovereignapp.pro/*',
      'https://www.sovereignapp.pro/*',
    ]);
    assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']);
    assert.equal(manifest.permissions.includes('tabs'), false);
    const sidepanel = readFileSync(join(root, 'public/extension/sidepanel.js'), 'utf8');
    assert.match(sidepanel, /chrome\.permissions\.request/);
    assert.match(sidepanel, /chrome\.permissions\.contains/);
    assert.match(sidepanel, /previouslyGranted \? 'revoked' : 'denied'/);
  });
});

describe('extension actions and analysis', () => {
  test('job, freelance, and CV actions stay limited to the detected content', () => {
    assert.deepEqual(pageState.actionsForPageType('job'), ['create-cv', 'create-application', 'match-cv', 'save', 'queue']);
    assert.deepEqual(pageState.actionsForPageType('freelance'), ['create-proposal', 'create-cv', 'match-cv', 'save', 'queue']);
    assert.deepEqual(pageState.actionsForPageType('cv'), ['analyze-cv', 'improve-cv', 'optimize-cv-for-job']);
    assert.deepEqual(pageState.actionsForPageType('business'), ['business-overview']);
    assert.deepEqual(pageState.actionsForPageType('general'), []);
    assert.equal(pageState.actionsForPageType('cv').includes('create-proposal'), false);
    assert.equal(pageState.actionsForPageType('business').includes('create-cv'), false);
  });

  test('local analysis uses extracted job evidence and does not invent a summary', () => {
    const result = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'job',
      title: 'Backend Engineer',
      company: 'Northwind Labs',
      location: 'Remote',
      budget: '$120,000',
      skills: ['Node.js', 'PostgreSQL'],
      responsibilities: 'Build APIs and keep the billing service reliable.',
      qualifications: 'Node.js and PostgreSQL are required.',
      description: 'Responsibilities: Build APIs. Requirements: Node.js and PostgreSQL.',
      structuredJob: { workArrangement: 'Remote', preferred: '', application: '' },
    });
    assert.match(result.heading, /Backend Engineer|Job opportunity/);
    assert.match(JSON.stringify(result), /Northwind Labs/);
    assert.match(JSON.stringify(result), /Node\.js/);
    assert.doesNotMatch(JSON.stringify(result), /generic summary/i);
  });

  test('a job list is not analyzed as a complete description', () => {
    const result = analysis.analyzeScan({
      state: 'selection',
      pageType: 'list',
      description: 'Open roles',
    });
    assert.equal(result.heading, 'Complete job description not found.');
  });

  test('Russian word-game analysis stays evidence-based and excludes Turkish UGC contamination', () => {
    const result = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'upwork',
      title: 'Word Game Play Testing in Russian',
      company: '',
      location: 'Turkey',
      budget: 'Hourly: $10.00 – $15.00',
      skills: ['Software QA'],
      skillTags: ['Russian', 'Translation', 'Software QA'],
      skillsSource: 'description',
      languages: ['Russian'],
      workload: 'Part-time project · less than a month · Less than 30 hours/week',
      responsibilities: 'Play test the game\nIdentify bugs\nProvide user-experience feedback',
      qualifications: 'Software QA experience and effective Russian communication.',
      description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience. The ideal candidate should have experience in software QA and be able to communicate effectively in Russian. The project is part-time and expected to last less than a month.',
      listingSource: 'detail',
      listingComplete: true,
      selectedListing: { id: 'word-game-ru', title: 'Word Game Play Testing in Russian' },
      structuredJob: {
        scope: 'Play test the word game and provide bug and UX feedback.',
        preferred: '',
        application: '',
        workArrangement: '',
        employmentType: '',
        languages: ['Russian'],
        workload: 'Part-time project · less than a month',
        skillTags: ['Russian', 'Translation', 'Software QA'],
        skillsSource: 'description',
      },
    });
    const blob = JSON.stringify(result);
    assert.match(result.heading, /Word Game Play Testing in Russian/);
    assert.match(blob, /Russian/);
    assert.match(blob, /Software QA/);
    assert.match(blob, /Hourly: \$10/);
    assert.match(blob, /Turkey/);
    assert.doesNotMatch(blob, /Greece/);
    assert.doesNotMatch(blob, /UGC creator/);
    assert.doesNotMatch(blob, /Fixed-price: \$10/);
    assert.match(blob, /Not found in this listing|skill tag/);
  });

  test('generation stays wired to the existing server routes and does not deduct credits locally', () => {
    const sidepanel = readFileSync(join(root, 'public/extension/sidepanel.js'), 'utf8');
    const background = readFileSync(join(root, 'public/extension/background.js'), 'utf8');
    assert.match(sidepanel, /GENERATE_CV/);
    assert.match(sidepanel, /GENERATE_PROPOSAL/);
    assert.match(sidepanel, /buildCvPayload/);
    assert.match(readFileSync(join(root, 'public/extension/generation.js'), 'utf8'), /existingCvText/);
    assert.match(sidepanel, /A candidate CV is needed/);
    assert.match(background, /\/api\/proposal/);
    assert.match(background, /\/api\/downloads\/authorize/);
    assert.doesNotMatch(sidepanel, /remainingCredits\s*[-+]=/);
    assert.match(sidepanel, /clearPrivateSession/);
    assert.match(sidepanel, /Account changed/);
  });
});

describe('extension document export', () => {
  const text = 'Backend Engineer\nNorthwind Labs\nBuilt Node.js services for billing.';
  const turkish = 'ş Ş ğ Ğ ı İ ç Ç ö Ö ü Ü';

  test('PDF export is a real PDF containing the document text', async () => {
    const pdf = Buffer.from(await exporter.buildPdf(text, { watermark: true, fontBytes }));
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf.toString('latin1'), /FontFile2/);
    assert.match(pdf.toString('latin1'), /NotoSans/);
    assert.match(pdf.toString('latin1'), /%%EOF/);
    const extracted = await pdfText(new Uint8Array(pdf));
    assert.match(extracted.text, /Backend Engineer/);
    assert.match(extracted.text, /Northwind Labs/);
  });

  test('PDF export preserves Turkish characters across pages', async () => {
    const longCv = [
      'Ayşe Çağlar',
      turkish,
      'İş deneyimi',
      'Kıdemli yazılım mühendisi, Northwind Labs.',
      ...Array.from({ length: 48 }, (_, index) => `Madde ${index + 1}: uzun Türkçe CV satırı ğüşıöç.`),
    ].join('\n');
    const pdf = Buffer.from(await exporter.buildPdf(longCv, { watermark: true, fontBytes }));
    const extracted = await pdfText(new Uint8Array(pdf));
    assert.ok(extracted.pages >= 2);
    assert.match(extracted.text, /Ayşe Çağlar/);
    for (const char of turkish.split(' ')) assert.match(extracted.text, new RegExp(char));
    assert.doesNotMatch(extracted.text, /\?/);
    assert.match(extracted.text, /Sovereign/);
  });

  test('an empty PDF still opens as a valid document', async () => {
    const pdf = Buffer.from(await exporter.buildPdf('', { watermark: false, fontBytes }));
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const extracted = await pdfText(new Uint8Array(pdf));
    assert.equal(extracted.pages, 1);
  });

  test('PDF export marks unsupported characters instead of dropping them', async () => {
    const pdf = Buffer.from(await exporter.buildPdf('Role 😀 owner', { watermark: false, fontBytes }));
    const extracted = await pdfText(new Uint8Array(pdf));
    assert.match(extracted.text, /Role/);
    assert.match(extracted.text, /\[U\+1F600\]/);
    assert.doesNotMatch(extracted.text, /\?/);
  });

  test('DOCX export is a real Office document containing the document text', () => {
    const docx = Buffer.from(exporter.buildDocx(`${text}\n${turkish}`, { watermark: false }));
    assert.equal(docx.subarray(0, 2).toString(), 'PK');
    assert.match(docx.toString('utf8'), /word\/document\.xml/);
    assert.match(docx.toString('utf8'), /Built Node\.js services for billing/);
    assert.match(docx.toString('utf8'), /ş Ş ğ Ğ ı İ ç Ç ö Ö ü Ü/);
  });

  test('a long DOCX keeps Turkish paragraphs and the edited text', () => {
    const body = ['Ayşe Çağlar', turkish, ...Array.from({ length: 40 }, (_, index) => `Madde ${index + 1}: iş deneyimi`)].join('\n');
    const docx = Buffer.from(exporter.buildDocx(`${body}\nEdited line`, { watermark: true }));
    const xml = docx.toString('utf8');
    assert.match(xml, /Ayşe Çağlar/);
    assert.match(xml, /Edited line/);
    assert.match(xml, /Sovereign/);
    assert.equal((xml.match(/<w:p>/g) || []).length > 40, true);
  });
});

describe('extension generation contract', () => {
  test('CV and proposal payloads follow the existing server field names and limits', () => {
    const cv = generation.buildCvPayload({
      action: 'create-cv',
      targetRole: 'Backend Engineer',
      targetCompany: 'Northwind Labs',
      jobDescription: 'Responsibilities\nBuild APIs.\nRequirements\nNode.js is required.',
      cvText: 'Ayşe Çağlar\nWork experience\nNorthwind Labs, 2019-2025.',
    });
    assert.equal(cv.payload.mode, 'optimize');
    assert.equal(cv.payload.targetRole, 'Backend Engineer');
    assert.match(cv.payload.existingCvText, /Northwind Labs/);
    assert.ok(cv.payload.jobDescription.length <= 5000);
    assert.ok(cv.payload.existingCvText.length <= 10000);

    const proposal = generation.buildProposalPayload({
      title: 'API project',
      company: 'Harbor Studio',
      jobDescription: 'Scope of work\nConnect the billing API.',
      cvText: 'Work experience\nBuilt Node.js services.',
      pageUrl: 'https://jobs.example.test/project',
      skills: ['Node.js'],
      experience: 'Built Node.js services.',
      hourlyRate: '40',
      deliverables: ['Document the handoff for the client team.'],
    });
    assert.equal(proposal.payload.userProfile.hourly_rate, '40');
    assert.ok(proposal.payload.cvText.length <= 6000);
    assert.ok(proposal.payload.jobDescription.length <= 8000);
    assert.match(proposal.payload.cvText, /Node\.js/);
  });

  test('long CV preparation keeps experience and skills ahead of later sections', () => {
    const cv = [
      'Ayşe Çağlar',
      'Professional summary',
      'Summary text. '.repeat(80),
      'Work experience',
      'Northwind Labs senior engineer. '.repeat(40),
      'Skills',
      'Node.js, PostgreSQL',
      'Education',
      'Computer engineering',
      'Interests',
      'Long hobby notes. '.repeat(200),
    ].join('\n');
    const prepared = generation.prepareCvText(cv, 6000);
    assert.equal(prepared.truncated, true);
    assert.match(prepared.text, /Northwind Labs/);
    assert.match(prepared.text, /Node\.js/);
    assert.match(prepared.text, /Computer engineering/);
    assert.match(prepared.text, /server limit/);
    assert.match(prepared.text, /Shortened or omitted/);
    assert.ok(prepared.text.length <= 6000);
    assert.doesNotMatch(prepared.text, /invented employer/i);
  });

  test('oversized experience does not silently drop skills, education, or the candidate name', () => {
    const cv = [
      'Ayşe Çağlar',
      'Work experience',
      ...Array.from({ length: 120 }, (_, index) => `Role ${index} at Northwind Labs building payment APIs with Node.js and PostgreSQL.`),
      'Skills',
      'Node.js, PostgreSQL, TypeScript',
      'Education',
      'Computer engineering, 2018',
      'Certifications',
      'AWS associate',
    ].join('\n');
    const prepared = generation.prepareCvText(cv, 6000);
    assert.equal(prepared.truncated, true);
    assert.match(prepared.text, /Ayşe Çağlar/);
    assert.match(prepared.text, /Node\.js, PostgreSQL, TypeScript/);
    assert.match(prepared.text, /Computer engineering, 2018/);
    assert.match(prepared.text, /Work experience/);
    assert.match(prepared.text, /Shortened or omitted: Work experience/);
    assert.ok(prepared.text.length <= 6000);
  });

  test('long job preparation keeps responsibilities and required qualifications', () => {
    const job = [
      'About the company',
      'Company history. '.repeat(220),
      'Responsibilities',
      'Build payment APIs and keep billing reliable.',
      'Requirements',
      'Node.js and PostgreSQL are required.',
      'Nice to have',
      'Hobby notes. '.repeat(220),
    ].join('\n');
    const prepared = generation.prepareJobText(job, 5000);
    assert.equal(prepared.truncated, true);
    assert.match(prepared.text, /Build payment APIs/);
    assert.match(prepared.text, /Node\.js and PostgreSQL are required/);
    assert.match(prepared.text, /server limit/);
    assert.ok(prepared.text.length <= 5000);
  });

  test('proposal preparation does not repeat opportunity fields already in the description', () => {
    const proposal = generation.buildProposalPayload({
      title: 'API project',
      company: 'Harbor Studio',
      jobDescription: 'API project for Harbor Studio. Scope of work: connect the billing API and document the handoff.',
      cvText: 'Work experience\nBuilt Node.js services.',
      pageUrl: 'https://jobs.example.test/project',
    });
    assert.equal(proposal.payload.jobDescription.split('API project').length - 1, 1);
    assert.equal(proposal.payload.jobDescription.split('Harbor Studio').length - 1, 1);
  });

  test('generated text is read from the existing server response fields', () => {
    assert.equal(generation.readGeneratedText({ cv: 'A'.repeat(40) }, ['cv', 'proposal']).length, 40);
    assert.equal(generation.readGeneratedText({ proposalText: 'B'.repeat(40) }, ['proposal', 'proposalText']).length, 40);
    assert.equal(generation.readGeneratedText({ cv: 'short' }, ['cv']), '');
  });

  test('generation replies fail closed for auth, entitlement, and malformed responses', () => {
    assert.match(generation.interpretGenerationReply({ success: false, error: 'Session expired, please sign in' }, ['cv']).error, /Session expired/);
    assert.match(generation.interpretGenerationReply({ success: false, error: 'Insufficient credits' }, ['cv']).error, /credits or entitlement/);
    assert.equal(generation.interpretGenerationReply({ success: true, data: { cv: 'too short' } }, ['cv']).ok, false);
    assert.equal(generation.interpretGenerationReply({ success: true, data: {} }, ['proposal', 'proposalText']).error, 'Sovereign returned no document text.');
    assert.equal(generation.interpretGenerationReply({ success: true, data: { proposalText: 'P'.repeat(40) } }, ['proposal', 'proposalText']).text.length, 40);
    assert.equal(generation.generationStillCurrent(2, 3, 'a@example.test', 'a@example.test'), false);
    assert.equal(generation.generationStillCurrent(2, 2, 'a@example.test', 'b@example.test'), false);
    assert.equal(generation.generationStillCurrent(2, 2, 'a@example.test', 'a@example.test'), true);
  });
});

describe('extension user journeys', () => {
  test('job, freelance, CV, business, and general journeys expose only matching actions', () => {
    const job = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'job',
      title: 'Backend Engineer',
      company: 'Northwind Labs',
      skills: ['Node.js'],
      responsibilities: 'Build APIs.',
      qualifications: 'Node.js is required.',
      description: 'Responsibilities: Build APIs.',
      structuredJob: {},
    });
    assert.match(job.heading, /Job opportunity: Backend Engineer/);
    assert.deepEqual(pageState.actionsForPageType('job').slice(0, 2), ['create-cv', 'create-application']);

    const freelance = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'freelance',
      title: 'API project',
      company: 'Harbor Studio',
      budget: '$1,500',
      responsibilities: 'Connect the billing API.',
      qualifications: 'Node.js is required.',
      description: 'Project description: connect the billing API.',
      structuredJob: { scope: 'Connect the billing API and document the handoff.' },
    });
    assert.match(freelance.heading, /Freelance opportunity: API project/);
    assert.equal(pageState.actionsForPageType('freelance')[0], 'create-proposal');

    const cv = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'cv',
      title: 'Ayşe Çağlar',
      description: 'Professional summary. Work experience at Northwind Labs.',
      cvSections: { summary: 'Backend engineer.', experience: 'Northwind Labs', education: '', skills: 'Node.js', certifications: '' },
    });
    assert.equal(cv.heading, 'CV detected.');
    assert.deepEqual(pageState.actionsForPageType('cv'), ['analyze-cv', 'improve-cv', 'optimize-cv-for-job']);

    const business = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'business',
      title: 'Northwind Labs',
      business: { name: 'Northwind Labs', description: 'Billing software for operations teams.' },
    });
    assert.equal(business.heading, 'Business page detected.');
    assert.deepEqual(pageState.actionsForPageType('business'), ['business-overview']);

    const general = analysis.analyzeScan({
      state: 'extracted',
      pageType: 'general',
      title: 'Weeknight pasta notes',
      url: 'https://example.test/pasta',
      description: 'This cooking article explains tomatoes, olive oil, and a short simmer. It is not a job listing.',
    });
    assert.equal(general.heading, 'General page analyzed.');
    assert.equal(general.kind, 'general');
    assert.deepEqual(pageState.actionsForPageType('general'), []);

    const insufficientGeneral = analysis.analyzeScan({
      state: 'insufficient',
      pageType: 'general',
      stateLabel: 'This page was read, but there is not enough readable text to analyze.',
    });
    assert.equal(insufficientGeneral.heading, 'No analyzable content found.');
  });

  test('conservative CV splitting keeps one multi-section CV together and separates explicit candidate documents', () => {
    const single = pageState.splitCvBlocks([
      'Curriculum Vitae',
      'Alex Rivera',
      'Professional summary',
      'Backend engineer with documented Node.js work.',
      'Work experience',
      'Northwind Labs, 2021-2024. Built billing APIs.',
      'Education',
      'BSc Computer Science',
      'Skills',
      'Node.js, PostgreSQL, TypeScript',
    ].join('\n'));
    assert.equal(single.blocks.length, 1);
    assert.equal(single.uncertain, false);

    const multi = pageState.splitCvBlocks([
      'Curriculum Vitae - Alex Rivera',
      'Professional summary. Backend engineer with documented Node.js work at Northwind Labs from 2021 to 2024.',
      'Work experience. Built billing APIs and wrote integration tests for the payments team.',
      'Education. BSc Computer Science. Skills: Node.js, PostgreSQL.',
      'Curriculum Vitae - Sam Chen',
      'Professional summary. Product designer with documented Figma systems work at Harbor Studio.',
      'Work experience. Led checkout redesign and documented accessibility fixes for mobile clients.',
      'Education. BA Design. Skills: Figma, research, prototyping.',
    ].join('\n'));
    assert.equal(multi.blocks.length, 2);
    assert.match(multi.blocks[0].text, /Alex Rivera/);
    assert.match(multi.blocks[1].text, /Sam Chen/);
    assert.doesNotMatch(multi.blocks[0].text, /Sam Chen/);
  });

  test('generation and export stay guarded against duplicate clicks, missing CVs, and account changes', () => {
    const sidepanel = readFileSync(join(root, 'public/extension/sidepanel.js'), 'utf8');
    const background = readFileSync(join(root, 'public/extension/background.js'), 'utf8');
    assert.match(sidepanel, /if \(state\.generating\) return/);
    assert.match(sidepanel, /A candidate CV is needed/);
    assert.match(sidepanel, /clearPrivateSession/);
    assert.match(sidepanel, /generationStillCurrent/);
    assert.match(sidepanel, /Session expired/);
    assert.match(sidepanel, /documentText/);
    assert.match(sidepanel, /\$\('documentText'\)\.value \|\| state\.document/);
    assert.match(background, /Authorization = `Bearer \$\{session\.accessToken\}`/);
    assert.match(background, /Content-Type': 'application\/json'/);
    assert.doesNotMatch(sidepanel, /remainingCredits\s*[-+]=/);
  });
});
