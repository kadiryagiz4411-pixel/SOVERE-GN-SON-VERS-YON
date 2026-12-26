# Paddle Live catalog: proposed description updates (NOT APPLIED)

> **Status: PREPARED FOR OWNER APPROVAL. Nothing in this file has been written to Paddle Live or Sandbox.**
> Live catalog, seller display name and statement descriptor were re-read on 2026-12-26 through a read-only Live session
> (environment `production`, account `slr_01m9vdpg0gtry0fnp5xxnpa6t1`). The five Live descriptions are unchanged since
> 2026-12-18. A Live write needs the owner's explicit approval of the exact text below, **and** a credential that has the
> `product.write` permission. The Live session used for this work has read permissions only (no `product.write`).
> `sovereignapp.pro` was `pending_review` at that read. This proposal does not submit, resubmit or change a domain review.

Scope: only the **description** field of five existing products. No price, price id, amount, tax category, product name,
status, customer, subscription or account setting changes. No product or price is created, archived or deleted.

**Revision 10 (2026-12-26, local proposal only).** Live-ready catalog texts. All five descriptions use the same section layout. Enterprise / Agency is 1,949 characters and still says 2,000 is an upload and queue limit. Elite states that the advisory fit estimate orders job postings for the applicant and does not rank people. Whether document filters or that job-posting order fall under Paddle’s acceptable-use wording is not decided here; the questions are in `docs/compliance/PADDLE_COMPLIANCE_CLARIFICATION.md`. Nothing here has been written to Paddle Live or Sandbox.

**Revision 9 (2026-12-26, local proposal only).** Final accuracy review. Single Pass now says the free first proposal or first CV, and then any monthly balance of at least 20 credits, are used before the pass credit. Enterprise / Agency now says 2,000 is an upload and queue limit. Nothing here has been written to Paddle Live or Sandbox.

**Revision 8 (2026-12-26, local proposal only).** Accuracy review against the code. Standard and Pro no longer say "CV analysis", because the CV Document Analyzer is Elite and above. Elite now says job postings are listed by an advisory fit estimate and names the CV Document Analyzer. Enterprise / Agency now says the document list can be filtered by processing state and by whether a requirement is mentioned. Nothing here has been written to Paddle Live or Sandbox.

**Revision 7 (2026-12-26, local proposal only).** The five proposed descriptions now name the real product: CV analysis, CV improvement and job-application optimization on the individual plans, and Enterprise / Agency document-evidence analysis with bulk document processing. Hiring guarantees, candidate ranking and unlimited usage stay out of the text. Nothing here has been written to Paddle Live or Sandbox.

**Revision 6 (2026-12-25, local proposal only).** The Single Pass text no longer promises a 14-day refund for an unused pass. Refunds follow the current Refund Policy. Nothing here has been written to Paddle Live or Sandbox.

**Revision 5 (2026-12-23, local proposal only).** The Elite line now says the multi-job workspace compares job postings with the applicant's own profile. It does not say the postings are ranked. The Enterprise line no longer states a fixed seat count: invitations stop at the organization's stored `max_seats`. The schema default is 10, and a local unapplied draft uses 6, so a fixed public seat count would not be reliable. Bulk upload remains "up to 2,000 CV files per upload". Nothing here has been written to Paddle Live or Sandbox. The domain approval status remains **Failed**.

**Revision 4 (2026-12-22, after the owner's product decisions).** (1) The Standard job match line no longer states a number or
"per account". The counter that enforces the 3-per-day rule lives in each server instance's memory (`server/_lib/rateLimit.ts`), so it is
neither exact nor global; the text now says "This plan includes daily job-analysis access subject to service fair-use controls;
availability may vary". The Pro line says "daily restriction" instead of "daily limit". (2) Sovereign has **no subscription pause**. The
only pause is the in-app account pause, which stops credit-using generation (and Enterprise / Agency document analysis), keeps the credits and
never changes billing; the descriptions say exactly that and nothing implies that billing can be paused. Only the Standard and Pro hashes
change; Elite, Enterprise and Single Pass are identical to revision 3. Nothing here has been written to Paddle, and none of this means the
domain approval (still **Failed**) has been granted.

**Revision 3 (pre-Live findings B1, B2, B3).** Three sentences of revision 2 were more absolute than the code: (B1) "Pausing the
account in the app stops AI use" is wrong, because the pause is checked only for operations that spend credits
(`server/_lib/aiGate.ts`, `account_paused`); job match, proposal refinement and follow-up text keep working, so the text now says
that generation that uses credits stops (Enterprise: and document analysis), credits are kept and billing continues; (B2) "each
month's allowance is added to unused credits" suggested that credits build up on their own each month, whereas
`reset_monthly_credits_if_due` applies one allowance when the monthly cycle is processed and does not add up months in which no
cycle was processed, so the text now says that, with the 2x cap; (B3) "up to 3 per day on this plan" read as an exact, guaranteed
cap, but the counter is an in-memory limiter per server instance (`server/_lib/rateLimit.ts`), so the text now calls it a daily
fair-use limit of about 3 analyses per account whose exact number can vary. The hashes of the Standard, Pro, Elite and
Enterprise texts changed; the Single Pass text and hash did not. No price, credit amount, entitlement or price id changed.

**Revision 2 (re-audit before any Live write).** The first proposal was re-checked claim by claim against the code. Four
statements in it were still wrong and are corrected below: (1) "each AI action uses 20 credits" is only true for a proposal /
cover letter, a CV and a CV optimization (job match analysis, interview practice and Agency document analysis use no credits);
(2) the B2B text promised credits next to document analysis, which is not metered at all; (3) the Standard / Pro texts named
"standard" and "premium" resume templates and the Pro text a language list, but the app has no plan-gated template picker and
output languages are not plan-gated; (4) the Elite text listed an "interactive interview simulator" without saying that its questions
are built-in templates and its feedback a local check (no AI, no credits), and it advertised the "multi job proposal and cover
letter engine" without saying what it does (rank job postings, then one paid proposal per chosen job). The full per-product list of correct and incorrect
statements, with the file that proves each one, is in `docs/compliance/PADDLE_DESCRIPTION_CLAIM_AUDIT.md`.

How the text was decided: every sentence is taken from what the code enforces (`server/_lib/aiPolicy.ts`,
`server/_lib/aiGate.ts`, `supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql`,
`supabase/functions/manage-subscription`, `src/config/b2bLimits.ts`, Terms of Service section 5). The same text lives in
`scripts/paddle/proposedDescriptions.mjs`, and `tests/paddle-cli-compliance.test.mjs` fails if this file, that module or the
code drift apart. The maximum length Paddle accepts for a description is 2,048 characters.

Why the old (Live) wording is wrong (all verified in the repository): there is no 3,000-per-month document cap and nothing ranks
documents; "unlimited" optimizations and letters contradict the credit rules (20 credits per generation, plan allowances of
500 / 2,500 / 5,000 / 10,000 per month); credits roll over only on annual billing, up to a balance of 2x the allowance; "pause
subscription guarantee" is wrong because an in-app pause does not stop Paddle billing; the client approval portal and fraud /
exaggeration detection no longer exist; "Try once, get hired" promises an outcome.

## Exact operation for each product (when, and only when, the owner approves)

Official reference: https://developer.paddle.com/api-reference/products/update-product/ (PATCH `/products/{product_id}`, body
field `description`, max 2,048 characters, requires `product.write`). With the official CLI the same request is
`paddle products update <product id> --json '{"description": "<text>"}'` (the form follows the documented
`paddle products create --json` pattern; confirm with `paddle products update --help` first). With the repository script
(dry run by default):

```
node scripts/paddleCatalog.mjs apply-description --environment production --plan <plan> --product <id> --confirm <id> \
  --expect-current-sha256 <current hash below> --approved-text-sha256 <proposed hash below>        # dry run
# real write additionally needs: --apply and PADDLE_ALLOW_LIVE_WRITE=OWNER_APPROVED_EXACT_TEXT in the shell
```

Sandbox is the place to test first (same commands with `--environment sandbox` and the Sandbox product id).

## Sovereign B2B Plan (Agency / Enterprise)

* Live product id: `pro_01ma3efjf6yk81r16bjkejpn0q` (status active, tax category saas); Sandbox product id: `pro_01ma0y1bvg0zp1vg6a6m5bhjy1`
* Live description last updated: 2026-12-18T02:07:47.174Z
* Operation: **mutating** (PATCH, `description` only). Reading it was GET only.
* Before, sha256 `4faa189a67241a9f048f7ab5453d927e98c920df182c47d645df0f0be29d86e1` (909 characters):

```text
Transform your recruitment process with Sovereign B2B, an all in one AI powered recruitment and candidate evaluation platform. Get everything included in Elite, plus advanced multi-job proposal and cover letter generation, interactive interview simulations, bulk resume evaluation, and intelligent resume-to-job matching. Process and rank up to 3,000 resumes per month with priority high speed processing. Manage recruitment through a centralized corporate command center with persistent memory, collaborative HR workspaces, live client sharing, and instant approval portals. Detect fraudulent claims, exaggerated qualifications, and inconsistencies with advanced candidate analysis. Enjoy unlimited resume optimizations, unlimited cover letters, multilingual support, premium templates, and flexible subscription management with unused credits rollover and the ability to pause your subscription when needed.
```

* After (proposed, revision 10), sha256 `38f6f3be292596385686b4ddf5dda3f1148caebe1981a6794fd076fd03ccd809` (1949 characters):

```text
Enterprise / Agency plan. Agency bulk document processing of CV documents you are authorized to process.
Includes everything in the Elite plan, plus
- One evidence report per document: what it states and where it mentions each requirement, with a source excerpt. "No mention found" is not a finding about the person.
- Sovereign does not score, rank, shortlist or recommend people and does not make hiring decisions. It is not a recruitment, staffing or placement service.
- The document list can be filtered by processing state and by whether a requirement is mentioned. Filters do not score or rank people.
- Your organization decides and needs a lawful basis.
- Bulk upload of up to 2,000 CV files per upload. This is an upload and queue limit.
- One file with several CVs, up to 50 documents per file.
- Document analysis uses no credits; technical limits are 30 bulk analyses per minute and 6 multi-CV file requests per 10 minutes per user.
- Memory bank of notes you write, activity history, read-only report links you can share and close.
- Team workspace. Seat limit is the organization limit.
- 10,000 credits per month for the Elite generation tools.
Credits
Proposal, cover letter, CV or optimized CV: 20 credits. First proposal and first CV are free. A failed generation is not charged.
Credits are allocated when the monthly credit cycle is processed. Monthly billing: unused credits do not roll over; the balance resets to the monthly allowance at renewal. Annual billing: one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up.
Account
Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops credit-using generation and document analysis but keeps your credits; billing continues.
Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.
```

* Sandbox currently holds a different text with sha256 `af4ea87d8a85d46aa83c636316b1d14209cf79ab9930f13d3cf3a93322741128` (1782 characters); the same correction applies there.

## Sovereign Elite Plan

* Live product id: `pro_01ma3dzbpzakbp12684rqpv45p` (status active, tax category saas); Sandbox product id: `pro_01ma0xmkwaywk69nj0vrre4kex`
* Live description last updated: 2026-12-18T01:58:55.967Z
* Operation: **mutating** (PATCH, `description` only). Reading it was GET only.
* Before, sha256 `1a5131f7b43fc69bce3c173c38d83cd37b3a3fc5f8613fb1ff073adcc4eeb539` (525 characters):

```text
Experience the ultimate Sovereign advantage with Elite. Get everything included in Pro, with the most comprehensive AI-powered job application experience. Optimize your resume, generate tailored cover letters, access premium templates, and analyze job compatibility to build stronger applications across international markets. Enjoy unlimited usage, multilingual support, flexible subscription management, and unused credit rollover. Pause your subscription anytime when you land a job or experience a period of low workload.
```

* After (proposed, revision 10), sha256 `e7574a793a135c6e3a089ee3fe5a2ef2136a5fd0f12b7a7141bd7bb6b504822e` (1886 characters):

```text
Elite plan for job seekers applying to several roles. Includes everything in the Pro plan, including CV improvement and job-application optimization.
Includes
- 5,000 credits per month
- Multi-job proposal workspace: add a file with several job postings, compare the postings with your profile, list them by an advisory fit estimate, and generate a proposal for the postings you choose (20 credits per generated proposal). The advisory fit estimate orders job postings for the applicant. It does not rank people.
- CV Document Analyzer: paste one CV and optional job requirements. The report lists what the text states and where it mentions each requirement. It runs in the browser, uses no credits, and does not score the document.
- Interview practice simulator, text and, where your browser supports it, voice. The questions are built-in templates based on your CV and the job description and the feedback is a simple local check. It is not AI-generated and uses no credits.
Credits
Each generation of a proposal, cover letter, CV or optimized CV uses 20 credits, after the free first proposal and first CV that every account gets. A generation that fails is not charged. When credits run out, generation pauses until the next allocation.
Credits are allocated when the monthly credit cycle is processed. Monthly billing: unused credits do not roll over; the balance resets to the monthly allowance at renewal. Annual billing: one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up.
Account
Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops generation that uses credits and keeps your credits, but it does not stop billing.
Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.
```

* Sandbox currently holds a different text with sha256 `0d64f60798f5e4a46cde4ed2f1966a258546f2466ed3e7bec17be1bdb46e7f12` (1117 characters); the same correction applies there.

## Sovereign Pro Plan

* Live product id: `pro_01ma3dtehwpn819cvkr2s6mc4y` (status active, tax category saas); Sandbox product id: `pro_01ma0x9kdn9k09kv12pzgrvgqz`
* Live description last updated: 2026-12-18T01:56:15.036Z
* Operation: **mutating** (PATCH, `description` only). Reading it was GET only.
* Before, sha256 `b4336e524a67a0902d7a7ad8989e88ebbdb6bfcbe183792a6f0d4c6e712e5d5c` (404 characters):

```text
- Includes all features from the Standard plan
- Basic system compatibility matching analysis
- Unlimited smart resume optimizations
- Unlimited automated cover letters
- Full access to premium resume templates
- Multi language support (English, German, Turkish, Spanish, French)
- Unused credits rollover to the next month
- Pause subscription guarantee anytime upon finding a job or facing low workload
```

* After (proposed, revision 10), sha256 `8c57ab9c1be3125346b08fff9d3a2dfbf0f23f2098e8d90f0c13ca95937609cf` (1160 characters):

```text
Pro plan for job seekers. Includes everything in the Standard plan, including CV improvement and job-application optimization.
Includes
- 2,500 credits per month
- Job match analysis without the daily restriction of the Standard plan (uses no credits)
Credits
Each generation of a proposal, cover letter, CV or optimized CV uses 20 credits, after the free first proposal and first CV that every account gets. A generation that fails is not charged. When credits run out, generation pauses until the next allocation.
Credits are allocated when the monthly credit cycle is processed. Monthly billing: unused credits do not roll over; the balance resets to the monthly allowance at renewal. Annual billing: one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up.
Account
Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops generation that uses credits and keeps your credits, but it does not stop billing.
Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.
```

* Sandbox currently holds a different text with sha256 `09d2dbc9cff6a51310b5f34484e87ca2bce596e4a3ab883216d8613a7592dbc4` (935 characters); the same correction applies there.

## Sovereign Standard plan (named "Sovereign Standart Plan " in Paddle)

* Live product id: `pro_01ma3dhk9dm6xxjd8f2gnjjhjv` (status active, tax category saas); Sandbox product id: `pro_01ma0wyd86577htxrg85eze7v7`
* Live description last updated: 2026-12-18T01:51:24.973Z
* Operation: **mutating** (PATCH, `description` only). Reading it was GET only.
* Before, sha256 `19d8fd590a10d25a9cc75e81b111b276e0ac170205358210a671e6c2d9f8ae31` (311 characters):

```text
- Specific number of smart resume optimizations per month
- Automated cover letter generation support
- Access to standard resume templates
- Basic system compatibility matching analysis
- Unused credits rollover to the next month
- Pause subscription guarantee anytime upon finding a job or facing low workload
```

* After (proposed, revision 10), sha256 `4305d3796d3011eb30a4788d0435d79b0fdd40cc268072ce8d70e3ef491e3aee` (1370 characters):

```text
Standard plan for job seekers. CV improvement and job-application optimization, with job match analysis of your own CV.
Includes
- 500 credits per month
- AI CV optimization and cover letter or proposal generation (20 credits per generation)
- CV builder with PDF and DOCX export
- Job match analysis of your CV against a job description: uses no credits. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary.
Credits
Each generation of a proposal, cover letter, CV or optimized CV uses 20 credits, after the free first proposal and first CV that every account gets. A generation that fails is not charged. When credits run out, generation pauses until the next allocation.
Credits are allocated when the monthly credit cycle is processed. Monthly billing: unused credits do not roll over; the balance resets to the monthly allowance at renewal. Annual billing: one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up.
Account
Cancel at any time to stop future renewals; access continues until the end of the paid period. Pausing the account in the app stops generation that uses credits and keeps your credits, but it does not stop billing.
Terms: https://sovereignapp.pro/terms. Refunds: https://sovereignapp.pro/refund.
```

* Sandbox currently holds a different text with sha256 `760452dddf3c3615dfb2c67c6cc830ac53c0beb8e6141a9a1a517398a542df2d` (727 characters); the same correction applies there.

## Sovereign Single Pass

* Live product id: `pro_01ma3erdbshwj78tkpd3xtey02` (status active, tax category saas); Sandbox product id: `pro_01ma0y6pgw4rtr8r5fng0pvx59`
* Live description last updated: 2026-12-18T02:12:36.857Z
* Operation: **mutating** (PATCH, `description` only). Reading it was GET only.
* Before, sha256 `7c932b5f1952022b3d4496240a6579cf5a8923e7cd49d50f385d919961318506` (317 characters):

```text
Try once, get hired. Get one complete, job-specific application without committing to a subscription. Optimize your resume for a specific job, receive a personalized job match and compatibility report, and instantly export your optimized resume as a PDF. One tailored application, one simple payment, no subscription.
```

* After (proposed, revision 10), sha256 `3ef0247a307b5fd633c1dd0715b921cabaed3ca7fea583b0adee7156db7d8fac` (768 characters):

```text
Single Pass. One-time purchase for CV and job-application work.
Includes
- One Single Pass credit added to your Sovereign account. Sign in with the email you paid with.
- One AI generation, for example one tailored CV optimization or one cover letter or proposal.
- PDF export of the result.
Spend order
- If the account still has its free first proposal or first CV, or at least 20 monthly credits, that balance is used before the Single Pass credit.
Account
- No subscription and no automatic renewal.
- Refunds follow https://sovereignapp.pro/refund. Sovereign does not offer a voluntary worldwide money-back promise. Mandatory consumer rights are not excluded.
- AI output can contain errors, results vary, and no interview, job offer or other outcome is promised.
```

* Sandbox currently holds a different text with sha256 `7c932b5f1952022b3d4496240a6579cf5a8923e7cd49d50f385d919961318506` (317 characters); the same correction applies there.

## Seller display name and statement descriptor (proposal only, NOT APPLIED)

Read on 2026-12-26 from Live account `slr_01m9vdpg0gtry0fnp5xxnpa6t1`. Nothing below was changed.

| Field | Live Paddle now | Site and Terms now | Proposed value, owner approval required |
|---|---|---|---|
| Legal name | `KADİR YAĞIZ` | `Kadir Yağız`, individual seller, trading as Sovereign | Leave the verified legal name as Paddle holds it. Do not replace the site legal name with the display name. |
| Display name | `Comstar Digital LABS.` | Trading name `Sovereign`; legal pages name `Kadir Yağız` | `Sovereign`, so the buyer-facing name matches the trading name on the site. |
| Statement descriptor | `COMSTARDIQ`, shown as `PADDLE.NET* COMSTARDIQ` | Customers buy Sovereign | `SOVEREIGN`. Paddle allows 2–10 characters: uppercase letters, digits, spaces and dots. The card statement would then read `PADDLE.NET* SOVEREIGN`. PayPal stays `PAYPAL *PADDLE.NET`. |
| Website | `https://sovereignapp.pro` | `https://sovereignapp.pro` | No change. |

These are account settings. They are not part of the product-description write, and they were not sent to Paddle.

## Optional, separate approval: typos in names (not part of the description change)

* Live product `pro_01ma3dhk9dm6xxjd8f2gnjjhjv` is named "Sovereign Standart Plan " (typo and trailing space). Proposed name: "Sovereign Standard Plan". Names appear in checkout and invoices, so this needs its own approval.
* Live price names / descriptions contain "Annualy" and "Standart". Prices themselves (amounts, intervals, ids) must not change; renaming a price is also a separate, optional approval.

## Approval record

Owner approval of the exact text above: **not given**. When given, record here: date, which products, the hashes approved.
