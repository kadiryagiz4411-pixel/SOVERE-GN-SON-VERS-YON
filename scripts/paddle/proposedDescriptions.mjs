/**
 * PROPOSED Paddle product descriptions. These are proposals only: nothing in the repository applies them.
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

const CREDIT_USE_SHORT =
  'Each generation of a proposal, cover letter, CV or optimized CV uses 20 credits (the first proposal and first CV of each account are free). A failed generation is not charged.';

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
  '- Job match analysis of your CV against a job description: uses no credits. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary';

const POLICY_LINKS = 'Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.';

const SUBSCRIPTION_FOOTER = [CREDIT_USE, CREDIT_ALLOCATION, CANCEL_AND_PAUSE, POLICY_LINKS];

export const PROPOSED_DESCRIPTIONS = {
  single_pass:
    'One-time purchase that adds one Single Pass credit to your Sovereign account (sign in with the email you paid with). The credit covers one AI generation, for example one tailored CV optimization or one cover letter or proposal, and the result can be exported as a PDF. No subscription and no automatic renewal. Refunds follow https://sovereignapp.pro/refund. Sovereign does not offer a voluntary worldwide money-back guarantee. Mandatory consumer rights are not excluded. AI output can contain errors, results vary, and no interview, job offer or other outcome is promised.',

  standard: [
    'Standard plan for job seekers.',
    '- 500 credits per month',
    '- AI CV optimization and cover letter or proposal generation (20 credits per generation)',
    STANDARD_JOB_MATCH + '.',
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  pro: [
    'Pro plan for job seekers. Includes everything in the Standard plan.',
    '- 2,500 credits per month',
    '- Job match analysis without the daily restriction of the Standard plan (uses no credits)',
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  elite: [
    'Elite plan for job seekers applying to several roles. Includes everything in the Pro plan.',
    '- 5,000 credits per month',
    '- Multi-job proposal workspace: add a file with several job postings, compare the postings with your profile and generate a proposal for the postings you choose (20 credits per generated proposal)',
    '- Interview practice simulator, text and, where your browser supports it, voice. The questions are built-in templates based on your CV and the job description and the feedback is a simple local check. It is not AI-generated and uses no credits.',
    ...SUBSCRIPTION_FOOTER,
  ].join('\n'),

  enterprise: [
    'Sovereign B2B (Enterprise / Agency) is software for analysing CV documents your organization is authorized to process. For each document it produces an evidence report: what the document states and where it mentions each job requirement you entered, with a source excerpt. A requirement with no mention is reported as "no mention found", not as a finding about the person.',
    'Sovereign does not score, rank, categorize, shortlist or recommend people and does not make or support hiring decisions. It is not a recruitment, staffing or placement service. Your organization decides what to do with each document and is responsible for a lawful basis and for informing the people concerned.',
    'Includes everything in the Elite plan, plus:',
    '- Bulk upload of up to 2,000 CV files per upload, one evidence report per document',
    '- One file with several CVs, up to 50 documents per file',
    '- Document analysis uses no credits; technical limits are 30 bulk analyses per minute and 6 multi-CV file requests per 10 minutes per user',
    '- Memory bank of notes you write, activity history and read-only report links you can share and close',
    '- Team workspace; the seat limit is the organization limit',
    '- 10,000 credits per month for the Elite generation tools',
    CREDIT_USE_SHORT,
    CREDIT_ALLOCATION,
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
