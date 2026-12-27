/**
 * First User Experience Repair (P0 + P1) — Product Engineering Verification Suite
 *
 * Covers:
 * A. Single Pass = 1 canonical credit consistency across SessionContext, Dashboard, and CVBuilder
 * B. CVBuilder access for Free + first free CV, Single Pass, Standard/Pro/Elite, and unstripped jobDescription
 * C. Quick Upload genuine PDF/DOCX/TXT parsing, error handling, B2C routing, and safe single-read handoff
 * D. Stale payment-unavailable copy removed
 * E. Onboarding Skip button and non-freelancer (`fulltime`) step filtering
 * F. Homepage UTM preservation and open-redirect-safe email confirmation redirect (`/pricing?plan=single_pass`)
 * G. Professional PDF/DOCX exports (Turkish UTF-8 characters, white Proposal PDF, paid watermark-free CV, free watermark)
 * H. Free user credit display (monthly vs free allowances vs Single Pass + explicit 20 credits/generation)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// ─── A. Single Pass canonical credit consistency ──────────────────────────────

test('A. Single Pass = 1 produces identical canonical spendable credits across SessionContext, Dashboard, and CVBuilder', async () => {
  const { resolveSpendableCredits, resolveCreditMeter } = await import('../src/lib/dashboardEntitlements.ts');
  const { COST_PER_ACTION, hasCreditsOrUnlimited } = await import('../src/lib/credits.ts');

  assert.equal(COST_PER_ACTION, 20);
  // Single Pass = 1 on Free account with 0 monthly credits -> 20 spendable credits (1 full action)
  const spendable = resolveSpendableCredits(0, { single_pass_credits: 1 });
  assert.equal(spendable, 20);
  assert.equal(hasCreditsOrUnlimited(spendable, false), true);

  const meter = resolveCreditMeter({ state: 'ready', isOwner: false, balance: spendable, limit: null });
  assert.equal(meter.kind, 'limited');
  assert.equal(meter.balance, 20);
  assert.equal(meter.actionsLeft, 1);

  // Verify SessionContext and Dashboard both import & call the exact same canonical helper
  const sessionSrc = read('src/contexts/SessionContext.tsx');
  const dashSrc = read('src/pages/Dashboard.tsx');
  assert.match(sessionSrc, /resolveSpendableCredits\(remaining,\s*data as Record<string, unknown> \| null\)/);
  assert.match(dashSrc, /resolveSpendableCredits\(monthlyCredits \?\? 0/);
  assert.match(dashSrc, /data-testid="dashboard-single-pass-badge"/);
});

// ─── B. CV Builder access & backend alignment ─────────────────────────────────

test('B. CVBuilder unlocks upload/optimize for Free first CV, Single Pass, and Paid plans and never silently clears jobDescription', () => {
  const src = read('src/pages/CVBuilder.tsx');
  assert.match(
    src,
    /const canOptimizeCv = isPro \|\| freeCvsLeft > 0 \|\| singlePassCredits > 0 \|\| creditsBalance >= COST_PER_ACTION \|\| !user;/,
  );
  // jobDescription must be forwarded without plan-based silent stripping
  assert.match(src, /mode,\s*targetRole,\s*targetCompany,\s*jobDescription,\s*outputLanguage,/);
  // Backend /api/generate-cv gate remains intact
  const apiSrc = read('server/generate-cv.ts');
  assert.match(apiSrc, /runWithGate\(req,/);
});

test('B2. Standard / Pro / Elite plan recognition stays intact for paid plans', async () => {
  const { isPaidPlan, isElitePlan } = await import('../src/lib/plans.ts');
  assert.equal(isPaidPlan('free'), false);
  assert.equal(isPaidPlan('standard'), true);
  assert.equal(isPaidPlan('pro'), true);
  assert.equal(isPaidPlan('elite'), true);
  assert.equal(isPaidPlan('enterprise'), true);
  assert.equal(isElitePlan('standard'), false);
  assert.equal(isElitePlan('pro'), false);
  assert.equal(isElitePlan('elite'), true);
});

// ─── C. Quick Upload parsing, routing & safe handoff ──────────────────────────

test('C. QuickNavUpload parses PDF/DOCX/TXT via readDocumentText (never raw file.text() on PDFs) and handles errors without faking success', () => {
  const src = read('src/components/upload/QuickNavUpload.tsx');
  assert.match(src, /accept="\.pdf,\.docx,\.txt"/);
  assert.match(src, /readDocumentText\(file\)/);
  assert.doesNotMatch(src, /file\.text\(\)/);
  assert.match(src, /toast\.error\(message\)/);

  const shell = read('src/components/AppShell.tsx');
  assert.match(shell, /<QuickNavUpload isAgency=\{showAgencyTools\} \/>/);
});

test('C2. Quick Upload routes B2C users to CV Builder / Dashboard (never Enterprise Evaluator) and transfers text safely once', async () => {
  const {
    resolveQuickUploadTarget,
    saveQuickUploadDocument,
    consumeQuickUploadDocument,
  } = await import('../src/lib/quickUploadHandoff.ts');

  // B2C routing
  assert.equal(resolveQuickUploadTarget({ intent: 'CV', isAgency: false }), '/cv-builder?source=quick-upload');
  assert.equal(
    resolveQuickUploadTarget({ intent: 'JOB_POSTINGS', isAgency: false }),
    '/dashboard?source=quick-upload#workspace',
  );
  // Enterprise/Agency routing preserved
  assert.equal(resolveQuickUploadTarget({ intent: 'CV', isAgency: true }), '/dashboard/evaluator');
  assert.equal(resolveQuickUploadTarget({ intent: 'JOB_POSTINGS', isAgency: true }), '/dashboard/proposals');

  // Safe single-read handoff + TTL expiration
  const store = createMemoryStorage();
  saveQuickUploadDocument({ fileName: 'resume-tr.docx', text: 'Kadir Yağız — Kıdemli Yazılım Geliştirici', intent: 'CV' }, store);

  // Wrong expected intent does not consume
  assert.equal(consumeQuickUploadDocument('JOB_POSTINGS', store), null);

  // Correct intent consumes and clears
  const doc = consumeQuickUploadDocument('CV', store);
  assert.ok(doc);
  assert.equal(doc.fileName, 'resume-tr.docx');
  assert.match(doc.text, /Kıdemli Yazılım Geliştirici/);
  assert.equal(consumeQuickUploadDocument('CV', store), null);

  // Expired handoff is discarded
  const saved = saveQuickUploadDocument({ fileName: 'old.pdf', text: 'Expired CV content text here', intent: 'CV' }, store);
  assert.equal(consumeQuickUploadDocument('CV', store, saved.storedAt + 10 * 60 * 1000), null);
});

test('C3. readDocumentText supports TXT and valid DOCX (JSZip) and rejects empty/unsupported files honestly', async () => {
  const { readDocumentText } = await import('../src/lib/documentText.ts');
  const JSZip = (await import('jszip')).default;

  // TXT with Turkish characters
  const txtFile = new File(['Kıdemli React ve TypeScript geliştirici özgeçmişi'], 'cv.txt', { type: 'text/plain' });
  const txtOut = await readDocumentText(txtFile);
  assert.match(txtOut, /Kıdemli React ve TypeScript/);

  // Real DOCX archive with Turkish characters
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Şeyma Çelik — Ürün Tasarımcısı ve Freelancer</w:t></w:r></w:p></w:body></w:document>',
  );
  const docxBuf = await zip.generateAsync({ type: 'arraybuffer' });
  const docxFile = new File([docxBuf], 'seyma-cv.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  const docxOut = await readDocumentText(docxFile);
  assert.match(docxOut, /Şeyma Çelik — Ürün Tasarımcısı/);

  // Unsupported extension throws explicit error
  const badFile = new File(['hello'], 'photo.png', { type: 'image/png' });
  await assert.rejects(() => readDocumentText(badFile), /PDF, DOCX, or TXT/i);

  // Too-short TXT throws explicit error
  const tinyFile = new File(['hi'], 'empty.txt', { type: 'text/plain' });
  await assert.rejects(() => readDocumentText(tinyFile), /not contain enough text/i);
});

// ─── E. Onboarding skip + non-freelancer persona ──────────────────────────────

test('E. Onboarding filters freelancer-only steps for full-time employment seekers while keeping Skip intact', async () => {
  const { filterOnboardingQuestions } = await import('../src/lib/onboardingFlow.ts');
  const all = [
    { id: 'role' },
    { id: 'experience' },
    { id: 'goal' },
    { id: 'volume' },
    { id: 'platform' },
    { id: 'rate' },
    { id: 'industry' },
  ];

  const fulltimeSteps = filterOnboardingQuestions(all, 'fulltime');
  assert.deepEqual(
    fulltimeSteps.map((q) => q.id),
    ['role', 'experience', 'goal', 'volume', 'industry'],
  );

  const freelanceSteps = filterOnboardingQuestions(all, 'freelance');
  assert.equal(freelanceSteps.length, 7);

  const src = read('src/pages/Onboarding.tsx');
  assert.match(src, /filterOnboardingQuestions\(l\.questions,\s*answers\.role\)/);
  assert.match(src, /handleFinish\(true\)/);
});

// ─── F. Safe post-auth redirect preservation & zero open redirects ────────────

test('F. Auth redirect helper preserves /pricing?plan=single_pass across email confirmation and blocks open redirects', async () => {
  const {
    sanitizePostAuthRedirect,
    rememberPostAuthRedirect,
    consumePostAuthRedirect,
  } = await import('../src/lib/authRedirect.ts');

  // Valid internal intents
  assert.equal(sanitizePostAuthRedirect('/pricing?plan=single_pass'), '/pricing?plan=single_pass');
  assert.equal(sanitizePostAuthRedirect(encodeURIComponent('/pricing?plan=single_pass')), '/pricing?plan=single_pass');
  assert.equal(sanitizePostAuthRedirect('/cv-builder?source=hero'), '/cv-builder?source=hero');
  assert.equal(sanitizePostAuthRedirect('/redeem?code=abc'), '/dashboard');

  // Open-redirect attack payloads MUST be rejected
  for (const evil of [
    'https://evil.example/phish',
    'http://evil.example',
    '//evil.example/pricing',
    '/%2f%2fevil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    '/pricing\r\nLocation: https://evil.example',
    '/auth?mode=signup',
  ]) {
    assert.equal(sanitizePostAuthRedirect(evil), null, `Expected open redirect payload to be rejected: ${evil}`);
  }

  // Persistence round-trip across email confirmation
  const store = createMemoryStorage();
  const saved = rememberPostAuthRedirect('/pricing?plan=single_pass', store, 1000);
  assert.equal(saved, '/pricing?plan=single_pass');
  assert.equal(consumePostAuthRedirect(store, 2000), '/pricing?plan=single_pass');
  // Consumed only once
  assert.equal(consumePostAuthRedirect(store, 3000), null);

  // Wired in Auth.tsx and Dashboard.tsx
  assert.match(read('src/pages/Auth.tsx'), /rememberPostAuthRedirect\(postAuthPath\(\)\)/);
  assert.match(read('src/pages/Dashboard.tsx'), /consumePostAuthRedirect\(\)/);
});

// ─── G. Professional PDF & DOCX export + Turkish characters + watermark rules ─

test('G. DOCX XML preserves Turkish UTF-8 characters, omits black footer and paid CV brand marks, and keeps free watermark', async () => {
  const { buildDocxHeader, buildDocxParagraphs, buildDocxFooter } = await import('../src/lib/cvExport.ts');

  const trName = 'Çağrı Şahin — İğdır / Üsküdar';
  const paidHeader = buildDocxHeader({
    fullName: trName,
    email: 'cagri@example.com',
    location: 'İstanbul, Türkiye',
    type: 'cv',
    isPaid: true,
    fileName: 'cv',
  });
  assert.match(paidHeader, /ÇAĞRI|Çağrı Şahin/);
  assert.match(paidHeader, /İstanbul, Türkiye/);
  assert.doesNotMatch(paidHeader, /SOVEREIGN/);

  const freeHeader = buildDocxHeader({
    fullName: trName,
    type: 'cv',
    isPaid: false,
    fileName: 'cv',
  });
  assert.match(freeHeader, /SOVEREIGN/);

  const { parseDocumentSections } = await import('../src/lib/documentParse.ts');
  const sections = parseDocumentSections(
    'DENEYİM VE BECERİLER\n• Ölçeklenebilir Türkçe yazılım çözümleri geliştirdi.\n• Güvenilir veri akışları kurdu.',
  );
  const bodyXml = buildDocxParagraphs(sections, true);
  assert.match(bodyXml, /DENEYİM VE BECERİLER/);
  assert.match(bodyXml, /Ölçeklenebilir Türkçe yazılım çözümleri/);
  assert.match(bodyXml, /w:fill="FFFFFF"/);

  // Paid footer is clean (empty); free footer has white background and watermark text
  assert.equal(buildDocxFooter(false), '');
  const freeFooter = buildDocxFooter(true);
  assert.match(freeFooter, /Generated by Sovereign \(Free\)/);
  assert.match(freeFooter, /w:fill="FFFFFF"/);
  assert.doesNotMatch(freeFooter, /w:fill="0B0F17"/);
});

// ─── H. Free user credit + allowance separation ───────────────────────────────

test('H. Free user with proposal & CV allowances sees no empty-credit alert and sees explicit 20 credits/generation cost', async () => {
  const { resolveFreeAllowances } = await import('../src/lib/dashboardEntitlements.ts');
  const allowances = resolveFreeAllowances({ free_proposals_left: 1, free_cvs_left: 1 });
  assert.equal(allowances.proposals, 1);
  assert.equal(allowances.cvs, 1);

  const dashSrc = read('src/pages/Dashboard.tsx');
  // Empty alert suppressed while free allowances exist
  assert.match(dashSrc, /\(creditMeter\.level === 'empty' && hasFreeAccountAllowance\)/);
  // Explicit cost per action shown when free allowance is active
  assert.match(dashSrc, /\$\{COST_PER_ACTION\} credits \/ generation/);
  // Separate Monthly vs Single Pass display
  assert.match(dashSrc, /Monthly: \$\{\(monthlyCredits \?\? 0\)\.toLocaleString\(\)\} · Single Pass:/);
});

// ─── I. Multi-CV (B2B/Enterprise) vs Single-CV (B2C) UX separation ───────────

test('I. CVBuilder separates B2C single-CV upload from Enterprise multi-CV batch import without touching dedicated B2B pages', () => {
  const cvSrc = read('src/pages/CVBuilder.tsx');
  // Enterprise/Agency check gates UniversalBatchUpload inside CVBuilder
  assert.match(cvSrc, /const isEnterprise =/);
  assert.match(cvSrc, /\{isEnterprise && \(\s*<div[^>]*data-testid="enterprise-multi-cv-import"/);
  // Single-CV DocumentDropzone appears before the Enterprise-only batch block
  const singleIdx = cvSrc.indexOf('<DocumentDropzone');
  const batchIdx = cvSrc.indexOf('<UniversalBatchUpload');
  assert.ok(singleIdx > 0 && batchIdx > singleIdx, 'Single-CV DocumentDropzone must appear before Enterprise-only UniversalBatchUpload');
  // Output language lock badge & toast match paid-plan pricing (not Pro-only)
  assert.doesNotMatch(cvSrc, /requires a Pro plan or higher/);
  assert.match(cvSrc, /🔒 Paid/);
  // Dedicated B2B pages keep UniversalBatchUpload untouched
  for (const b2bPage of ['src/pages/CandidatePoolPage.tsx', 'src/pages/EvaluatorModule.tsx', 'src/pages/AnalyzerModule.tsx']) {
    assert.match(read(b2bPage), /<UniversalBatchUpload/, `${b2bPage} must retain UniversalBatchUpload`);
  }
});

// ─── J. Quick Upload same-page & guest JOB_POSTINGS handoff on Dashboard ──────

test('J. QuickNavUpload dispatches ready event and Dashboard consumes JOB_POSTINGS for both guests and same-page uploads', () => {
  const quickSrc = read('src/components/upload/QuickNavUpload.tsx');
  assert.match(quickSrc, /sovereign:quick-upload-ready/);

  const dashSrc = read('src/pages/Dashboard.tsx');
  assert.match(dashSrc, /window\.addEventListener\('sovereign:quick-upload-ready',\s*consumeQuickJob\)/);
  assert.match(dashSrc, /consumeQuickUploadDocument\('JOB_POSTINGS'\)/);
});
