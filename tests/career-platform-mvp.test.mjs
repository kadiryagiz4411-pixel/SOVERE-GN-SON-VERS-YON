import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const plans = await import('../src/lib/plans.ts');
const policy = await import('../server/_lib/aiPolicy.ts');
const career = await import('../src/lib/careerProfile.ts');
const intel = await import('../src/lib/opportunityIntel.ts');
const adapters = await import('../server/_lib/opportunityAdapters.ts');
const activity = await import('../src/lib/opportunityActivity.ts');

test('client credit display matches the authoritative server policy', () => {
  assert.equal(plans.CREDIT_COSTS.cv, policy.AI_POLICIES.cv.credits);
  assert.equal(plans.CREDIT_COSTS.proposal, policy.AI_POLICIES.proposal.credits);
  assert.equal(plans.CREDIT_COSTS.smartMatch, policy.AI_POLICIES.smart_match.credits);
  assert.equal(plans.CREDIT_COSTS.optimize, policy.AI_POLICIES.optimize_proposal.credits);
  assert.equal(plans.CREDIT_COSTS.followup, policy.AI_POLICIES.followup.credits);
  assert.equal(plans.CREDIT_COSTS.parseDom, policy.AI_POLICIES.parse_dom.credits);
  assert.equal(plans.CREDIT_COSTS.batchEvaluate, policy.AI_POLICIES.batch_evaluate.credits);
  assert.equal(policy.AI_POLICIES.cv.credits, 20);
  assert.equal(policy.AI_POLICIES.proposal.credits, 20);
  assert.equal(policy.AI_POLICIES.smart_match.credits, 0);
  assert.equal(policy.AI_POLICIES.optimize_proposal.credits, 0);
  assert.equal(policy.AI_POLICIES.followup.credits, 0);
  assert.equal(policy.AI_POLICIES.parse_dom.credits, 0);
  assert.equal(policy.AI_POLICIES.batch_evaluate.credits, 0);
});

test('incomplete career profiles remain usable and local-only fields are labeled', () => {
  const empty = career.buildCareerProfile(null);
  assert.equal(empty.completeness.filled, 0);
  assert.match(empty.completeness.label, /still use CV/i);
  const partial = career.buildCareerProfile({ full_name: 'Alex', skills: ['Figma'] });
  assert.match(partial.completeness.label, /partial/i);
  assert.ok(partial.localOnlyFields.includes('targetTitles'));
  assert.ok(partial.futureDatabaseFields.includes('education'));
  assert.equal(career.explicitPreferenceOverrides(['Remote'], ['Onsite'])[0], 'Remote');
  assert.equal(career.explicitPreferenceOverrides([], ['Onsite'])[0], 'Onsite');
});

test('feed fetch stays unknown and a 404 is not treated as verified closure', () => {
  assert.equal(intel.listingStatusFromFeedFetch(), 'unknown');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 404 }), 'unknown');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 200 }), 'possibly_open');
  assert.equal(intel.listingStatusFromVerification({ httpStatus: 200, openHint: true }), 'verified_open');
  assert.doesNotMatch(intel.listingStatusMessage('unknown'), /individually verified as open/i);
});

test('source adapters mark unresolved HTML collectors and do not add new ones', () => {
  const unresolved = adapters.unresolvedHtmlAdapters().map((item) => item.name);
  assert.deepEqual(unresolved.sort(), ['Fiverr', 'Indie Hackers', 'LinkedIn', 'Remote.co'].sort());
  assert.equal(adapters.adapterByName('Freelancer')?.permission, 'public_api');
  assert.match(read('src/lib/acquisitionContent.ts'), /not proof that it is still open/);
  assert.doesNotMatch(read('server/_lib/opportunitySources.ts'), /puppeteer|playwright|captcha.?solv/i);
});

test('opportunity activity helpers dismiss and report without inventing outcomes', () => {
  assert.equal(typeof activity.dismissOpportunity, 'function');
  assert.equal(typeof activity.reportOpportunity, 'function');
  assert.match(read('src/pages/Opportunities.tsx'), /listingStatusMessage/);
  assert.match(read('src/pages/Opportunities.tsx'), /not hiring probabilities/);
  assert.match(read('src/App.tsx'), /path="\/opportunities"/);
});

test('pipeline save still does not mark an application submitted', () => {
  assert.match(read('src/lib/applicationPipeline.ts'), /Clicking an external apply link never marks an application as submitted/);
  assert.match(read('src/pages/ApplicationPipeline.tsx'), /status: 'saved'/);
});

test('career preferences stay device-local and survive a reload in the same browser', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
  };
  const prefs = {
    ...career.EMPTY_LOCAL_PREFERENCES,
    targetTitles: ['Product designer'],
    skillsToDevelop: ['Figma'],
    careerDirection: 'Toward product design',
  };
  assert.equal(career.writeLocalCareerPreferences('user-1', prefs), true);
  const reloaded = career.readLocalCareerPreferences('user-1');
  assert.deepEqual(reloaded.targetTitles, ['Product designer']);
  assert.deepEqual(career.readLocalCareerPreferences('user-2').targetTitles, []);
  globalThis.localStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => {},
  };
  assert.equal(career.writeLocalCareerPreferences('user-1', prefs), false);
});

test('opportunities save into the existing Apply Queue and do not invent open status', () => {
  const page = read('src/pages/Opportunities.tsx');
  assert.match(page, /from\('apply_queue'\)/);
  assert.doesNotMatch(page, /from\('applications'\)\.insert/);
  assert.match(page, /listingStatus \|\| 'unknown'/);
  assert.match(page, /does not mark it as applied/);
  assert.match(read('src/pages/CVBuilder.tsx'), /sovereign_last_cv/);
  assert.match(read('src/pages/CVBuilder.tsx'), /if \(!existingCv\.trim\(\)\)/);
});

test('pipeline duplicate save leaves the existing application unchanged', async () => {
  const identity = await import('../src/lib/applicationIdentity.ts');
  const existing = identity.findExistingApplication(
    [{ id: 'app-1', job_url: 'https://jobs.example/role?utm_source=x', status: 'saved' }],
    { jobUrl: 'https://jobs.example/role' },
  );
  const decision = identity.decideApplicationWrite({ intent: 'save', jobUrl: 'https://jobs.example/role', existing });
  assert.equal(decision.action, 'duplicate');
});

test('empty opportunity searches do not invent listings or verified-open status', async () => {
  const sources = await import('../server/_lib/opportunitySources.ts');
  const empty = await sources.collectLiveOpportunities([]);
  assert.equal(empty.items.length, 0);
  const adapters = await import('../server/_lib/opportunityAdapters.ts');
  assert.equal(adapters.OPPORTUNITY_ADAPTERS.some((item) => item.permission === 'unresolved_html' && /new collector/i.test(item.notes)), false);
  assert.match(read('supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql'), /DRAFT ONLY/);
  assert.doesNotMatch(read('src/pages/ApplyQueue.tsx'), /canonical_opportunity_url/);
});

test('credit enforcement stays server-side and duplicate or insufficient requests fail closed', () => {
  const gate = read('server/_lib/aiGate.ts');
  assert.match(gate, /code: 'insufficient_credits'/);
  assert.match(gate, /error: 'duplicate_request'/);
  assert.match(read('src/lib/plans.ts'), /smartMatch: 0/);
  assert.match(read('src/lib/plans.ts'), /optimize: 0/);
  assert.match(read('server/_lib/aiPolicy.ts'), /operation: 'optimize_proposal', credits: 0/);
});
