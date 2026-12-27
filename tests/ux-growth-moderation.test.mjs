/**
 * Regression & verification tests for:
 * - Single Pass spendable credits & Dashboard first-use UX
 * - CVBuilder unlock for Free first-CV / Single Pass / Paid plans
 * - AppShell Enterprise QuickNavUpload gating
 * - Onboarding skippability
 * - Clean white PDF/DOCX exports without black footer bars or paid CV watermarks
 * - Fair review moderation (never suppresses 1-star criticism; flags spam/PII/threats)
 * - Privacy-safe activation growth events & PII rejection
 * - Stale "payments unavailable" copy removal
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('resolveSpendableCredits includes Single Pass credits without breaking unlimited or normal balances', async () => {
  const { resolveSinglePassCount, resolveSpendableCredits, LEGACY_UNLIMITED_MARKER } = await import(
    '../src/lib/dashboardEntitlements.ts'
  );

  assert.equal(resolveSinglePassCount({ single_pass_credits: 2 }), 2);
  assert.equal(resolveSinglePassCount({ single_pass_credits: 0 }), 0);
  assert.equal(resolveSinglePassCount(null), 0);

  // Free user with 0 monthly credits + 1 Single Pass has 20 spendable credits (1 full action)
  assert.equal(resolveSpendableCredits(0, { single_pass_credits: 1 }), 20);
  assert.equal(resolveSpendableCredits(100, { single_pass_credits: 2 }), 140);
  // Owner unlimited marker is never corrupted
  assert.equal(resolveSpendableCredits(LEGACY_UNLIMITED_MARKER, { single_pass_credits: 3 }), LEGACY_UNLIMITED_MARKER);
});

test('Dashboard uses resolveSpendableCredits and protects Free allowance users from scary empty-credit red alerts', () => {
  const src = read('src/pages/Dashboard.tsx');
  assert.match(src, /resolveSpendableCredits/);
  assert.match(src, /single_pass_credits\?: number \| null/);
  assert.match(src, /hasFreeAccountAllowance/);
  assert.match(src, /trackGrowthEvent\('proposal_improvement_started'/);
});

test('CVBuilder unlocks upload/optimize and jobDescription for Free first CV, Single Pass, and credit-holding users', () => {
  const src = read('src/pages/CVBuilder.tsx');
  assert.match(src, /const canOptimizeCv = isPro \|\| freeCvsLeft > 0 \|\| singlePassCredits > 0 \|\| creditsBalance >= COST_PER_ACTION \|\| !user;/);
  assert.match(src, /mode,\s*targetRole,\s*targetCompany,\s*jobDescription,\s*outputLanguage,/);
  assert.match(src, /trackGrowthEvent\('cv_optimization_started'/);
  assert.doesNotMatch(src, /Non-English CV generation requires\s*<span[^>]*>Pro \(/);
});

test('AppShell passes showAgencyTools to QuickNavUpload so B2C users route to CV Builder instead of Enterprise Evaluator', () => {
  const src = read('src/components/AppShell.tsx');
  assert.match(src, /<QuickNavUpload isAgency=\{showAgencyTools\} \/>/);
});

test('Onboarding renders a Skip button and tracks onboarding_completed', () => {
  const src = read('src/pages/Onboarding.tsx');
  assert.match(src, /onClick=\{\(\) => void handleFinish\(true\)\}/);
  assert.match(src, /\{l\.skip\}/);
  assert.match(src, /trackGrowthEvent\('onboarding_completed'/);
});

test('Landing page does not force-redirect UTM visitors away from the landing page to signup', () => {
  const src = read('src/pages/Index.tsx');
  assert.doesNotMatch(src, /hasAdParams/);
});

test('Stale payment-provider unavailable copy is removed from CVOptimizerModal and Contact', () => {
  const modal = read('src/components/dashboard/CVOptimizerModal.tsx');
  const contact = read('src/pages/Contact.tsx');
  assert.doesNotMatch(modal, /Card payments stay unavailable until payment-provider approval/i);
  assert.doesNotMatch(contact, /Card payments are not available until payment-provider approval/i);
  assert.match(modal, /exportCVAsDOCX/);
});

test('PDF proposals export on clean white paper and DOCX footer has no black bar or paid watermark', () => {
  const src = read('src/lib/cvExport.ts');
  const propIdx = src.indexOf('export async function exportProposalAsPDF');
  assert.ok(propIdx > 0);
  const propFn = src.slice(propIdx, propIdx + 1400);
  assert.match(propFn, /paperExport = true;/);
  assert.match(propFn, /paperExport = false;/);

  const footerIdx = src.indexOf('function buildDocxFooter');
  assert.ok(footerIdx > 0);
  const footerFn = src.slice(footerIdx, footerIdx + 600);
  assert.match(footerFn, /if \(!showWatermark\) return '';/);
  assert.doesNotMatch(footerFn, /w:fill="0B0F17"/);
  assert.doesNotMatch(src, /<w:pgBorders/);
});

test('Fair review moderation NEVER suppresses legitimate 1-star criticism, while flagging spam, PII, and threats', async () => {
  const { assessReviewSubmission, SUPPORT_RESPONSE_TEMPLATES } = await import(
    '../src/lib/reviews/moderation.ts'
  );

  // Legitimate harsh 1-star criticism MUST pass without hold
  const harsh = assessReviewSubmission({
    rating: 1,
    name: 'Alex',
    content: 'The AI proposal felt too generic for my niche Upwork job and I expected better specificity for the price.',
  });
  assert.equal(harsh.requiresHold, false);
  assert.equal(harsh.category, 'legitimate_criticism');
  assert.deepEqual(harsh.flags, []);

  // Legitimate 5-star review passes cleanly
  const positive = assessReviewSubmission({
    rating: 5,
    name: 'Jordan',
    content: 'Helped me organize my proposal points quickly before applying.',
  });
  assert.equal(positive.requiresHold, false);
  assert.equal(positive.category, 'legitimate_positive');

  // Spam URL is held
  const spam = assessReviewSubmission({
    rating: 5,
    name: 'Bot',
    content: 'Great tool! Also visit https://spam-casino.example for free bonuses.',
  });
  assert.equal(spam.requiresHold, true);
  assert.equal(spam.category, 'policy_violation_spam');
  assert.ok(spam.flags.includes('spam_links'));

  // Accidental PII (email) is held so private info is not published
  const pii = assessReviewSubmission({
    rating: 3,
    name: 'Sam',
    content: 'Contact me at sam.private@example.com about my billing question.',
  });
  assert.equal(pii.requiresHold, true);
  assert.ok(pii.flags.includes('pii_exposure'));

  // Threats/harassment are held
  const threat = assessReviewSubmission({
    rating: 1,
    name: 'Anon',
    content: 'I will kill you and doxx your team for charging me.',
  });
  assert.equal(threat.requiresHold, true);
  assert.ok(threat.flags.includes('harassment_or_threat'));

  // All 7 required support response templates exist and do not make false refund promises
  assert.equal(SUPPORT_RESPONSE_TEMPLATES.length, 7);
  for (const tpl of SUPPORT_RESPONSE_TEMPLATES) {
    assert.ok(tpl.title.length > 0 && tpl.body.length > 20);
    assert.doesNotMatch(tpl.body, /guaranteed refund|100% money back/i);
  }
});

test('ReviewForm requires explicit public publishing consent and Reviews page discloses fair moderation policy', () => {
  const form = read('src/components/dashboard/ReviewForm.tsx');
  const page = read('src/pages/Reviews.tsx');
  const admin = read('src/pages/Admin.tsx');

  assert.match(form, /publicConsent/);
  assert.match(form, /assessReviewSubmission/);
  assert.match(form, /REVIEW_MODERATION_POLICY_SUMMARY/);
  assert.match(page, /SEOHead/);
  assert.match(page, /REVIEW_MODERATION_POLICY_SUMMARY/);
  assert.match(admin, /AdminReviewModeration/);
});

test('New privacy-safe activation growth events are accepted and still reject PII/CV content', async () => {
  const { validateGrowthEvent, GROWTH_EVENT_SCHEMA_VERSION } = await import('../src/lib/growth/events.ts');
  const validUuid = '11111111-1111-4111-8111-111111111111';

  const occurredAt = new Date().toISOString();

  for (const name of [
    'onboarding_completed',
    'first_job_analysis_started',
    'proposal_improvement_started',
    'cv_optimization_started',
    'user_returned',
  ]) {
    const ok = validateGrowthEvent({
      schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
      eventId: validUuid,
      name,
      occurredAt,
      consent: 'granted',
      props: { source: 'dashboard' },
    });
    assert.equal(ok.ok, true, `Expected ${name} to validate`);
  }

  // Still strictly rejects CV/job/email properties
  const bad = validateGrowthEvent({
    schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
    eventId: validUuid,
    name: 'cv_optimization_started',
    occurredAt,
    consent: 'granted',
    props: { cvText: 'My private CV' },
  });
  assert.equal(bad.ok, false);
});

test('SEO sitemap includes /reviews and /cv-builder and SEOHead sets og:url', () => {
  const sitemap = read('public/sitemap.xml');
  const seo = read('src/components/seo/SEOHead.tsx');
  assert.match(sitemap, /https:\/\/sovereignapp\.pro\/reviews/);
  assert.match(sitemap, /https:\/\/sovereignapp\.pro\/cv-builder/);
  assert.match(seo, /setMeta\('og:url', canonical, true\)/);
});
