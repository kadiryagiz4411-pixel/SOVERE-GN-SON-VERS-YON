# Paddle review package (Live account verification and domain approval)

Prepared 2026-12-21 for https://sovereignapp.pro. Nothing here claims that Paddle has approved anything. At the time of writing the Paddle Live checkout domain `sovereignapp.pro` has the dashboard status `action_required` (Apple Pay: `unverified`).

## 1. Official sources used

| Topic | Source |
|---|---|
| Domain review requirements | https://www.paddle.com/help/start/account-verification/what-is-domain-verification |
| Account verification phases | https://www.paddle.com/help/start/account-verification/what-is-account-verification |
| Business identification (not required for individuals) | https://www.paddle.com/help/start/account-verification/what-is-business-verification |
| Identity verification (Sumsub: government ID, proof of address, possible liveness check) | https://www.paddle.com/help/start/account-verification/what-is-identity-verification |
| Acceptable Use Policy (last updated 13 April 2026) | https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle/ |
| Master Services Agreement (clauses 9.2, 9.3, 9.6, 11.1(iii), (xii), (xiv), (xviii), (xix)) | https://www.paddle.com/legal/terms |
| Seller handbook (Merchant of Record wording, T&C, refund policy, support details) | https://www.paddle.com/seller-guides/seller-handbook |
| Go-live checklist and seller-policy minimums | https://developer.paddle.com/build/go-live-checklist/ |
| Turkish distance-contract rules (Regulation art. 15 (ğ) and (h)), e-commerce law 6563 art. 3, KVKK art. 10, KVKK cookie guide | https://www.mevzuat.gov.tr/MevzuatMetin/1.5.6563.htm ; https://www.kvkk.gov.tr/SharedFolderServer/CMSFiles/fb193dbb-b159-4221-8a7b-3addc083d33f.pdf |

## 2. Requirement matrix (Paddle)

Status: OK = implemented and verified in this repo or on the live site; FIXED = corrected in this change set; OWNER = needs the owner; LAWYER = needs a qualified lawyer.

| # | Requirement (source) | Type | Evidence / gap | Status |
|---|---|---|---|---|
| 1 | Clear description of product (Domain Review) | Mandatory | Home, Features, meta description; JS-rendered SPA had no crawler-visible text | FIXED: `<noscript>` product, plan and legal summary in `index.html` |
| 2 | Pricing page or details (Domain Review) | Mandatory | `/pricing` shows all plans, USD, intervals; matches the nine Live prices (verified against the Live catalog) | OK |
| 3 | Key features / deliverables per plan (Domain Review) | Mandatory | Plan cards list features and credits | OK |
| 4 | T&C, Refund, Privacy reachable from navigation (Domain Review) | Mandatory | Footer + legal-page nav + pricing footer; public, HTTP 200 | OK |
| 5 | Sole proprietor name (legal name preferred) in the Terms (Domain Review, handbook) | Mandatory | `Kadir Yağız` in Terms section 2, Privacy, Contact, now also in the footer | OK |
| 6 | HTTPS / SSL (Domain Review) | Mandatory | apex 200 over TLS, www and http redirect 308 to apex | OK |
| 7 | Enterprise / custom pricing sheet if applicable (Domain Review) | Conditional | Plans are fixed-price, no custom pricing | OK |
| 8 | Merchant of Record statement in the Terms (handbook, seller policies) | Mandatory | Exact Paddle sentence in Terms 3, Refund 1 | OK; FIXED: added that Paddle does not take over the seller's own obligations |
| 9 | Refund policy 14 to 90 days, no "all sales final" (seller policies) | Mandatory | 14-day money-back for subscriptions, Single Pass unused 14 days | OK |
| 10 | Buyer accepts T&C and refund policy before purchase (handbook) | Mandatory | Consent dialog, both boxes unchecked, enforced by the server | OK |
| 11 | Clear subscription commitment before purchase (handbook) | Mandatory | "renews automatically until cancelled" on pricing and Terms; the pre-checkout consent dialog did not say it | FIXED: dialog now states renewal, the one-time Single Pass, and that the next (Paddle) step shows plan, price, currency and period |
| 12 | Usage allowance details: units, price, expiry, rollover, depletion, cancellation, refund, upgrade route (MSA 9.2) | Mandatory for credit-based products | Expiry and rollover were shown; depletion consequence, upgrade route and "no cash value" were missing | FIXED (pricing footer and Terms 5) |
| 13 | Credits not denominated in currency, no cash redemption, not transferable (MSA 11.1(xix)) | Mandatory | No public money value found; statement was missing | FIXED (explicit statement) and tested |
| 14 | No usage charges beyond the purchased allowance (MSA 11.1(xviii)) | Mandatory | No overage billing exists in the code | OK (now stated) |
| 15 | Paddle checkout shown fully, not obscured (MSA 11.1(xiv)) | Mandatory | Overlay opened by Paddle.js from a backend-created transaction | OK (not changed). The new cookie notice is dismissible and sits below the checkout overlay |
| 16 | Support contact (email and phone) clearly listed (handbook) | Mandatory | Email and phone in Contact, Terms, Privacy | OK |
| 17 | Seller postal address in Privacy (seller policies) | Mandatory | Empty | OWNER |
| 18 | Statement descriptor recognisable (handbook) | Recommended | Not verifiable from code (Paddle dashboard: Checkout settings, Transactions) | OWNER |
| 19 | Test account for login-protected app (Domain Review, if requested) | Conditional | `/demo`, `/pricing`, `/fit-score` and the CV Builder allow guest use; dashboard needs an account | OWNER: create a throw-away reviewer account only if Paddle asks |
| 20 | Domain / subdomain submitted must be the checkout domain (Domain Review) | Mandatory | Checkout is launched from `sovereignapp.pro`; `www` redirects to it. No other subdomain launches checkout | OK |
| 21 | Apple Pay verification | Optional | Separate from domain approval; status `unverified` | OWNER only if Apple Pay is wanted |
| 22 | Individual / sole trader: business verification not required; identity verification required (Account verification) | Mandatory | See section 7 | OWNER |

## 3. Acceptable Use Policy and product eligibility

### 3.1 Features that map to AUP wording

AUP item 16 (Content generation) lists "Automated decision-making or categorization of people". Related items: 7 (advertising services including job boards; referral marketing programs), 10 (virtual currency or stored value including store credit), 12 (essay and paper mills, ghostwriting).

| Feature | Facing | What it actually does (code) | Risk |
|---|---|---|---|
| CV analysis, ATS score, Fit Score, CV Builder, proposals, cover letters, Upwork mode | Applicant | The user assesses and improves their own application. Outputs are labelled estimates ("not a hiring decision") in `CVBuilder.tsx`, `SmartMatchPanel.tsx`, `GuaranteeBadge.tsx` | Low. Decision-making about the user's own documents, not about other people |
| (BEFORE the redesign, see 3.3) Enterprise / Agency: "upload and rank up to 3,000 resumes per month", candidate ranking and percentile | Employer / agency | Scored and ordered other people's CVs | **High: categorization of people. REMOVED in 3.3** |
| (BEFORE) `hiring_verdict` = STRONG_HIRE / HIRE / MAYBE / NO_HIRE in `b2b-evaluate-cv` | Employer | Produced a hire / no-hire label per candidate | **High. REMOVED in 3.3** |
| (BEFORE) `authenticity_verdict` = AUTHENTIC / SUSPICIOUS / HIGH_RISK, "fraud, fluff and contradiction detection" | Employer | Flagged candidates as risky | **High. REMOVED in 3.3** |
| (BEFORE) Approve / Reject buttons (`CandidateCard.tsx`), client approval portal (`SharePortal.tsx`) | Employer | Recorded a human reviewer's decision | Medium. REMOVED in 3.3 (the portal is read-only now) |
| (BEFORE) Affiliates "Earn 30% on every recurring month" (`/affiliates`) | Marketing | Recurring-commission referral programme | Medium: AUP item 7 lists "referral marketing programs". REMOVED: the program was retired (`docs/AFFILIATE_RETIREMENT.md`); `/affiliates` and `/ref` redirect to the home page |
| Credits | Billing | Usage allowance, no cash value | Low after this change (item 10 is about stored value) |
| `/get-hired-at/*`, `/resume-for/*`, `/acceptance-rate/*` pages | SEO | Templated content | Low; no invented statistics were found in the pages that were read, but `/acceptance-rate/*` should be reviewed for numeric claims before submission |

### 3.2 Assessment (not a legal conclusion and not Paddle's decision)

- A job applicant using AI on their own CV is not "automated decision-making or categorization of people". That is the main product and is acceptable on its face.
- The Enterprise / Agency tier **can reasonably be read as automated categorization of people** because it ranks candidates, assigns hire / no-hire and authenticity-risk labels, and is priced and marketed for "high volume hiring for agencies and HR teams". An advisory disclaimer alone does not change what the feature does, and a Paddle reviewer decides on the feature, not on the disclaimer. **This was a potential approval blocker.** That text describes the workflow BEFORE the redesign in 3.3; the active workflow no longer ranks or labels people.
- What was done: the Terms (section 7), Privacy (section 3) and pricing now state truthfully what these outputs are, that a human takes every approve / reject action, and that the user carries the employment-law, anti-discrimination, data-protection and automated-decision duties.
- Minimum product-scope options (owner decision, none applied):
  1. Ask Paddle in writing, before or during domain review, whether the Enterprise / Agency plan is acceptable (a draft is in section 9). Keep the plan only if Paddle confirms.
  2. If Paddle does not confirm, sell only Standard, Pro, Elite and Single Pass through Paddle and withdraw the Agency prices from the public site until Paddle agrees. This needs a separate reviewed change (hide plan, keep entitlements and data) and the Live Agency prices stay archived, not deleted.
  3. A narrower B2B scope that Paddle may accept more easily: keep CV parsing, summarisation and skills-to-job-requirement matching as an evidence view, remove `NO_HIRE` and `HIGH_RISK` style labels and numeric candidate ranking. This changes behaviour and needs its own design and tests.

### 3.3 Agency redesign: AI CV Intelligence & Job Requirements Analysis (code change, not a Paddle decision)

The owner kept Agency / Enterprise. The B2B workflow was rebuilt so that it describes documents and does not decide about people. **This is not Paddle approval. Paddle must confirm eligibility in writing.**

| Area | Before | After |
|---|---|---|
| Per-CV output | Overall suitability score, percentile, strengths / gaps, `hiring_verdict`, `risk_assessment`, `fraud_analysis`, `authenticity_verdict`, interview questions, micro-brief | Document report: skills, experience, qualifications as stated, each job requirement with verified source excerpts, requirements with no mention found (never read as absence), ambiguous or missing document information |
| Hiring labels | STRONG_HIRE / HIRE / MAYBE / NO_HIRE | None |
| Risk labels | AUTHENTIC / SUSPICIOUS / HIGH_RISK | None; no authenticity, honesty or trustworthiness inference |
| Ranking | Leaderboard, percentile, ranked batch response, bulk applicant ranker, similarity search "Talent Pool" | None. Documents keep upload order; the user can order by date or name only. "Talent Pool" is now a literal keyword search in stored reports ("Document Library") |
| Human workflow | Approve / Reject / shortlist buttons, client decision RPCs, interview invitation and rejection drafts, workflow events | None. The share link is read-only. Any decision about a person is made by the customer outside the tool |
| Model use | Free-form evaluation prompts, "hiring manager" persona | Extraction-only prompts with strict JSON schema, temperature 0, validated server-side: every excerpt must appear in the document text, judgment wording is replaced, status per requirement is decided by the server |
| Browser extension | Rankings flyout with fit score and Shortlist button; CV mode returned pros / cons / overall score | Flyout removed; CV mode returns extracted lists only |
| Marketing / legal | "rank up to 3,000 resumes", "fraud, fluff and contradiction detection", "instant approval portal" | "analyze up to 3,000 resumes per month", "per-document evidence reports", "read-only document reports"; Terms section 7 and Privacy section 3 describe the report and the no-mention caveat |

Unchanged on purpose: Agency price and plan ids, 10,000 monthly credits, the 3,000-CV monthly capacity wording, bulk PDF / DOCX upload, batch processing, exports, GDPR / KVKK export, team workspace, and all stored customer rows (legacy rows are kept and shown with a note that the earlier automated output is no longer presented as findings).

Remaining concerns for Paddle's review (not solved by code): the Paddle Live catalog still carries the product names and descriptions entered earlier (not edited, Live is read-only here); (the affiliate program, formerly a concern under AUP item 7, has been retired); legacy database columns and rows from earlier versions still contain old verdict data (preserved by design); some internal identifiers keep their old names for entitlement compatibility (for example `AI_FRAUD_DETECTOR`); unused database functions `search_talent_pool` and `get_candidates_ranked` still exist in the schema but nothing calls them.

Question to send to Paddle support: the "Employer-side use" paragraph of the draft in section 9 describes the redesigned workflow and asks for a written answer.

## 4. Website audit (live, 2026-12-21)

| Item | Result |
|---|---|
| Canonical host | `https://sovereignapp.pro`; `www` and `http` return 308 to the apex |
| HTTPS | Valid |
| Public pages (200) | `/`, `/pricing`, `/features`, `/terms`, `/privacy`, `/refund`, `/contact`, `/auth`, `/cv-builder`, `/dashboard` (shell) |
| robots.txt / sitemap | Present; `/contact` was missing from the sitemap (FIXED) |
| Crawler view without JavaScript | Was an empty `<div id="root">` (FIXED with `<noscript>` summary) |
| Structured data | Offer price 0 (free tier), publisher was "Sovereign AI" organization (FIXED: individual seller Person) |
| Legal pages | Public, linked from footer, pricing footer, consent dialog. Not generic templates |
| Cookies | Google Ads tag and GTM loaded for everyone with no consent (FIXED: Consent Mode default denied, Accept / Reject notice, footer "Cookie settings") |
| Mobile | Cookie notice uses safe-area padding. Viewport meta still has `maximum-scale=1, user-scalable=no` (accessibility, P3, not changed) |
| Plan names | Site: Standard, Pro, Elite, Enterprise / Agency, Single Pass. Paddle Live: "Standart" typo, "B2B Plan" for Agency. Cosmetic, Paddle catalog not modified |

## 5. Legal pages audit

| Document | Finding |
|---|---|
| Terms | Seller identified (name from owner), Paddle MoR sentence present, subscription terms, credits, cancellation, IP, liability, suspension, contact. Added: credits meaning, depletion, plan changes, employer-tool advisory section, clarification that Paddle does not assume the seller's obligations. No governing-law or dispute clause (LAWYER) |
| Privacy | Controller, data categories, OpenAI, Supabase, Vercel, Paddle, Google, rights, KVKK/GDPR mention, retention. Gaps: seller address (OWNER); international-transfer wording says "where required, we rely on SCCs" which I cannot verify against the provider contracts (LAWYER / OWNER); no named legal basis per purpose (LAWYER) |
| Refund | 14 days, how to request, Paddle as alternative. OK for Paddle. Turkish distance-contract exceptions are not discussed (LAWYER) |
| Contact | Email, phone, seller block, Paddle order support. Support hours not published (OWNER, optional) |
| Cookie disclosure | Added (consent notice and Privacy section 7) |

## 6. Turkish and international review (starting points, not legal advice)

| Topic | Official source | Observation | Needs lawyer |
|---|---|---|---|
| Pre-contract information and provider identity | Law 6563 art. 3 (mevzuat.gov.tr); Law 6502 / Distance Contracts Regulation | Seller name, email, phone shown; **postal address and any trade/registration information missing** | Yes |
| Withdrawal right and exceptions for instantly performed digital services | Distance Contracts Regulation art. 15 (1) (ğ) and (h) | The 14-day money-back policy is more generous than a typical exception, but checkout does not record consent to immediate performance | Yes |
| Privacy notice | KVKK art. 10 | Controller, purposes, recipients, rights present. Method and legal basis per purpose are generic; VERBİS registration status unknown | Yes |
| Cookies | KVKK Cookie Guide (explicit consent must be specific, informed, by an active act) | Optional Google tags now wait for an active Accept | Yes (wording, duration, third-party disclosure) |
| GDPR | Art. 13, 22, 28, 44 | Art. 13 items mostly present; art. 22 (automated decisions) relates to the employer tools: users are told they must keep human review; no data processing agreement is offered to B2B customers (they are controllers, Sovereign a processor for candidate data) | Yes |
| International transfers | KVKK art. 9, GDPR chapter V | OpenAI, Supabase, Vercel and Paddle are US-based providers; safeguards are asserted, not documented in the repo | Yes |

## 7. Data processing and retention map

| Category | Collected for | Stored where | Provider receiving it | Retained after deletion request | Period known? | Policy accurate? |
|---|---|---|---|---|---|---|
| Account / profile (email, auth ids, settings, plan, credit balances) | Sign-in, service, billing | Supabase Postgres (`profiles`, auth) | Supabase, Vercel (requests) | Manual deletion only; no routine in code | UNKNOWN (no schedule) | Yes (now stated) |
| Uploaded CVs / documents | Analysis | Parsed text in account records (saved analyses, CV drafts, batch candidates); no file storage except `avatars` bucket | OpenAI (content sent per request) | Manual deletion only | UNKNOWN | Yes (now stated) |
| Generated CVs, proposals, job descriptions | Service | Supabase tables | OpenAI | Manual | UNKNOWN | Yes |
| AI request / response | Produce result | Request content to OpenAI; results saved to account | OpenAI | OpenAI's own retention (not controlled here) | UNKNOWN | Partly: OpenAI retention not described (OWNER / LAWYER) |
| Usage and credit ledger | Credits, fraud control | `credit_transactions`, `ai_action_ledger` | Supabase | Manual; append-only by design | UNKNOWN | Yes (usage events mentioned) |
| Subscription and transaction references | Billing | `profiles` Paddle ids, billing events | Paddle (independent controller) | Paddle keeps records under its own policy | UNKNOWN (Paddle) | Yes |
| Authentication records | Sign-in | Supabase Auth (email, Google) | Supabase, Google | Manual | UNKNOWN | Yes |
| Logs, analytics | Operations, ads | Vercel logs; Google tags | Vercel, Google | Provider policies | UNKNOWN | Yes; consent added |
| BYOK OpenAI key | Optional | Profile row in Supabase (stored as entered) | None besides OpenAI when used | Manual | UNKNOWN | Disclosed. Storing a user key unencrypted is a security risk to review separately |
| Support emails | Support | Owner mailbox | Email provider | n/a | UNKNOWN | Not described (add when the owner confirms the mailbox provider) |

Technically sound plan, owner decision needed first: (1) pick retention periods per category, (2) implement an account-deletion routine (delete the auth user and cascade, or anonymize billing rows required for tax), (3) a scheduled cleanup for `job_analysis_cache` and guest quota rows, (4) then set the four values in `RETENTION_PROFILE` and the page will show them instead of the behaviour text.

## 8. The six `src/config/legal.ts` fields

| Field | Shown on | Status after this change | Risk if empty | Who |
|---|---|---|---|---|
| `businessAddress` | Seller block on Terms, Privacy, Contact (`[OWNER INPUT REQUIRED: ...]` is visible publicly) | **Empty. Not derivable.** Gate `npm run check:legal` still fails on it | Paddle seller policies need the address in the Privacy notice; Law 6563 art. 3 identification; a visible placeholder looks unfinished | Owner |
| `supportHours` | Nowhere before; now shown in the seller block only when filled | Empty, optional (the Contact page says "within two business days", which the owner should confirm) | None for Paddle | Owner (optional) |
| `accountData` | Privacy section 9 | Empty override. Public text now states the verified behaviour (no automatic deletion, manual on request). No period invented | Low | Owner decides a period later |
| `uploadedDocuments` | Privacy section 9 | Same; text states that only profile images are stored as files | Low | Owner |
| `applicationData` | Privacy section 9 | Same | Low | Owner |
| `billingRecords` | Privacy section 9 | Same; text states Paddle keeps transaction and tax records | Low | Owner (and tax adviser) |

## 9. Draft reply to Paddle's domain-review team (for the owner to review and send)

> Subject: sovereignapp.pro domain review: product explanation and policy links
>
> Hello Paddle team,
>
> Thank you for the review. I am Kadir Yağız, an individual seller (not an incorporated company). Sovereign (https://sovereignapp.pro) is a web application. This message answers the points in your review.
>
> **What the software is.** Sovereign helps job seekers and freelancers improve their own applications: CV analysis and ATS compatibility checks, an estimated fit between a CV and a job text, a CV builder with PDF/DOCX export, and drafts of proposals and cover letters. AI processing is done with OpenAI. All scores are estimates shown to the user; they are not hiring decisions.
>
> **What customers buy.** Subscriptions (Standard, Pro, Elite, Enterprise / Agency, monthly or annual) include a monthly allowance of usage credits (500 / 2,500 / 5,000 / 10,000; each AI action uses 20 credits). The Single Pass is a one-time $1.99 purchase for one AI generation. Customers get access to their account immediately after payment. Credits have no cash value and cannot be transferred. Prices, renewal, cancellation and the 14-day refund policy are at https://sovereignapp.pro/pricing, /terms and /refund. Privacy: /privacy. Contact: /contact.
>
> **Employer-side use.** The Enterprise / Agency plan ("Sovereign Agency: AI CV Intelligence & Job Requirements Analysis") lets a team upload CVs it is authorized to process, together with the job requirements it wrote. For each document it produces a neutral report: what the document states (skills, experience, qualifications), where it mentions each requirement with a source excerpt copied from the document, which requirements have no mention in the extracted text (stated as "no mention found", not as a finding about the person), and what the document leaves unclear. The product does not score, rank, categorize, shortlist, approve or reject people, does not give hiring recommendations, and does not assess authenticity or risk. Any decision about a person is made by the customer outside the product. I understand your Acceptable Use Policy lists automated decision-making or categorization of people. Please tell me in writing whether this plan is acceptable. If it is not, I will remove the Enterprise / Agency plan from the site and sell only the applicant-facing plans through Paddle.
>
> **Referral programme.** Sovereign no longer runs an affiliate or referral program. The former page (/affiliates) now redirects to the home page and no new referral activity can be created.
>
> **Ownership and support.** I own and operate the software and the domain. Support: kadiryagiz4411@gmail.com, 05510632744. Paddle is described as the Merchant of Record in the Terms, Refund Policy and pricing page.
>
> I can provide a test account on request.
>
> Kind regards,
> Kadir Yağız

Before sending: fill the postal address on the site, then confirm every sentence above is true for you.

## 10. Owner checklist (in order)

1. Provide the postal address to publish (seller block) and, optionally, support hours: `src/config/legal.ts` `SELLER_PROFILE.businessAddress` / `supportHours`.
2. Paddle dashboard, Developer tools > Authentication: create the Live API key (`pdl_live_...`) and copy the client-side token (`live_...`); add them to Vercel as `PADDLE_API_KEY` and `VITE_PADDLE_CLIENT_TOKEN`.
3. Decide the Enterprise / Agency question (section 3.2) before answering Paddle.
4. Paddle dashboard, My Account > Settings > Website approval: open the `sovereignapp.pro` entry, read what is requested (`action_required`), reply with the text above after step 1 is deployed.
5. Identity verification (individual): in the dashboard or the emailed link, upload a government-issued photo ID and a proof of address (Sumsub); a short liveness video may be requested. Company registration and ownership documents are **not** required for an individual or sole trader. Payout details (bank or Payoneer) are also needed in the dashboard.
6. Be ready to show software ownership (repository, domain registration) if Paddle asks, and a processing statement is not needed for a new business.
7. Rotate the Live webhook signing secret and update `PADDLE_WEBHOOK_SECRET` in Vercel.
8. Have a qualified Turkish lawyer review Terms, Privacy, Refund and the cookie notice (section 6).
9. Optional: rename the Live product "Sovereign Standart Plan" to "Standard"; set the card-statement descriptor to Sovereign.
