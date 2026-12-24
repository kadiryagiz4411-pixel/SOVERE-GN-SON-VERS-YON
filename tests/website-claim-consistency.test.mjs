/**
 * Website / app claims must match what the product really does (credits, plan names, templates, navigation).
 * Static scans only. They guard the wording fixed after the Paddle description audit
 * (docs/compliance/PADDLE_DESCRIPTION_CLAIM_AUDIT.md).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PROPOSED_DESCRIPTIONS } from '../scripts/paddle/proposedDescriptions.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const strip = (s) => s.replace(/\s+/g, ' ');

const pricing = read('src/config/pricing.ts');
const terms = strip(read('src/pages/Terms.tsx'));

describe('credit rules name only what really costs credits', () => {
  const note = pricing.match(/export const CREDIT_RULES_NOTE =\s*"([^"]+)"/)[1];

  test('the pricing note and Terms section 5 say the same thing', () => {
    for (const source of [note, terms]) {
      assert.match(source, /writing a proposal or cover letter, generating a CV and optimizing a CV each use 20 credits/);
      assert.match(source, /The first proposal and first CV of every account are free, and a generation that fails is not charged/);
      assert.match(source, /Job match analysis, proposal refinement, follow-up drafts, interview practice and Enterprise \/ Agency document analysis do not use credits/);
      assert.match(source, /On monthly billing, unused credits expire at renewal and do not roll over/);
      assert.match(source, /Credits are allocated when the monthly credit cycle is processed/);
      assert.match(source, /On annual billing, one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up/);
      assert.doesNotMatch(source, /Credits are allocated every month|unused credits carry over, up to 2x/);
      // B1: the account pause stops credit-using generation only (Enterprise / Agency: and document analysis) and never billing.
      assert.match(source, /Pausing your account in the app stops generation that uses credits \(and, for Enterprise \/ Agency, document analysis\) and keeps your credits; it does not stop billing/);
      assert.match(source, /To stop future charges, cancel your subscription in the billing portal/);
      assert.doesNotMatch(source, /stops AI use|pause (your )?subscription|pause billing/i);
    }
  });

  test('the FAQ says the same about annual credits and the account pause', () => {
    const faq = strip(read('src/components/landing/FaqSection.tsx'));
    assert.match(faq, /on annual billing one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance/);
    assert.match(faq, /Pausing your account stops credit-using generation but does not stop billing/);
    assert.doesNotMatch(faq, /they carry over up to 2x/);
  });

  test('"every AI action uses 20 credits" is gone from every public surface', () => {
    const surfaces = [
      'src/config/pricing.ts', 'src/pages/Terms.tsx', 'src/components/landing/FaqSection.tsx', 'index.html',
      'src/components/landing/FreelancePlatformSection.tsx', 'src/components/landing/StatsCounterSection.tsx',
      'src/prerender/StaticPages.tsx', 'src/lib/entitlements.ts',
    ];
    for (const file of surfaces) {
      const text = read(file);
      assert.doesNotMatch(text, /each AI action uses 20 credits/i, file);
      assert.doesNotMatch(text, /20 credits per AI action/i, file);
      assert.doesNotMatch(text, /per AI action\b/i, file);
    }
  });

  test('the charged operations are exactly proposal and cv; analysis and refinement stay at 0', () => {
    const policy = read('server/_lib/aiPolicy.ts');
    for (const op of ['optimize_proposal', 'smart_match', 'ats_narrative', 'followup', 'parse_dom', 'batch_evaluate']) {
      assert.match(policy, new RegExp(`${op}: \\{\\s*operation: '${op}', credits: 0`), op);
    }
    assert.match(policy, /proposal: \{\s*operation: 'proposal', credits: SERVER_COST_PER_ACTION/);
    assert.match(policy, /cv: \{\s*operation: 'cv', credits: SERVER_COST_PER_ACTION/);
    assert.match(policy, /SERVER_COST_PER_ACTION = 20/);
  });

  test('B2B document analysis has no credit deduction in the evaluation function', () => {
    const fn = read('supabase/functions/b2b-evaluate-cv/index.ts');
    assert.doesNotMatch(fn, /consume_b2b_credit|deduct|charge(Credits|Org)/i);
  });

  test('the aiPolicy header no longer says analysis is billed to the organisation ledger', () => {
    const policy = read('server/_lib/aiPolicy.ts');
    assert.doesNotMatch(policy, /billed to an organisation's B2B credit/);
    assert.doesNotMatch(policy, /Each AI action/);
    assert.match(policy, /`batch_evaluate`\) is not metered/);
    assert.match(policy, /nothing\s+\*\s+deducts from the organisation's B2B credit ledger/);
    assert.match(policy, /bounded by technical limits only/);
  });

  test('credit amounts and prices were not touched', () => {
    const planCredits = read('server/_lib/planCredits.ts');
    assert.match(planCredits, /standard:\s*500,/);
    assert.match(planCredits, /pro:\s*2500,/);
    assert.match(planCredits, /elite:\s*5000,/);
    assert.match(planCredits, /B2B_ENTERPRISE:\s*10000,/);
  });
});

describe('plan cards promise only what exists', () => {
  const cards = pricing.slice(pricing.indexOf('export const PRICING_TIERS'));

  test('no resume-template, premium-template or multi-language promise', () => {
    assert.doesNotMatch(cards, /resume templates?/i);
    assert.doesNotMatch(cards, /premium templates?/i);
    assert.doesNotMatch(cards, /Multi language support/i);
    for (const file of ['src/prerender/StaticPages.tsx', 'src/App.tsx', 'src/prerender/entry.tsx', 'index.html']) {
      assert.doesNotMatch(read(file), /CV builder with templates|CV with templates|resume templates/i, file);
    }
  });

  test('the cards list real features: generation, job match with fair-use access (no exact number), CV builder export', () => {
    assert.match(cards, /AI CV optimization and cover letter or proposal generation/);
    // B3: the 3-per-day counter is per server instance (in memory), so no exact or per-account promise is made.
    assert.match(cards, /no credits\. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary/);
    assert.doesNotMatch(cards, /up to 3 per day|3 per day|per account|exactly 3/i);
    assert.match(read('server/_lib/rateLimit.ts'), /new Map/);
    assert.match(cards, /Job match analysis without the daily restriction of the Standard plan/);
    assert.doesNotMatch(cards.slice(0, cards.indexOf('Derived subsets')), /unlimited job|unlimited analys/i);
    assert.match(cards, /CV builder with PDF and DOCX export/);
    const policy = read('server/_lib/aiPolicy.ts');
    assert.match(policy, /nonProPlusDaily: \{ limit: 3/);
  });

  test('the Elite card describes the working multi-job proposal workspace and the template-based interview simulator', () => {
    assert.match(cards, /Multi-job proposal workspace/);
    assert.match(cards, /built-in question templates and local feedback, no credits/);
    assert.doesNotMatch(cards, /Interactive interview simulator/);
    assert.match(read('src/services/batchProposalService.ts'), /BATCH_PROPOSALS_ENABLED = false/);
  });

  test('the unenforced entitlement gates no longer promise monthly caps or templates', () => {
    const ent = read('src/lib/entitlements.ts');
    assert.doesNotMatch(ent, /Up to 5 tailored CV optimizations/);
    assert.doesNotMatch(ent, /Up to 3 custom cover letters/);
    assert.doesNotMatch(ent, /curated library of Standard resume templates/);
    assert.doesNotMatch(ent, /premium and modern resume template designs/);
    assert.doesNotMatch(ent, /export CVs in English, German, Turkish, Spanish, and French/);
    assert.match(ent, /There is no separate monthly cap/);
    assert.match(ent, /No resume template library is offered today/);
    // Only the wording changed: the gate keys and the tiers are the same.
    assert.match(ent, /featureKey:  'MONTHLY_CV_OPTIMIZE',\s*minTier:     'standard'/);
    assert.match(ent, /featureKey:  'MONTHLY_COVER_LETTER',\s*minTier:     'standard'/);
    assert.match(ent, /featureKey:  'STANDARD_TEMPLATES',\s*minTier:     'standard'/);
    assert.match(ent, /featureKey:  'PREMIUM_TEMPLATES',\s*minTier:     'pro'/);
    assert.match(ent, /featureKey:  'MULTI_LANGUAGE_SUPPORT',\s*minTier:     'pro'/);
  });
});

describe('plan names match the Paddle products', () => {
  test('site names are Standard / Pro / Elite, with no second naming scheme', () => {
    assert.match(pricing, /standard: "Standard"/);
    assert.match(pricing, /pro: "Pro"/);
    assert.match(pricing, /elite: "Elite"/);
    assert.doesNotMatch(pricing, /Starter|Professional|Advanced/);
    const card = read('src/components/pricing/PricingCard.tsx');
    assert.doesNotMatch(card, /Subscribe (Professional|Advanced|Starter)/);
    for (const file of ['src/prerender/entry.tsx', 'src/components/pricing/PricingTable.tsx']) {
      assert.doesNotMatch(read(file), /Starter|Professional|Advanced/, file);
    }
  });

  test('the Paddle descriptions use the same plan names', () => {
    assert.match(PROPOSED_DESCRIPTIONS.standard, /^Standard plan/);
    assert.match(PROPOSED_DESCRIPTIONS.pro, /^Pro plan[\s\S]*Standard plan/);
    assert.match(PROPOSED_DESCRIPTIONS.elite, /^Elite plan[\s\S]*Pro plan/);
    for (const text of Object.values(PROPOSED_DESCRIPTIONS)) assert.doesNotMatch(text, /Starter|Professional|Advanced/);
  });

  test('prices stay where they were', () => {
    const money = read('src/config/money.ts');
    for (const cents of ['899', '1699', '4399', '17899']) assert.match(money, new RegExp(cents));
  });
});

describe('the closed B2B Batch Generator is not offered to customers', () => {
  test('it is not in the navigation and not linked from the shell or the CRM', () => {
    assert.doesNotMatch(read('src/config/tierNav.ts'), /batch-proposal|B2B Batch Generator/);
    assert.doesNotMatch(read('src/components/AppShell.tsx'), /batch-proposal/);
    const crm = read('src/pages/ApplicationsCRM.tsx');
    assert.doesNotMatch(crm, /batch-proposal/);
    assert.match(crm, /navigate\('\/dashboard\/proposals'\)/);
  });

  test('the working Multi-Job Proposal Engine stays in the navigation and its route exists', () => {
    assert.match(read('src/config/tierNav.ts'), /to: '\/dashboard\/proposals', label: 'Multi-Job Proposals'/);
    assert.match(read('src/App.tsx'), /\/dashboard\/proposals/);
  });
});
