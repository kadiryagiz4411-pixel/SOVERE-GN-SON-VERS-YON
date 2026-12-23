# Paddle product descriptions: claim-by-claim audit (before any Live write)

Date: 2026-12-22. Method: every statement in the five description texts (the text that is on Live today, and the first
proposal made earlier the same day) was compared with the code. Nothing was written to Paddle. Final texts:
`docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md` (revision 4; revision 3 corrected the pause, annual-allocation and Standard job match
wording; revision 4 removes the number and "per account" from the Standard job match line, see sections 2 and 3). Status of the verdicts: **Correct** = the code does it;
**Wrong** = the code contradicts it or the feature no longer exists; **Misleading** = true only in part; **Unverified** = no code
enforces or implements it, so it must not be promised.

## 1. Does B2B CV analysis spend credits? (No.)

| Question | Answer | Evidence |
|---|---|---|
| Does the Agency analysis route charge credits? | No. The policy for `batch_evaluate` is `credits: 0`. | `server/_lib/aiPolicy.ts` (`batch_evaluate: credits: 0`), `server/batch/evaluate.ts` runs through `runWithGate` with that policy |
| Does the edge function that analyses one uploaded CV deduct anything? | No. It contains no call to `apply_credit_change`, `consume_credit`, `consume_b2b_credit`, `deductActionCredits` or `assertActionCredits`. It only limits to 30 analyses per minute per user and (new, local) 2,000 documents waiting or in flight per organization. | `supabase/functions/b2b-evaluate-cv/index.ts` |
| Is there an organization credit meter that deducts? | No. The ledger is read-only; `consume_b2b_credit` is callable by the service role only and nothing calls it. | `src/services/b2b/creditSystem.ts`, `src/components/b2b/CreditMeter.tsx` |
| What does the product say to the customer? | "Document analysis here does not use your subscription credits." | `src/pages/B2BDashboard.tsx`, `src/config/b2bLimits.ts` |
| So what is the 10,000-credit allowance for? | The Enterprise plan's personal credit balance (`PLAN_MONTHLY_CREDITS.enterprise = 10000`), spent by the same paid generation tools as every other plan (proposal / cover letter, CV, CV optimization, 20 credits each). | `src/config/pricing.ts`, `server/_lib/planCredits.ts`, `server/_lib/aiPolicy.ts` |

Conclusion: the old text and the first proposal both put "10,000 credits (each AI action uses 20 credits)" next to document analysis.
That reads as if each analysed CV costs 20 credits (= 500 CVs a month). It does not: analysis is not metered, and is bounded by
technical limits (2,000 files per upload, 50 documents per file, 30 bulk analyses per minute per user, 6 multi-CV requests per 10
minutes per user). Revision 2 says exactly that, and attaches the 10,000 credits to the generation tools.

## 2. Credit rules that every subscription text must follow

| Rule | Verdict | Evidence |
|---|---|---|
| Plan allowances 500 / 2,500 / 5,000 / 10,000 credits per month | Correct | `src/config/pricing.ts` `PLAN_MONTHLY_CREDITS`, `server/_lib/planCredits.ts` |
| "Each AI action uses 20 credits" | **Misleading as written.** Charged: proposal / cover letter, CV, CV optimization. Not charged: job match (`smart_match`), proposal refinement, follow-up text, page parser, interview simulator (no model call), Agency document analysis. | `server/_lib/aiPolicy.ts`, `supabase/functions/_shared/actionCredits.ts`, `src/services/interviewSim.ts` |
| The first proposal and first CV of an account are free | Correct (spent before credits) | `server/_lib/aiGate.ts` `freeAllowanceKind`; `src/pages/Dashboard.tsx` |
| A generation that fails is not charged | Correct (reservation is refunded when the result is not a genuine AI result) | `server/_lib/aiGate.ts` `settleAiAction ... 'refund'` |
| Monthly billing: unused credits do not roll over | Correct. The balance is reset to the allowance when the monthly reset is due. | `reset_monthly_credits_if_due` (`supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql`), `allocateSubscriptionCredits` |
| Annual billing: unused credits carry over, up to 2x | Correct, and more precisely: when a monthly credit cycle is processed (paid renewal, or the first use after the reset date) one allowance is added to what is left, and the balance is capped at 2x the allowance (`LEAST(remaining + limit, limit * 2)`). The reset date then moves one month ahead from that moment, so months in which no cycle was processed are not added up. Revision 3 wording; revision 2 said "each month's allowance is added", which suggested automatic build-up. | same function |
| Credits run out | AI generation pauses until the next allocation, an upgrade or a Single Pass | Terms section 5 |
| "Unlimited" optimizations / letters | **Wrong.** Limited by credits (20 each). | Terms section 5; the gate text itself says "limited only by your monthly credits" |
| "Pause your subscription anytime" | **Wrong / misleading.** The in-app pause does not change Paddle billing and keeps credits. It blocks only operations that spend credits (the pause check runs only when the policy credit cost is above 0); job match, proposal refinement and follow-up text still run. For Enterprise it also blocks document analysis (`isB2BEntitled` is false for a paused account). Revision 3 wording: "stops generation that uses credits"; revision 2 said "stops AI use", which was too broad. | `supabase/functions/manage-subscription/index.ts`, `server/_lib/aiGate.ts` (`account_paused`) |
| Cancel at any time; access until the end of the paid period | Correct | Terms section 5 (Cancellation); `server/_lib/subscriptionPolicy.ts` |
| Lapsed subscription (canceled, unpaid, expired, past due beyond 7 days) gets no monthly credits | Correct in the code; the SQL half of this rule is in `supabase/migration-drafts/20261220080000_lapsed_subscription_policy.sql`, which is a draft and is **not applied to Production**. It is therefore not stated in any description. | `server/_lib/subscriptionPolicy.ts` |

## 3. Per product

### Sovereign Standard (Live name: "Sovereign Standart Plan ")

Live text, statement by statement:

| Statement | Verdict | Evidence |
|---|---|---|
| "Specific number of smart resume optimizations per month" | Misleading: there is a credit allowance (500, i.e. 25 generations of 20), not a number of optimizations. The in-app gate text "Up to 5 optimizations / 3 cover letters" is not enforced anywhere. | `src/lib/entitlements.ts` (`MONTHLY_CV_OPTIMIZE`, no enforcement found) |
| "Automated cover letter generation support" | Correct (20 credits per generation) | `server/_lib/aiPolicy.ts`, `/api/proposal` |
| "Access to standard resume templates" | **Unverified.** No resume template picker exists and the `STANDARD_TEMPLATES` gate is not used by any screen. | search of `src/` |
| "Basic system compatibility matching analysis" | Correct, with a limit the text does not say: job match is free of credits and limited to 3 per day for accounts without Pro+ (Standard, Single Pass, Free). The counter is an in-memory sliding window per server instance (`server/_lib/rateLimit.ts`), so it is a fair-use limit, not an exact global cap and not a per-account guarantee; revision 4 says only "daily job-analysis access subject to service fair-use controls; availability may vary" (no number, no "per account"). | `server/_lib/aiPolicy.ts` `smart_match.nonProPlusDaily` |
| "Unused credits rollover to the next month" | **Wrong** for monthly billing (resets); annual only, capped at 2x | section 2 |
| "Pause subscription guarantee" | **Wrong** | section 2 |

First proposal (revision 1) errors: "standard resume templates" (unverified), "each AI action uses 20 credits" (misleading).
Revision 2 keeps: 500 credits, CV optimization and cover letter / proposal generation at 20 credits, job match analysis with the
3-per-day limit, the exact credit and rollover rules, cancel and pause rules.

### Sovereign Pro Plan

| Statement | Verdict | Evidence |
|---|---|---|
| "Includes all features from the Standard plan" | Correct | tier gates |
| "Basic system compatibility matching analysis" | Correct (and without the 3-per-day limit on Pro+) | `aiPolicy.ts`, `isProPlusEntitled` |
| "Unlimited smart resume optimizations / automated cover letters" | **Wrong** (credits, 20 each) | section 2 |
| "Full access to premium resume templates" | **Unverified** (no template picker; `PREMIUM_TEMPLATES` gate unused) | search of `src/` |
| "Multi language support (English, German, Turkish, Spanish, French)" | Misleading as a Pro feature: the CV builder offers more output languages to every account and nothing plan-gates it | `src/pages/CVBuilder.tsx` `OUTPUT_LANGUAGES` |
| "Unused credits rollover" / "Pause subscription guarantee" | **Wrong** / **Wrong** | section 2 |

First proposal errors: "premium resume templates", "multi language support", "each AI action uses 20 credits".
Revision 2 keeps: includes Standard, 2,500 credits, job match without the daily limit, credit rules, cancel and pause rules.

### Sovereign Elite Plan

| Statement | Verdict | Evidence |
|---|---|---|
| "Includes everything in Pro" | Correct | tier gates |
| "Most comprehensive AI-powered job application experience ... analyze job compatibility" | Vague; job match analysis exists | |
| "Optimize your resume, tailored cover letters, premium templates" | Credits-based generation exists; "premium templates" **unverified** | |
| "Unlimited usage" | **Wrong** | section 2 |
| "Multi job proposal and cover letter engine" | Correct for the **Multi-Job Proposal Engine** (ranks job postings from one file, then one paid `/api/proposal` call per chosen job; Elite-gated through `freelance_pitch`). The separate **B2B Batch Generator** is switched off (`BATCH_PROPOSALS_ENABLED = false`) and must not be claimed. | `src/pages/ProposalEngineModule.tsx`, `src/lib/actions/ghostActions.ts`, `src/services/batchProposalService.ts` |
| "Interactive interview simulator" | Misleading: text and browser voice practice, but the questions are built-in templates and the feedback is a local keyword / structure check. No AI, no credits. The app itself says "AI-generated interview questions are temporarily unavailable". | `src/services/interviewSim.ts`, `src/lib/paidOperations.ts` `INTERVIEW_AI_UNAVAILABLE_NOTICE` |
| "Unused credit rollover" / "Pause your subscription anytime" | **Wrong** | section 2 |
| (site) "Priority high speed execution queue" (removed from the pricing list; the gate text now says no separate queue exists) | **Wrong** if it were claimed | `src/lib/entitlements.ts` `PRIORITY_LLM_SPEED` |

Revision 2: 5,000 credits; the multi-job proposal workspace described as it works (20 credits per generated proposal); the interview
simulator described as built-in templates with local feedback, no credits; credit rules; cancel and pause rules.

### Sovereign B2B Plan (Enterprise / Agency)

| Statement | Verdict | Evidence |
|---|---|---|
| "AI powered recruitment and candidate evaluation platform" | **Wrong**: the product produces document evidence reports. It does not evaluate, score or rank people, and is not a recruitment service. | `b2b-evaluate-cv` header, Terms section 7, `AGENTS.md` |
| "bulk resume evaluation", "intelligent resume-to-job matching" | **Wrong** wording: one evidence report per document (what it states, where it mentions each requirement, source excerpt). No match score. | `server/_lib/evidenceReport.ts` |
| "Process and rank up to 3,000 resumes per month" | **Wrong**: no monthly cap and no ranking. Limits: 2,000 CV files per upload, 50 documents per multi-CV file, 30 bulk analyses per minute per user, 6 multi-CV requests per 10 minutes per user. | `src/config/b2bLimits.ts` |
| "priority high speed processing" | **Wrong**: no priority queue | `src/lib/entitlements.ts` |
| "centralized corporate command center with persistent memory" | Correct (Command Center, memory bank of notes the user writes, activity history) | `src/config/pricing.ts` |
| "collaborative HR workspaces" | Correct as a team workspace. A fixed seat count is not claimed: the stored `organizations.max_seats` is the limit, the schema default is 10, and a local unapplied draft uses 6. | `src/pages/Organization.tsx`, schema default |
| "live client sharing" | Correct as read-only report links that can be closed | `src/lib/sharing/shareLinks.ts` |
| "instant approval portals" | **Wrong**: removed | |
| "Detect fraudulent claims, exaggerated qualifications, inconsistencies" | **Wrong**: no fraud or authenticity assessment | Terms section 7 |
| "unlimited resume optimizations, unlimited cover letters" | **Wrong** | section 2 |
| "unused credits rollover ... pause your subscription" | **Wrong / misleading** | section 2 |
| First proposal: "10,000 credits per month (each AI action uses 20 credits)" next to document analysis | **Misleading**: document analysis is not metered (section 1) | |

Revision 2 keeps the evidence-report wording and the "does not score, rank, categorize, shortlist or recommend" statement, the real
limits, and says in one line that document analysis does not use credits.

### Sovereign Single Pass

| Statement | Verdict | Evidence |
|---|---|---|
| "Try once, get hired" | **Wrong**: promises an outcome | Terms section 7 ("does not guarantee interviews, job offers, placements") |
| "one complete, job-specific application without committing to a subscription" | Misleading: the pass covers **one** generation, not a complete application | Terms section 5: the pass "grants one pass credit for a single AI generation" |
| "personalized job match and compatibility report" | Misleading as a pass benefit: job match is not metered and every verified account has a daily allowance | `aiPolicy.ts` |
| "instantly export your optimized resume as a PDF" | Correct (PDF export gate starts at Single Pass) | `src/lib/entitlements.ts` `BASIC_PDF_EXPORT` |
| "one simple payment, no subscription" | Correct | `server/billing/checkout.ts` |

Revision 2 adds: one Single Pass credit on the account (same email), one generation, PDF export, no renewal, unused pass refundable
within 14 days, no outcome promised.

## 4. Site copy that disagreed with the code (FIXED locally on 2026-12-22, uncommitted)

These are not Paddle fields. They were listed so the Live text and the website do not contradict each other. All rows below were
corrected in the repository (not deployed, nothing written to Paddle). Guarded by `tests/website-claim-consistency.test.mjs`.

| Where | Old text | Status and new text |
|---|---|---|
| `src/config/pricing.ts` Standard | "Access to standard resume templates", "Basic compatibility matching analysis" | **Fixed.** Replaced (revision 4) by "Job match analysis of your CV against a job description: no credits. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary" and "CV builder with PDF and DOCX export" |
| `src/config/pricing.ts` Pro | "Full access to premium resume templates", "Multi language support (English, German, Turkish, Spanish, French)", description "Full application toolkit with premium templates." | **Fixed.** Both lines removed; new line "Job match analysis without the daily restriction of the Standard plan (no credits)"; description "More credits and no plan-based daily restriction on job match analysis." |
| `src/config/pricing.ts`, `CREDIT_RULES_NOTE`, Terms section 5, FAQ, `index.html` | "Each AI action uses 20 credits" | **Fixed.** Names the charged generations (proposal / cover letter, CV, CV optimization), the free first proposal and first CV, no charge for a failed generation, and lists what uses no credits (job match, proposal refinement, follow-up drafts, interview practice, Enterprise / Agency document analysis). Card lines read "20 credits per generation" |
| `src/lib/entitlements.ts` | `MONTHLY_CV_OPTIMIZE` "Up to 5 ... per month", `MONTHLY_COVER_LETTER` "Up to 3 ... per month", template and multi-language gate texts | **Fixed (wording only).** The gate texts now say there is no separate monthly cap and the template / language gates are reserved and unlock nothing. Gate keys and tiers are unchanged |
| `src/config/pricing.ts` | Public names Starter / Professional / Advanced vs Paddle Standard / Pro / Elite | **Fixed.** The site uses Standard / Pro / Elite (cards, "Includes all features from…" lines, "Subscribe Pro" / "Subscribe Elite", prerendered pricing meta description) |
| `server/_lib/aiPolicy.ts` header comment | "batch document analysis is billed to an organisation's B2B credit ledger" | **Fixed.** Now says Agency document analysis is not metered (`credits: 0`), nothing deducts from the organisation ledger, and it is bounded by `src/config/b2bLimits.ts` |
| `src/config/tierNav.ts` | B2B Batch Generator (`/batch-proposal`) listed in the Pro navigation although it is switched off | **Fixed.** Removed from the navigation (and from `AppShell`); the working "Multi-Job Proposals" entry stays; the CRM "generate" button opens `/dashboard/proposals`. Route and page are still in the code |
| `src/prerender/StaticPages.tsx`, `src/App.tsx` (SEO text) | "CV builder with templates and PDF / DOCX export" | **Fixed.** "CV builder with PDF / DOCX export" |
| Elite card | "Multi job proposal and cover letter engine", "Interactive interview simulator" | **Fixed.** "Multi-job proposal workspace: compare job postings from one file with your profile and generate a proposal for the ones you choose (20 credits per proposal)"; "Interview practice simulator (built-in question templates and local feedback, no credits)" | |
