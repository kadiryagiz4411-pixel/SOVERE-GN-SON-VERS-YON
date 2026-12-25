# Paddle domain approval: state, changes and owner actions (2026-12-21)

Scope: https://sovereignapp.pro, Paddle Live checkout domain `chedom_01ma8kg380f8kd93fv8rr6x82n`. Current approval status: **Failed**. The owner sees Failed in the Paddle dashboard. A later read-only API check (`docs/compliance/PADDLE_CATALOG_AUDIT.md`, 2026-12-22) recorded the checkout domain as `rejected` and the domain verification as `failed`. Apple Pay remains `unverified`. When this report was first written on 2026-12-21 the dashboard status was `action_required`; that earlier status is not the current one. Nothing in this document claims approval. Update 2026-12-25: the owner withdrew the private residential address from publication. `businessAddress` is empty and no replacement address was invented. Earlier lines that say the address is published are historical. The rejection reason is not available from the API read; it is only visible in the Paddle Dashboard.

Verification labels: PASS, FAIL, OWNER ACTION REQUIRED, PADDLE CONFIRMATION REQUIRED, NOT VERIFIED.

## 1. What was verified, and how

| Area | Result | Evidence |
|---|---|---|
| DNS, TLS, redirects | PASS | Apex A records point to Vercel; `www` CNAME to Vercel; http and www redirect permanently to the apex; HSTS present. Checked with real HTTP requests against the live domain. |
| Canonical tags / robots / sitemap | PASS (live), improved in this commit | Live sitemap still lists `/affiliates` (stale production build). Local sitemap does not. |
| Crawler (no JavaScript) readability of the live site | FAIL (live), FIXED in this commit | Production serves an old build with an empty `<div id="root">`. The new build prerenders `/`, `/pricing`, `/features`, `/terms`, `/privacy`, `/refund`, `/contact`. |
| Missing files return real 404 | FAIL (live), FIXED in this commit | The old catch-all rewrite returned 200 HTML for any path, including `/.well-known/apple-developer-merchantid-domain-association`. |
| Live catalog prices | PASS | Standard $8.99/$82.91, Pro $16.99/$152.91, Elite $43.99/$395.91, Agency $178.99/$1,610.91, Single Pass $1.99, all active, read from the Live API (read only). |
| Live catalog descriptions | FAIL, PADDLE CONFIRMATION / OWNER ACTION REQUIRED | See section 4. |
| Seller identity vs Paddle account | OWNER ACTION REQUIRED | Site says individual seller Kadir Yağız. Paddle account legal name and statement descriptor are different (company-style name). They must match or the reviewer will flag it. |
| Seller postal address | Withdrawn from publication | The private residential address is no longer in the local public copy. No replacement address was invented. Live pages still show the previous deployment until an approved deploy. |
| Sandbox lifecycle tests (all plans, failed checkout, duplicate webhook, renewal, cancel, refund) | NOT VERIFIED in this pass | Not executed in this session. The repo's unit and source tests (1125) pass, including webhook idempotency and entitlement tests, but that is not a live Sandbox run. |
| Live preview deployment HTTP tests | NOT VERIFIED | Preview `dpl_AmFzrYivx4aoL9zGWkiEgGocQVFu` built and prerendered on Vercel (build log checked). From the author's network every TLS handshake to `*.vercel.app` fails (`SEC_E_INVALID_TOKEN` / `ERR_SSL_PACKET_LENGTH_TOO_LONG`) while `sovereignapp.pro` works, and the Deployment Protection bypass token could not be used. The rewrite rule is covered by a unit test of the regular expression only. |

## 2. Changes in this commit (no data, price, entitlement or Live catalog changes)

1. Build-time prerender (`scripts/prerenderPublicPages.mjs`, `src/prerender/*`): the real Terms, Privacy, Refund and Contact components plus static home, pricing and features pages generated from `src/config/pricing.ts`. Each page has its own title, description and canonical URL. The browser app replaces the markup on load (`createRoot`).
2. `vercel.json`: the SPA catch-all no longer rewrites `/api`, `/.well-known`, `/assets` or static file extensions, so missing files are real 404s and the Apple Pay verification file can be served once the owner adds it to `public/.well-known/`.
3. Removed unsupported marketing claims: "89% of Sovereign users report a higher callback rate", "75% of resumes are rejected by ATS", "90% of applicants get rejected", "70-90% filtered", "get hired in 10 seconds", "stop getting filtered out", "gets a reply", "get shortlisted", "interview callbacks", "thousands of candidates".
4. Company pages (`/get-hired-at/*`, `/how-to-get-job-at/*`, `/resume-for/*`, `/acceptance-rate/*`) no longer publish invented per-company statistics (competitiveness and ATS strictness scores, average applicants, rejection percentages). They now state that Sovereign has no access to the employer's data and is not affiliated with it. These pages were making factual claims about named third-party companies without any source.
5. Test: `tests/public-pages-readability.test.mjs` (build wiring, injected head tags, rewrite behaviour, banned claims, no invented company metrics).

Gates run on this commit: `npm test` 1125 pass / 0 fail; `npm run typecheck`; `tsc -p tsconfig.app.json --noEmit`; `npm run lint` (0 errors, 119 pre-existing warnings); `npm run build` (prerender of 7 pages). `npm run check:legal` FAILS on the missing seller address (expected owner blocker). `npm run check:prod-env` was run against a machine without production secrets and therefore fails; it is not a statement about Production.

## 3. Production release decision: NOT DEPLOYED

Production was intentionally not touched. Reasons, each sufficient on its own:

- The private residential address was later withdrawn from publication. A public postal address remains an owner decision only if Paddle or law requires a non-residential address.
- Production is missing `PADDLE_API_KEY` and `VITE_PADDLE_CLIENT_TOKEN` (names only were checked with `vercel env ls`; values were not read). Checkout would fail closed.
- The new rewrite rule was not exercised against a live deployment (see section 1). A mistake there could break every SPA route on the canonical domain.

Release command once the owner items below are done and the preview has been tested with a working network or bypass: deploy the commit with `vercel deploy --prod`, then re-check redirects, TLS, canonical tags and the pages in section 1 on `sovereignapp.pro`. Do not apply any database migration as part of that release.

## 4. Live catalog discrepancies (report only, no Live change made, authorization needed)

> **Superseded wording (2026-12-22).** The replacement descriptions in the table below were an earlier draft. A later claim-by-claim re-audit found statements in them that the code does not support ("premium resume templates", "multi-language support" as a Pro feature, "each AI action uses credits" next to Agency document analysis, "multi-file CV matching", "Subscription can be paused" without saying billing continues). Do not use them. The current proposal, with hashes, is `docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md` (revision 5); the evidence is in `docs/compliance/PADDLE_DESCRIPTION_CLAIM_AUDIT.md`. Revision 5 is a prepared text only. It has not been written to Paddle Live or Sandbox.

The prices are correct. The product descriptions in the Live catalog (checked read-only) contain wording that conflicts with the Acceptable Use Policy or with the site:

| Product | Problem | Proposed replacement description |
|---|---|---|
| Sovereign B2B Plan (`pro_01ma3efjf6yk81r16bjkejpn0q`) | "recruitment and candidate evaluation", "rank up to 3,000 resumes", "Detect fraudulent claims, exaggerated qualifications", "instant approval portals", "unlimited". Conflicts with the AUP rule on automated decision-making or categorization of people and with the product, which produces neutral document reports and does not rank or score people. | "Sovereign Enterprise / Agency: everything in Elite plus bulk upload of up to 2,000 PDF / DOCX files per upload that you are authorized to process (one file may also contain up to 50 CVs). Each document gets a neutral report that lists what it states and where it mentions each requirement you define, with source excerpts. Read-only sharing of reports with your team or clients. Does not score, rank or categorize people and does not make hiring decisions." |
| Sovereign Elite Plan (`pro_01ma3dzbpzakbp12684rqpv45p`) | "ultimate advantage", "Enjoy unlimited usage" (usage is credit based), "when you land a job". | "Sovereign Elite: everything in Pro plus pitch and interview preparation tools and multi-file CV matching for your own applications. 5,000 monthly credits; each AI action uses credits. Unused credits roll over as described on the pricing page." |
| Sovereign Pro Plan (`pro_01ma3dtehwpn819cvkr2s6mc4y`) | "Unlimited smart resume optimizations", "Unlimited automated cover letters", "Pause subscription guarantee". | "Sovereign Pro: everything in Standard plus premium resume templates and multi-language support (English, German, Turkish, Spanish, French). 2,500 monthly credits; each AI action uses credits. Subscription can be paused." |
| Sovereign Standart Plan (`pro_01ma3dhk9dm6xxjd8f2gnjjhjv`) | Name typo "Standart " with trailing space; "Specific number of smart resume optimizations". | Name "Sovereign Standard Plan". Description: "Sovereign Standard: AI CV optimization and cover letter drafts for your own applications, standard templates and a basic compatibility analysis. 500 monthly credits; each AI action uses credits." |
| Sovereign Single Pass (`pro_01ma3erdbshwj78tkpd3xtey02`) | "Try once, get hired." (outcome promise). | "Sovereign Single Pass: one-time payment for one AI-powered generation (for example one tailored CV optimization) with PDF export. No subscription, no automatic renewal." |

Historical authorization question, not a current proposal: the table above is superseded. Any later Live write needs the owner's explicit approval of the revision 5 text in `docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md`. The domain approval status remains **Failed**. Nothing in this report claims approval.

## 5. Owner actions and blockers

1. The private residential address is not published. If Paddle or law requires a public postal address, the owner must supply a non-residential one. Retention periods in `RETENTION_PROFILE` stay empty unless the owner later supplies real numbers; the Privacy Policy states the current behavior and does not invent a period. Domain approval remains Failed.
2. OWNER ACTION: make the Paddle account legal name and statement descriptor consistent with the seller shown on the site (or update the site), and confirm in Paddle which identity is the contracting party.
3. OWNER ACTION: production environment variables `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_ENV`, `VITE_PADDLE_CLIENT_TOKEN`, `VITE_PADDLE_ENV`, `PADDLE_PRICE_*`, `GUEST_QUOTA_SECRET`, `OWNER_EMAILS`, `VITE_APP_URL` (names only; values must be set by the owner in Vercel, never in source).
4. OWNER ACTION: rotate the Paddle webhook endpoint secret after approval (the secret was returned by a Paddle MCP list call during this review and appeared in tool output).
5. OWNER ACTION: the domain is not approved (status Failed / `rejected`). Only after Paddle later approves the domain, add the Apple Pay verification file to `public/.well-known/apple-developer-merchantid-domain-association` and run the Paddle payment method verification.
6. OWNER ACTION: authorize or reject the catalog description updates in section 4.
7. LAWYER (Turkey): distance-sales and withdrawal wording, KVKK notice and cross-border transfer basis (AI provider processing outside Turkey), whether an individual seller selling at this scale needs additional registration. This report is not legal advice.
8. OWNER ACTION: test the preview from a network that can reach `*.vercel.app` (or add a Deployment Protection bypass) and confirm `/terms`, `/pricing`, `/dashboard`, `/.well-known/x` (404) and `/api/health` before promoting.

## 6. Message to Paddle (ask for written confirmation; do not paste secrets)

Subject: Sovereign (sovereignapp.pro): confirmation request for an Enterprise / Agency document-analysis plan

Hello, I am the individual seller behind Sovereign, a software product for job seekers, freelancers and small agencies. I would like written confirmation that the following is acceptable before I resubmit the domain.

1. The Enterprise / Agency plan lets a team upload up to 2,000 PDF / DOCX files per upload (and up to 50 CVs inside one file) that they are authorized to process. For each document the software extracts what the document states (skills, experience, qualifications, employment history) and produces a neutral report that shows, for each requirement the team has written, where the document mentions it with a source excerpt, what is not mentioned and what is unclear. The software does not score, rank, categorize, shortlist or reject people, and there are no automated hiring decisions; users must keep a human decision-maker. Does Paddle consider this permitted under the Acceptable Use Policy (automated decision-making and categorization of people)?
2. Applicant-side features (CV optimization, ATS-compatibility check, a match estimate for the user's own CV against a job text, cover-letter drafts) are advisory and the site states that no outcome is guaranteed.
3. An affiliate / referral program that existed earlier has been withdrawn from the product; historical records are preserved and no commissions are payable going forward. Please confirm that nothing further is required.
4. I plan to update the Live product names and descriptions to match the above (no price changes). Please tell me if you prefer to review the new wording before I change it.

Please also tell me the exact reason the checkout domain approval is Failed (`rejected`), so I can address it directly. This request does not treat the domain as approved.
