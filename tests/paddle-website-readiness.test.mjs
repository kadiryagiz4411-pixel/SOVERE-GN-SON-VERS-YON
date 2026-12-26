/**
 * Customer-facing claims must stay aligned with the software: product identity, prices, limits,
 * legal links, seller disclosure, and the unapplied catalog proposal.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PROPOSED_DESCRIPTIONS } from '../scripts/paddle/proposedDescriptions.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const PUBLIC_SURFACES = [
  'index.html',
  'src/prerender/StaticPages.tsx',
  'src/config/pricing.ts',
  'src/pages/Terms.tsx',
  'src/pages/Privacy.tsx',
  'src/pages/Refund.tsx',
  'src/components/landing/HeroSection.tsx',
  'src/components/landing/HowItWorksSection.tsx',
  'src/components/landing/FeaturesSection.tsx',
  'src/components/landing/FaqSection.tsx',
  'src/components/landing/FreelancePlatformSection.tsx',
  'src/components/landing/StatsCounterSection.tsx',
  'src/components/landing/PlanShowcaseSection.tsx',
  'src/components/landing/LiveDemoSection.tsx',
  'src/components/landing/BeforeAfterSection.tsx',
  'src/pages/CVBuilder.tsx',
  'src/components/Footer.tsx',
  'src/components/TrialBanner.tsx',
  'src/components/landing/TierComparisonSection.tsx',
  'src/components/seo/SEOPageTemplate.tsx',
  'src/components/seo/AcceptanceRateSEOTemplate.tsx',
  'src/components/seo/FreelanceSEOTemplate.tsx',
  'src/i18n/translations.ts',
  'src/components/SupportChatbot.tsx',
  'docs/product/ENTERPRISE_AGENCY_PRICING.md',
];

describe('product identity and unsupported outcome claims', () => {
  test('the public product description says Sovereign is software and not a recruitment agency', () => {
    for (const file of ['index.html', 'src/prerender/StaticPages.tsx']) {
      const text = read(file);
      assert.match(text, /Sovereign is software/);
      assert.match(text, /not a recruitment agency/);
      assert.doesNotMatch(text, /guarantee(s|d)? (an? )?(interview|job|employment)/i);
    }
  });

  test('public surfaces do not advertise acceptance probability, automatic rejection, or invented capacity', () => {
    for (const file of PUBLIC_SURFACES) {
      const text = read(file);
      assert.doesNotMatch(text, /acceptance probability/i, file);
      assert.doesNotMatch(text, /exact acceptance probability/i, file);
      assert.doesNotMatch(text, /automatic filtering/i, file);
      assert.doesNotMatch(text, /3,000 (resumes|CVs|documents|PDF)/i, file);
      assert.doesNotMatch(text, /50\+ languages|50\+ dil|Languages Supported|Languages supported/i, file);
      assert.doesNotMatch(text, /Win More Jobs|Start Winning Proposals|acceptance score prediction/i, file);
      assert.doesNotMatch(text, /\$39\/mo|real acceptance score|Average applicant score|Get your real probability/i, file);
      assert.doesNotMatch(text, /Find who reviews your application|See who actually reviews/i, file);
      assert.doesNotMatch(text, /rank job postings|rank the postings/i, file);
      assert.doesNotMatch(text, /1 manager and 5 human resources seats/i, file);
    }
  });

  test('B2B copy stays evidence-only and the document workflow remains present', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /No scoring, ranking or hiring decisions about people/);
    assert.match(pricing, /Bulk upload of up to 2,000 CV files per upload/);
    assert.doesNotMatch(pricing, /per month for your team|3,000/);
    assert.match(read('src/pages/B2BDashboard.tsx'), /Team Document Evidence Analysis/);
    assert.match(read('src/components/b2b/DocumentReportList.tsx'), /DocumentReportList|document report/i);
    assert.match(PROPOSED_DESCRIPTIONS.enterprise, /does not score, rank, shortlist or recommend people/);
  });
});

describe('prices, credits and catalog proposal', () => {
  test('approved prices and credit allocations are unchanged', () => {
    const money = read('src/config/money.ts');
    assert.match(money, /standard: \{ monthly: 899, annual: 8291 \}/);
    assert.match(money, /pro: \{ monthly: 1699, annual: 15291 \}/);
    assert.match(money, /elite: \{ monthly: 4399, annual: 39591 \}/);
    assert.match(money, /enterprise: \{ monthly: 17899, annual: 161091 \}/);
    assert.match(money, /single_pass: \{ oneTime: 199 \}/);
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /standard: 500/);
    assert.match(pricing, /pro: 2500/);
    assert.match(pricing, /elite: 5000/);
    assert.match(pricing, /enterprise: 10000/);
  });

  test('the catalog proposal is marked unapplied, fits the length limit, and matches the site limits', () => {
    const doc = read('docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md').replace(/\r\n/g, '\n');
    assert.match(doc, /NOT APPLIED/);
    assert.match(doc, /Revision 10/);
    assert.ok(PROPOSED_DESCRIPTIONS.enterprise.length >= 1900 && PROPOSED_DESCRIPTIONS.enterprise.length <= 1950);
    assert.doesNotMatch(doc, /Owner approval of the exact text above: \*\*given\*\*/);
    for (const text of Object.values(PROPOSED_DESCRIPTIONS)) {
      assert.ok(text.length <= 2048);
      assert.ok(doc.includes(text.replace(/\r\n/g, '\n')));
    }
    assert.match(PROPOSED_DESCRIPTIONS.elite, /compare the postings with your profile/);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.elite, /rank the postings/);
    assert.match(read('docs/PADDLE_DOMAIN_APPROVAL_REPORT.md'), /Current approval status: \*\*Failed\*\*/);
    assert.doesNotMatch(read('docs/PADDLE_DOMAIN_APPROVAL_REPORT.md'), /domain is approved/i);
  });
});

describe('legal disclosure and enterprise document', () => {
  test('legal routes exist and the owner postal address is published without an editorial placeholder', () => {
    const app = read('src/App.tsx');
    for (const path of ['/terms', '/privacy', '/refund', '/contact', '/pricing']) {
      assert.match(app, new RegExp(`path="${path}"`));
    }
    const legal = read('src/config/legal.ts');
    assert.match(legal, /businessAddress: ''/);
    assert.match(legal, /legalName: 'Kadir Yağız'/);
    const block = read('src/components/legal/LegalPage.tsx');
    assert.match(block, /SELLER_PROFILE\.supportEmail/);
    assert.doesNotMatch(block, /185\. Sokak/);
    assert.match(block, /trading as \{SELLER_PROFILE\.brandName\}/);
    assert.doesNotMatch(block, /OWNER INPUT REQUIRED/);
    assert.match(read('src/pages/Refund.tsx'), /SellerIdentityBlock/);
    assert.match(read('src/components/Footer.tsx'), /to: '\/terms'/);
    assert.match(read('src/components/Footer.tsx'), /to: '\/refund'/);
    assert.match(read('src/components/Footer.tsx'), /to: '\/privacy'/);
    assert.match(read('src/components/Footer.tsx'), /to: '\/contact'/);
    assert.match(read('src/components/Footer.tsx'), /to: '\/pricing'/);
    assert.match(read('src/prerender/StaticChrome.tsx'), /to: '\/pricing'/);
  });

  test('the enterprise pricing document and PDF state the real price and the exclusions', () => {
    const doc = read('docs/product/ENTERPRISE_AGENCY_PRICING.md');
    assert.match(doc, /\$178\.99/);
    assert.match(doc, /\$1,610\.91/);
    assert.match(doc, /10,000 credits/);
    assert.match(doc, /2,000 CV files per upload/);
    assert.match(doc, /not a monthly document quota/);
    assert.match(doc, /rank candidates/);
    assert.match(doc, /not an individually negotiated contract/);
    assert.match(doc, /Kadir Yağız/);
    assert.doesNotMatch(doc, /OWNER INPUT REQUIRED/);
    assert.ok(existsSync(join(ROOT, 'public/enterprise-agency-pricing.pdf')));
    const stats = read('src/components/landing/StatsCounterSection.tsx');
    assert.match(stats, /value: 14/);
    assert.match(stats, /CV output languages/);
    assert.doesNotMatch(stats, /value: 50/);
    const cv = read('src/pages/CVBuilder.tsx');
    const serverLangs = read('server/_lib/outputLanguage.ts');
    for (const code of ['en', 'tr', 'de', 'fr', 'es', 'pt', 'it', 'nl', 'pl', 'ru', 'zh', 'ja', 'ko', 'ar']) {
      assert.match(cv, new RegExp(`code: '${code}'`));
      assert.match(serverLangs, new RegExp(`${code}:`));
    }
    assert.doesNotMatch(cv, /code: 'hi'|code: 'sv'/);
    assert.match(read('src/components/TrialBanner.tsx'), /PLAN_PRICES\.elite\.monthly/);
    assert.doesNotMatch(read('src/components/TrialBanner.tsx'), /\$39/);
    assert.match(read('src/components/b2b/EvidenceReportView.tsx'), /not a finding about the person/);
    assert.doesNotMatch(read('docs/PADDLE_REVIEW_PACKAGE.md'), /185\. Sokak/);
    assert.doesNotMatch(read('docs/product/ENTERPRISE_AGENCY_PRICING.md'), /185\. Sokak/);
    assert.doesNotMatch(read('docs/PADDLE_REVIEW_PACKAGE.md'), /OWNER INPUT REQUIRED: \.\.\./);
    assert.match(read('src/components/pricing/PricingTable.tsx'), /\/enterprise-agency-pricing\.pdf/);
    const cvBuilder = read('src/pages/CVBuilder.tsx');
    assert.doesNotMatch(cvBuilder, /canGenerateCV|3 CVs per day|CV credits remaining \(today\)/);
    assert.match(cvBuilder, /There is no separate daily CV quota in the browser/);
    assert.match(read('server/_lib/aiPolicy.ts'), /cv: \{\s*operation: 'cv', credits: SERVER_COST_PER_ACTION/);
    assert.match(read('src/components/landing/FaqSection.tsx'), /not a hiring probability/);
    assert.doesNotMatch(read('src/components/landing/FaqSection.tsx'), /Sovereign scores fit/);
    assert.match(read('server/billing/checkout.ts'), /one AI generation/);
    assert.doesNotMatch(read('server/billing/checkout.ts'), /one tailored CV and job match report/);
    assert.match(read('server/_lib/aiPolicy.ts'), /smart_match: \{\s*operation: 'smart_match', credits: 0/);
    assert.doesNotMatch(read('src/components/upload/UniversalJobUpload.tsx'), /jobs ranked/);
    assert.match(read('src/components/upload/UniversalJobUpload.tsx'), /compared with your profile/);
    assert.doesNotMatch(read('src/components/landing/PlanShowcaseSection.tsx'), /Score Breakdown/);
    assert.doesNotMatch(read('src/config/pricing.ts'), /Most Popular/);
    assert.doesNotMatch(read('src/i18n/translations.ts'), /Most Popular|En Popüler|Am beliebtesten|Le plus populaire/);
    assert.doesNotMatch(read('src/pages/DemoPage.tsx'), /High-Converting|lifetime-deal|10 Seconds/);
    assert.match(read('src/pages/DemoPage.tsx'), /Sovereign is software/);
    assert.doesNotMatch(read('src/lib/fitScore.ts'), /High rejection risk|will skip it|Clients filter/);
    assert.match(read('src/lib/fitScore.ts'), /not a prediction that a client will reject you/);
    assert.doesNotMatch(read('src/components/seo/FreelanceSEOTemplate.tsx'), /Win More|in 10 seconds/);
    assert.doesNotMatch(read('src/components/growth/FitScorePanicTester.tsx'), /scores the overlap instantly|inbound magnet|Fit Score: \$\{/);
    assert.match(read('src/components/growth/FitScorePanicTester.tsx'), /Advisory fit estimate: \$\{result\.score\}%/);
    assert.doesNotMatch(read('src/lib/competitiveScoring.ts'), /improve your chances|Highly Competitive|push you into the top tier/);
    assert.doesNotMatch(read('src/lib/freelanceClusters.ts'), /High probability of client engagement|push you to the top/);
    assert.match(read('src/lib/competitiveScoring.ts'), /not a prediction of rejection/);
    assert.doesNotMatch(read('supabase/functions/generate-job-recommendations/index.ts'), /Acceptance probability/);
    assert.match(read('supabase/functions/generate-job-recommendations/index.ts'), /not live listings/);
    assert.match(read('src/components/dashboard/JobRecommendations.tsx'), /not live job postings/);
    assert.doesNotMatch(read('src/components/dashboard/JobRecommendations.tsx'), /Apply on \{job\.platform\}/);
    assert.match(read('src/components/dashboard/DetailedAnalysisReport.tsx'), /not verified market data/);
    assert.doesNotMatch(read('supabase/functions/generate-proposal/index.ts'), /Highly Competitive|push you into the top tier|Top 10%/);
    assert.doesNotMatch(read('src/components/upload/UniversalJobUpload.tsx'), /Win Probability|Rank Jobs|Ranking jobs|Ranking complete/);
    assert.match(read('src/components/upload/UniversalJobUpload.tsx'), /Compare job postings/);
    assert.doesNotMatch(read('src/components/dashboard/ProposalCard.tsx'), /Win Probability/);
    assert.match(read('src/components/dashboard/ProposalCard.tsx'), /Advisory fit estimate/);
    assert.doesNotMatch(read('src/components/seo/SEOPageTemplate.tsx'), /Top 38%|Top 12%/);
    assert.doesNotMatch(read('src/components/seo/FreelanceSEOTemplate.tsx'), /Top 5%|top \$\{profession/);
    assert.doesNotMatch(read('src/lib/competitiveScoring.ts'), /Top 10%|Bottom 30%/);
    assert.doesNotMatch(read('src/lib/seoData.ts'), /Top 10%|Bottom 30%/);
    assert.doesNotMatch(read('src/lib/freelanceClusters.ts'), /Top 5%|Bottom 40%/);
    assert.doesNotMatch(read('src/lib/matchScore.ts'), /Acceptance sits around/);
    assert.doesNotMatch(read('server/_lib/matchScore.ts'), /Acceptance sits around/);
    assert.match(read('src/pages/ApplyQueue.tsx'), /not an acceptance probability/);
    assert.doesNotMatch(read('src/pages/ApplyQueue.tsx'), /You should NOT apply|best opportunities while you were away/);
    assert.doesNotMatch(read('src/pages/ApplicationsCRM.tsx'), /TechCorp|Weekly Job Match Alerts|new matches/);
    assert.match(read('src/pages/ApplicationsCRM.tsx'), /does not fetch live job matches/);
    assert.doesNotMatch(read('src/components/dashboard/ApplicationTracker.tsx'), /TechCorp/);
    assert.doesNotMatch(read('src/i18n/translations.ts'), /5 applications per day|Why your applications are getting rejected|Freelancerlar için iş kazandıran|Der Assistent, der Freelancer einstellt|qui fait embaucher/);
    assert.match(read('docs/PRODUCTION_RELEASE.md'), /Current Paddle Live domain approval status is \*\*Failed\*\*/);
    assert.match(read('docs/PADDLE_ONBOARDING_AUDIT.md'), /Live checkout domain approval is \*\*Failed\*\*/);
    assert.doesNotMatch(read('docs/PRODUCTION_RELEASE.md'), /Approved domain:/);
    const pdf = readFileSync(join(ROOT, 'public/enterprise-agency-pricing.pdf'));
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.doesNotMatch(read('src/components/dashboard/FeaturePanel.tsx'), /Visual Probability Graph|acceptance odds|Get replies and results/);
    assert.match(read('src/components/dashboard/FeaturePanel.tsx'), /Not a hiring probability/);
    assert.doesNotMatch(read('src/components/dashboard/FullStrategyModal.tsx'), />Fit Score</);
    assert.match(read('src/components/dashboard/FullStrategyModal.tsx'), /Advisory fit estimate/);
    assert.match(read('src/components/dashboard/FullStrategyModal.tsx'), /not verified market data/);
    assert.doesNotMatch(read('src/components/dashboard/EliteAnalytics.tsx'), /Math\.random|Recommended Company Types/);
    assert.match(read('src/components/dashboard/EliteAnalytics.tsx'), /does not invent match percentages/);
    assert.doesNotMatch(read('src/components/landing/AcceptancePredictorSection.tsx'), /Saving your job description|uploaded\. Paste job description/);
    assert.match(read('src/components/landing/AcceptancePredictorSection.tsx'), /This page did not read the file/);
    assert.doesNotMatch(read('src/components/landing/LiveProofSection.tsx'), /Perfect match\. Apply now|48h Deliverable|Probabilité d'acceptation|This is what you get/);
    assert.match(read('src/components/landing/LiveProofSection.tsx'), /not live customer output/);
    assert.match(read('src/components/dashboard/DecisionMakerModal.tsx'), /do not identify a named person/);
    assert.doesNotMatch(read('src/pages/FitScoreChecker.tsx'), /clients will filter you out|instant Fit Score/);
    assert.match(read('src/pages/FitScoreChecker.tsx'), /not a prediction that a client will reject you/);
    assert.doesNotMatch(read('src/components/seo/ProposalsForTemplate.tsx'), /Win \$\{stack\.intent\}|Instant Fit Score/);
    assert.match(read('src/components/seo/ProposalsForTemplate.tsx'), /Results are not guaranteed/);
    assert.doesNotMatch(read('src/components/landing/LiveProofSection.tsx'), /Apply directly|This company needs you|Perfect for you/);
    assert.doesNotMatch(read('src/components/landing/ExtensionDownloadSection.tsx'), /B2B lead routing/);
    assert.doesNotMatch(read('src/components/landing/ExtensionSecondPart.tsx'), /0\.2s|Data Accuracy/);
    assert.doesNotMatch(read('src/components/landing/CVOptimizerSection.tsx'), /PDF or TXT|PDF oder TXT|PDF ou TXT|PDF veya TXT/);
    assert.match(read('src/components/landing/CVOptimizerSection.tsx'), /PDF or DOCX/);
    assert.match(read('src/lib/cvExport.ts'), /exportCVAsDOCX/);
    assert.doesNotMatch(read('src/components/landing/LiveDemoSection.tsx'), /see your score/);
    assert.match(read('src/components/landing/LiveDemoSection.tsx'), /sample advisory estimate/);
  });
});
