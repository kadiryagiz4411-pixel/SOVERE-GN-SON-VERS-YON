/**
 * PROPOSED Paddle product descriptions. These are proposals only: nothing in the repository applies them.
 *
 * Revision 10 (2026-12-26): Live-ready catalog texts. All five descriptions use the same section layout. Enterprise /
 * Agency is shortened below 2,000 characters and still says 2,000 is an upload and queue limit. Elite states that the
 * advisory fit estimate orders job postings for the applicant and does not rank people. Filter wording does not decide
 * whether Paddle treats those filters as categorization of people; that question is in
 * docs/compliance/PADDLE_COMPLIANCE_CLARIFICATION.md. Nothing here has been written to Paddle.
 *
 * Revision 9 (2026-12-26): final accuracy review. Single Pass now says the free first proposal or CV, and then any monthly
 * credits of at least 20, are used before the pass credit (`ai_action_reserve`). Enterprise / Agency now says 2,000 is an
 * upload and queue limit. Nothing here has been written to Paddle.
 *
 * Revision 8 (2026-12-26): accuracy review against the code. "CV analysis" is not used for Standard or Pro, because the
 * CV Document Analyzer is Elite and above. Elite now says job postings are listed by an advisory fit estimate and names
 * the CV Document Analyzer. Enterprise / Agency now says the document list can be filtered by processing state and by
 * whether a requirement is mentioned. Nothing here has been written to Paddle.
 *
 * Revision 7 (2026-12-26): each plan now names the real product it sells. Standard, Pro and Elite describe CV analysis,
 * CV improvement and job-application optimization. Enterprise / Agency describes document-evidence analysis and bulk
 * document processing. The texts still omit hiring guarantees, candidate ranking and unlimited usage. Nothing here has
 * been written to Paddle.
 *
 * Revision 5 (2026-12-23): the Elite line says the workspace compares job postings with the applicant's own profile. It does
 * not say the postings are ranked. The Enterprise line no longer states a fixed seat count: invitations stop at the
 * organization's stored `max_seats`, the schema default is 10, and a local unapplied draft uses 6. Bulk upload is still
 * described as up to 2,000 files per upload, and each file may be up to 10 MB. Nothing here has been written to Paddle.
 *
 * Revision 4 (2026-12-22): the Standard job match line no longer states a number or "per account" (the counter is per server
 * instance, so the honest statement is "daily job-analysis access subject to service fair-use controls; availability may vary");
 * the Pro line says "daily restriction". Elite, Enterprise and Single Pass are unchanged from revision 3. Sovereign has no
 * subscription pause: the only pause is the in-app ACCOUNT pause, which never changes billing.
 *
 * Revision 3 (2026-12-22): three wording fixes from the pre-Live audit. (B1) an in-app pause stops only credit-spending
 * generation (Enterprise: and document analysis), not "AI use" in general; (B2) the annual allocation is applied when the
 * monthly credit cycle is processed, one allowance per processed cycle, and is not accumulated by itself; (B3) the Standard job
 * match limit is a fair-use limit of about 3 per day, not an exact global cap. No price, credit amount or entitlement changed.
 *
 * Revision 2 (2026-12-22): re-audited claim by claim against the code before any Live write. Every sentence below is
 * backed by something the application does today; docs/compliance/PADDLE_DESCRIPTION_CLAIM_AUDIT.md lists, per product,
 * what was correct, what was wrong and which source file proves it. The same text is quoted in
 * docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md; tests/paddle-cli-compliance.test.mjs keeps the two in step
 * and checks the numbers and the credit rules against the code.
 *
 * Keys are the repository plan ids. The Paddle product ids below were READ from the accounts on 2026-12-22
 * (read-only); they are identifiers, not secrets.
 */

export const PADDLE_PRODUCT_IDS = {
  sandbox: {
    single_pass: 'pro_01ma0y6pgw4rtr8r5fng0pvx59',
    standard: 'pro_01ma0wyd86577htxrg85eze7v7',
    pro: 'pro_01ma0x9kdn9k09kv12pzgrvgqz',
    elite: 'pro_01ma0xmkwaywk69nj0vrre4kex',
    enterprise: 'pro_01ma0y1bvg0zp1vg6a6m5bhjy1',
  },
  production: {
    single_pass: 'pro_01ma3erdbshwj78tkpd3xtey02',
    standard: 'pro_01ma3dhk9dm6xxjd8f2gnjjhjv',
    pro: 'pro_01ma3dtehwpn819cvkr2s6mc4y',
    elite: 'pro_01ma3dzbpzakbp12684rqpv45p',
    enterprise: 'pro_01ma3efjf6yk81r16bjkejpn0q',
  },
};

// What a credit pays for. Only a proposal / cover letter, a CV and a CV optimization are charged (server/_lib/aiPolicy.ts,
// supabase/functions/_shared/actionCredits.ts: 20 credits). Job match analysis, proposal refinement and follow-up text are
// not charged. A failed generation is refunded (server/_lib/aiGate.ts, settle with outcome 'refund').
const CREDIT_USE =
  'Each generation of a proposal, cover letter, CV or optimized CV uses 20 credits, after the free first proposal and first CV that every account gets. A generation that fails is not charged. When credits run out, generation pauses until the next allocation.';

// Mirrors reset_monthly_credits_if_due (20261219120000_sandbox_credit_alias_sync.sql): the allocation is applied when the monthly
// credit cycle is processed (on a paid renewal, or the first time the account is used after its reset date), not on a clock that runs
// by itself. Monthly billing resets the balance to the allowance. Annual billing adds ONE allowance per processed cycle and caps the
// balance at twice the allowance (LEAST(remaining + limit, limit * 2)); months in which no cycle was processed are not added up.
const CREDIT_ALLOCATION =
  'Credits are allocated when the monthly credit cycle is processed. Monthly billing: unused credits do not roll over; the balance resets to the monthly allowance at renewal. Annual billing: one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up.';

// Terms of Service section 5 (cancellation: from the Billing page or the Paddle receipt link; access runs to the end of the paid
// period) and supabase/functions/manage-subscription (an app pause does not change billing). The pause is checked only for
// operations that spend credits (server/_lib/aiGate.ts, account_paused); free operations such as job match still run.
const CANCEL_AND_PAUSE =
  'Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops generation that uses credits and keeps your credits, but it does not stop billing.';

// Enterprise: a paused account is also refused for document analysis (isB2BEntitled in server/_lib/aiCredits.ts).
const CANCEL_AND_PAUSE_B2B =
  'Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops credit-using generation and document analysis but keeps your credits; billing continues.';

// Standard job match: accounts without Pro are limited to 3 per day by a counter that lives in each server instance's memory
// (server/_lib/rateLimit.ts). It is neither exact nor global, so no number and no per-account promise is made (revision 4).
const STANDARD_JOB_MATCH =
  '- Job match analysis of your CV against a job description: uses no credits. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary.';

const POLICY_LINKS = 'Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.';

const SUBSCRIPTION_FOOTER = [
  'Credits',
  CREDIT_USE,
  CREDIT_ALLOCATION,
  'Account',
  CANCEL_AND_PAUSE,
  POLICY_LINKS,
];

export const PROPOSED_DESCRIPTIONS = {
  single_pass: [
    'Single Pass. One-time purchase for CV and job-application work.',
    'Includes',
    '- One Single Pass credit added to your Sovereign account. Sign in with the email you paid with.',
    '- One AI generation, for example one tailored CV optimization or one cover letter or proposal.',
    '- PDF export of the result.',
    'Spend order',
    '- If the account still has its free first proposal or first CV, or at least 20 monthly credits, that balance is used before the Single Pass credit.',
    'Account',
    '- No subscription and no automatic renewal.',
    '- Refunds follow https://sovereignapp.pro/refund. Sovereign does not offer a voluntary worldwide money-back promise. Mandatory consumer rights are not excluded.',
    '- AI output can contain errors, results vary, and no interview, job offer or other outcome is promised.',
  ].join('\n'),

  standard: [
    'Standard plan for job seekers. CV improvement and job-application optimization, with job match analysis of your own CV.',
    'Includes',
    '- 500 credits per month',
    '- AI CV optimization and cover letter or proposal generation (20 credits per generation)',
    '- CV builder with PDF and DOCX export',
    STANDARD_JOB_MATCH,
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  pro: [
    'Pro plan for job seekers. Includes everything in the Standard plan, including CV improvement and job-application optimization.',
    'Includes',
    '- 2,500 credits per month',
    '- Job match analysis without the daily restriction of the Standard plan (uses no credits)',
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  elite: [
    'Elite plan for job seekers applying to several roles. Includes everything in the Pro plan, including CV improvement and job-application optimization.',
    'Includes',
    '- 5,000 credits per month',
    '- Multi-job proposal workspace: add a file with several job postings, compare the postings with your profile, list them by an advisory fit estimate, and generate a proposal for the postings you choose (20 credits per generated proposal). The advisory fit estimate orders job postings for the applicant. It does not rank people.',
    '- CV Document Analyzer: paste one CV and optional job requirements. The report lists what the text states and where it mentions each requirement. It runs in the browser, uses no credits, and does not score the document.',
    '- Interview practice simulator, text and, where your browser supports it, voice. The questions are built-in templates based on your CV and the job description and the feedback is a simple local check. It is not AI-generated and uses no credits.',
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  enterprise: [
    'Enterprise / Agency plan. Agency bulk document processing of CV documents you are authorized to process.',
    'Includes everything in the Elite plan, plus',
    '- One evidence report per document: what it states and where it mentions each requirement, with a source excerpt. "No mention found" is not a finding about the person.',
    '- Sovereign does not score, rank, shortlist or recommend people and does not make hiring decisions. It is not a recruitment, staffing or placement service.',
    '- The document list can be filtered by processing state and by whether a requirement is mentioned. Filters do not score or rank people.',
    '- Your organization decides and needs a lawful basis.',
    '- Bulk upload of up to 2,000 CV files per upload. This is an upload and queue limit.',
    '- One file with several CVs, up to 50 documents per file.',
    '- Document analysis uses no credits; technical limits are 30 bulk analyses per minute and 6 multi-CV file requests per 10 minutes per user.',
    '- Memory bank of notes you write, activity history, read-only report links you can share and close.',
    '- Team workspace. Seat limit is the organization limit.',
    '- 10,000 credits per month for the Elite generation tools.',
    'Credits',
    'Proposal, cover letter, CV or optimized CV: 20 credits. First proposal and first CV are free. A failed generation is not charged.',
    CREDIT_ALLOCATION,
    'Account',
    CANCEL_AND_PAUSE_B2B,
    POLICY_LINKS,
  ].join('\n'),
};

/** Phrases that must never appear in a proposed description (see tests/paddle-cli-compliance.test.mjs). */
export const FORBIDDEN_DESCRIPTION_PHRASES = [
  '3,000',
  'rank up to',
  'rank the postings',
  'rank job postings',
  'upload and rank',
  'priority high speed',
  'high-speed processing',
  'unlimited',
  'fraud',
  'get hired',
  'guarantee',
  'shortlist candidates',
  'hiring decision support',
  'recruitment agency',
  'staffing service',
  'GDPR compliant',
  'KVKK compliant',
  // Not backed by any plan-gated feature in the app today (no template picker exists; see the claim audit).
  'resume templates',
  'premium templates',
  // Not what the code does.
  'each AI action uses 20 credits',
  'unused credits rollover',
  'pause your subscription',
  // Pausing only blocks credit-spending generation (and Enterprise document analysis), not every AI feature.
  'stops AI use',
  // Allocation is applied per processed cycle; it does not build up by itself.
  "each month's allowance is added",
  'up to 3 per day',
  // The job match counter is per server instance: no per-account or exact-number promise.
  'per account',
  'analyses per account',
  'subscription pause',
  'AI-powered interview',
  'ai interview',
];
