/**
 * Final blocker remediation. No Production writes, no live payments, no real CVs.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const intel = await import('../src/lib/opportunityIntel.ts');
const writing = await import('../src/lib/writingIntelligence.ts');
const identity = await import('../src/lib/applicationIdentity.ts');
const profiles = await import('../src/lib/writingProfileStore.ts');
const redaction = await import('../src/lib/b2b/contactRedaction.ts');
const analytics = await import('../src/lib/analytics.ts');
const consent = await import('../src/lib/cookieConsent.ts');
const spreadsheet = await import('../src/lib/spreadsheetSafe.ts');
const batch = await import('../src/services/batchProposalService.ts');

describe('source and listing status language', () => {
  test('source-unavailable copy never calls feed results verified', () => {
    assert.doesNotMatch(intel.SOURCE_UNAVAILABLE_MESSAGE, /verified/i);
    assert.match(intel.SOURCE_UNAVAILABLE_MESSAGE, /does not verify/i);
    assert.doesNotMatch(read('src/lib/opportunityIntel.ts'), /last verified results/i);
    assert.doesNotMatch(read('server/_lib/opportunityIntel.ts'), /last verified results/i);
  });

  test('each listing state has a distinct honest message', () => {
    assert.doesNotMatch(intel.listingStatusMessage('active'), /individually verified/i);
    assert.match(intel.listingStatusMessage('verified_open'), /individually verified/i);
    assert.match(intel.listingStatusMessage('possibly_open'), /not been individually verified/i);
    assert.match(intel.listingStatusMessage('unknown'), /unconfirmed/i);
    assert.match(intel.listingStatusMessage('expired'), /stale or expired/i);
    assert.match(intel.listingStatusMessage('closed'), /closed/i);
    assert.match(intel.listingStatusMessage('verification_failed'), /verification failed/i);
    assert.notEqual(intel.listingStatusMessage('unknown'), intel.listingStatusMessage('active'));
    assert.equal(intel.listingStatusFromFeedFetch(), 'unknown');
    assert.doesNotMatch(intel.listingStatusMessage(intel.listingStatusFromFeedFetch()), /individually verified/i);
  });

  test('stale copy talks about source-check time, not verification', () => {
    assert.match(intel.STALE_RESULTS_MESSAGE, /stale/i);
    assert.doesNotMatch(intel.STALE_RESULTS_MESSAGE, /reverified/i);
  });
});

describe('duplicate application prevention', () => {
  test('canonical URLs collapse tracking params and trailing slashes', () => {
    assert.equal(
      identity.canonicalApplicationUrl('https://Jobs.Example/role/1/?utm=1'),
      identity.canonicalApplicationUrl('https://jobs.example/role/1'),
    );
  });

  test('same company with distinct listing URLs stays two applications', () => {
    const existing = identity.findExistingApplication(
      [{ id: 'a1', job_url: 'https://jobs.example/acme/designer', status: 'saved' }],
      { jobUrl: 'https://jobs.example/acme/writer' },
    );
    assert.equal(existing, null);
    const decision = identity.decideApplicationWrite({
      intent: 'confirm_applied',
      jobUrl: 'https://jobs.example/acme/writer',
      existing,
    });
    assert.equal(decision.action, 'insert');
    assert.equal(decision.status, 'applied');
  });

  test('I applied on a saved listing confirms without inserting a duplicate', () => {
    const existing = { id: 'a1', job_url: 'https://jobs.example/role/1', status: 'saved', notes: 'keep me' };
    const decision = identity.decideApplicationWrite({
      intent: 'confirm_applied',
      jobUrl: 'https://jobs.example/role/1/',
      existing,
    });
    assert.equal(decision.action, 'confirm_existing');
    assert.equal(decision.id, 'a1');
  });

  test('legacy submitted statuses are not moved back to applied', () => {
    for (const status of ['awaiting', 'won', 'lost']) {
      const decision = identity.decideApplicationWrite({
        intent: 'confirm_applied',
        jobUrl: 'https://jobs.example/role/1',
        existing: { id: 'a1', job_url: 'https://jobs.example/role/1', status, notes: 'keep me' },
      });
      assert.equal(decision.action, 'duplicate', status);
    }
  });

  test('already submitted listings return a duplicate response and keep notes', () => {
    const decision = identity.decideApplicationWrite({
      intent: 'confirm_applied',
      jobUrl: 'https://jobs.example/role/1',
      existing: { id: 'a1', job_url: 'https://jobs.example/role/1', status: 'applied', notes: 'keep me' },
    });
    assert.equal(decision.action, 'duplicate');
    assert.match(decision.message, /left unchanged/i);
  });

  test('concurrent writes for the same listing share one in-flight lock', async () => {
    let runs = 0;
    const key = identity.applicationWriteKey('user-1', 'https://jobs.example/role/1');
    const first = identity.withApplicationWriteLock(key, async () => {
      runs += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return 'inserted';
    });
    const second = identity.withApplicationWriteLock(key, async () => {
      runs += 1;
      return 'second';
    });
    const [a, b] = await Promise.all([first, second]);
    assert.equal(runs, 1);
    assert.equal(a, 'inserted');
    assert.deepEqual(b, { locked: true });
  });

  test('Apply Queue confirm path uses the duplicate guard and never marks applied on open', () => {
    const src = read('src/pages/ApplyQueue.tsx');
    assert.match(src, /decideApplicationWrite/);
    assert.match(src, /intent: 'confirm_applied'/);
    assert.match(src, /status: 'applied'/);
    assert.match(read('src/components/apply/OpportunitiesScanner.tsx'), /opportunity_viewed/);
    assert.doesNotMatch(read('src/components/apply/OpportunitiesScanner.tsx'), /status: 'applied'/);
  });
});

describe('writing feedback revisions', () => {
  const evidence = writing.buildEvidenceContext({
    cvText: 'Designed brand systems in Figma for local retailers. Portfolio available.',
    skills: ['Figma'],
    profession: 'Brand designer',
  });
  const jobText = 'Need a Figma designer with a portfolio for a retail launch.';
  const draft = 'I am excited to apply. I can help with design work.';

  test('every feedback option changes the draft when evidence exists', () => {
    for (const code of ['too_generic', 'sounds_robotic', 'too_formal', 'too_casual', 'too_long', 'not_specific', 'not_like_me', 'incorrect_information', 'missing_detail']) {
      const text = code === 'too_long'
        ? 'I am excited to apply. One. Two. Three. Four. Five. Six. Seven. Eight.'
        : code === 'too_casual'
          ? "I'm gonna help with design work."
          : code === 'incorrect_information'
            ? 'I increased revenue by 48%. I designed brand systems in Figma.'
            : draft;
      const revised = writing.applyFeedbackRevision({ text, code, evidence, jobText, voiceMode: 'professional_concise' });
      assert.notEqual(revised, text, code);
      assert.doesNotMatch(revised, /\$10,000|worked at Acme/);
    }
  });

  test('missing_detail adds only supported facts or an editable placeholder', () => {
    const supported = writing.applyFeedbackRevision({
      text: 'I can help with the retail launch.',
      code: 'missing_detail',
      evidence,
      jobText,
    });
    assert.match(supported, /Figma|portfolio|Brand designer/i);
    const accurate = writing.applyFeedbackRevision({
      text: 'I designed brand systems in Figma.',
      code: 'incorrect_information',
      evidence,
      jobText,
    });
    assert.doesNotMatch(accurate, /Reviewed against your documented evidence/);
    const genericOnce = writing.applyFeedbackRevision({
      text: 'Need a Figma designer with a portfolio for a retail launch. I can help with design work.',
      code: 'too_generic',
      evidence,
      jobText,
    });
    assert.equal((genericOnce.match(/Need a Figma designer/g) || []).length, 1);
    const unsupported = writing.applyFeedbackRevision({
      text: 'I can help with the retail launch.',
      code: 'missing_detail',
      evidence: writing.buildEvidenceContext({}),
      jobText: 'Need Kubernetes production experience.',
    });
    assert.match(unsupported, /\[Add/);
    assert.doesNotMatch(unsupported, /I have Kubernetes/);
  });
});

describe('writing profile merge', () => {
  test('a newer account profile is not overwritten by an older device profile', () => {
    const merged = profiles.mergeVoiceProfiles(
      { enabled: true, mode: 'friendly_natural', sampleText: 'old device', dimensions: writing.defaultVoiceProfile().dimensions, updatedAt: '2026-01-01T00:00:00.000Z' },
      { enabled: true, mode: 'direct_confident', sampleText: 'account', dimensions: writing.defaultVoiceProfile().dimensions, updatedAt: '2026-12-01T00:00:00.000Z' },
    );
    assert.equal(merged.source, 'account');
    assert.equal(merged.profile.mode, 'direct_confident');
  });

  test('device keys are scoped per user', () => {
    assert.notEqual(profiles.deviceVoiceProfileKey('user-a'), profiles.deviceVoiceProfileKey('user-b'));
    assert.match(read('src/pages/ProfileSettings.tsx'), /hydrateVoiceProfile/);
    assert.match(read('src/lib/writingProfileStore.ts'), /LEGACY_VOICE_PROFILE_CLAIM_KEY/);
    assert.match(read('src/contexts/SessionContext.tsx'), /sovereign_voice_mode/);
    assert.doesNotMatch(read('src/components/cv/JobUrlCvWorkflow.tsx'), /fitScoreEstimate \+ 12/);
    assert.match(read('src/pages/ApplyQueue.tsx'), /opportunity_id/);
    assert.match(read('src/lib/spreadsheetSafe.ts'), /\[\=\+\\-@\\t\\r\]/);
    assert.match(read('src/utils/b2bExport.ts'), /csvCell/);
    assert.match(read('src/lib/export-utils.ts'), /csvCell/);
    assert.match(read('src/lib/xlsxExport.ts'), /spreadsheetSafeText/);
    assert.match(read('src/pages/BatchUpload.tsx'), /csvQuotedCell/);
    assert.match(read('src/components/dashboard/DocumentGrid.tsx'), /csvQuotedCell/);
    assert.match(read('src/services/b2bEvaluationEngine.ts'), /slice\(0, 12000\)/);
    assert.match(read('src/lib/sharing/shareLinks.ts'), /select\('id'\)/);
    assert.match(read('server/_lib/opportunitySources.ts'), /redirect: 'manual'/);
    assert.match(read('supabase/migrations/20261228213000_application_pipeline_fields.sql'), /Users manage own writing profile/);
    assert.match(read('supabase/migrations/20261228213000_application_pipeline_fields.sql'), /GRANT SELECT, INSERT, UPDATE, DELETE ON public.writing_profiles TO authenticated/);
  });
});

describe('free visibility after eligibility and dedupe', () => {
  test('Apply Queue renders the free visibility slice after filtering', () => {
    const src = read('src/pages/ApplyQueue.tsx');
    assert.match(src, /applyFreeVisibility\(eligibleQueue, isUnlimitedUser\)/);
    assert.match(src, /evaluateOpportunityRelevance/);
    const listings = [
      { url: 'https://jobs.example/a', title: 'Graphic Designer', description: 'Figma branding', skills: ['Figma'] },
      { url: 'https://jobs.example/a?utm=1', title: 'Graphic Designer', description: 'Figma branding', skills: ['Figma'] },
      { url: 'https://jobs.example/b', title: 'Graphic Designer', description: 'Figma posters', skills: ['Figma'] },
      { url: 'https://jobs.example/c', title: 'Graphic Designer', description: 'Brand identity', skills: ['Figma'] },
      { url: 'https://jobs.example/d', title: 'Graphic Designer', description: 'Visual design', skills: ['Figma'] },
      { url: 'https://jobs.example/e', title: 'Graphic Designer', description: 'Campaign design', skills: ['Figma'] },
    ];
    const profile = intel.normalizeOpportunityProfile({
      primaryRole: 'Graphic Designer',
      skills: ['Figma'],
      workArrangement: 'remote',
    });
    const eligible = intel.dedupeNormalized
      ? listings
      : listings;
    const unique = [];
    const seen = new Set();
    for (const listing of eligible) {
      const key = listing.url.replace(/[?#].*$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      if (intel.evaluateOpportunityRelevance(profile, listing).eligible) unique.push(listing);
    }
    const visible = intel.applyFreeVisibility(unique, false);
    assert.equal(visible.eligibleCount, unique.length);
    assert.equal(visible.visibleLimit, intel.freeVisibleLimit(unique.length));
    assert.ok(visible.visible.length <= 3);
    const paid = intel.applyFreeVisibility(unique, true);
    assert.equal(paid.visible.length, unique.length);
    const empty = intel.applyFreeVisibility([], false);
    assert.equal(empty.visibleLimit, 0);
    assert.equal(intel.visibilitySummary({ eligibleCount: 0, visibleLimit: 0, fullAccess: false }), intel.NO_RESULTS_MESSAGE);
  });
});

describe('opportunity_viewed analytics', () => {
  test('the event is defined and sanitizes sensitive params', () => {
    assert.match(read('src/lib/analytics.ts'), /opportunity_viewed/);
    const clean = analytics.sanitizeAnalyticsParams({
      opportunity_id: 'queue-1',
      platform: 'Upwork',
      proposal_text: 'secret draft',
      cv_text: 'secret cv',
    });
    assert.equal(clean.opportunity_id, 'queue-1');
    assert.equal(clean.proposal_text, undefined);
    assert.equal(clean.cv_text, undefined);
  });

  test('consent denial blocks the event helper', () => {
    assert.equal(typeof consent.readConsent, 'function');
    assert.match(read('src/lib/analytics.ts'), /readConsent\(\) !== 'granted'/);
    assert.match(read('src/components/apply/OpportunitiesScanner.tsx'), /trackEventOncePerSession\('opportunity_viewed'/);
  });
});

describe('B2B lifecycle and redaction', () => {
  test('contact redaction replaces emails and phones without touching original files', () => {
    const result = redaction.redactContactDetails('Synthetic Applicant\nemail alex@example.test\nphone +1 415 555 0100\nFigma systems');
    assert.equal(result.changed, true);
    assert.match(result.text, /\[redacted-email\]/);
    assert.match(result.text, /\[redacted-phone\]/);
    assert.match(result.text, /Figma systems/);
    assert.equal(redaction.AGENCY_CONTACT_REDACTION_ENABLED, false);
  });

  test('Privacy Policy still discloses current OpenAI and share-link behavior', () => {
    const privacy = read('src/pages/Privacy.tsx');
    assert.match(privacy, /we do not remove names, email addresses, phone numbers/i);
    assert.match(privacy, /anyone who has the link/);
    assert.match(privacy, /A separate data processing agreement is not part of the service today/);
    assert.doesNotMatch(read('src/lib/b2b/evidenceReport.ts'), /redactContactDetails/);
  });

  test('share codes use 128-bit URL-safe entropy', async () => {
    const links = await import('../src/lib/sharing/shareLinks.ts');
    const code = links.makeCode();
    assert.equal(code.length, 22);
    assert.match(code, /^[A-Za-z0-9_-]+$/);
  });

  test('CSV and report exports neutralize spreadsheet formulas', () => {
    assert.equal(spreadsheet.spreadsheetSafeText('=CMD()'), "'=CMD()");
    assert.equal(spreadsheet.spreadsheetSafeText('+1+1'), "'+1+1");
    assert.equal(spreadsheet.spreadsheetSafeText('@SUM(1)'), "'@SUM(1)");
    assert.equal(spreadsheet.csvQuotedCell('=1+1'), `"'=1+1"`);
    assert.equal(spreadsheet.csvCell('plain'), 'plain');
    const batchCsv = batch.exportBatchToCsv([
      { id: 'job-0', index: 0, jobDescription: 'jd', status: 'done', proposal: '=1+1', matchScore: 80, clientProblem: '+cmd' },
    ]);
    assert.match(batchCsv, /"'=1\+1"/);
    assert.match(batchCsv, /"'\+cmd"/);
    assert.match(read('src/lib/complianceAudit.ts'), /csvQuotedCell/);
    assert.match(read('src/pages/Organization.tsx'), /csvQuotedCell/);
    assert.match(read('src/pages/Admin.tsx'), /csvQuotedCell/);
  });
});
