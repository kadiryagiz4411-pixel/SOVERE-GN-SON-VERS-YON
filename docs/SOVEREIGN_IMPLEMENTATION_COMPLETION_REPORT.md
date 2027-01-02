# Sovereign implementation completion report

Date: 2027-01-02  
Initial HEAD: `c476a77bbba73e4871533c8c3d188534bcb9fe3d`  
Branch: `main`

This report records the implementation completed for the career-platform reliability release. Production deployment evidence is in `docs/SOVEREIGN_PRODUCTION_RELEASE_REPORT.md`. Test evidence is in `docs/SOVEREIGN_FINAL_TEST_REPORT.md`.

## A. Root causes and corrections

### Extension general-page analysis
- Original behavior: readable general pages were classified as `state: 'general'`, and `analysis.js` rejected that state with "No analyzable content found."
- Root cause: `supportFromScan()` treated a non-job page as unanalyzable even when the extracted text was sufficient.
- Files: `public/extension/page-state.js`, `public/extension/analysis.js`, `public/extension/extract.js`
- Correction: a general page with at least 120 readable characters is extracted and analyzed as `kind: 'general'`. Short general pages stay insufficient and explain the missing readable text. General pages are not reclassified as jobs.
- Tests: `tests/extension-workflow.test.mjs`, `tests/extension-assistant.test.mjs`, `tests/extension-extraction.test.mjs`

### Upwork listing switching
- Original behavior: the first listing could remain active after another listing was selected; card previews could be treated as detail panels; URL often did not change.
- Root cause: listing identity depended on fragile selectors, feed cards could be used as detail roots, and `readActivePage()` could disturb the visible selection.
- Files: `public/extension/extract.js`, `public/extension/sidepanel.js`, `public/extension/background.js`
- Correction: listing tracker, detail-root isolation from feed cards, listing identity/hash, stale-result rejection, and no feed scrolling while a feed context is active. Generation stays blocked for truncated previews.
- Tests: `tests/extension-extraction.test.mjs`, fixture `tests/fixtures/extension/upwork-feed-switch.html`

### Create CV / Create Proposal eligibility
- Original behavior: generation stayed disabled for valid listings because completeness required rigid phrases such as "responsibilities".
- Root cause: `generationEligibility()` and listing completeness used phrase gates instead of content quality.
- Files: `public/extension/page-state.js`, `public/extension/sidepanel.js`
- Correction: eligibility now checks title, description length, distinct word count, truncated-preview markers, listing identity, and current CV text. Disabled reasons are shown next to the buttons. Server auth, entitlement, and credit checks remain in place.
- Tests: `tests/extension-workflow.test.mjs`, `tests/extension-assistant.test.mjs`

### Multiple CV extraction
- Original behavior: `splitCvBlocks()` returned the whole page as one CV.
- Root cause: no conservative structural splitter existed.
- Files: `public/extension/page-state.js`, `public/extension/sidepanel.js`
- Correction: split only on explicit CV/resume/candidate headings. A single multi-section CV stays one document. Uncertain segmentation is reported.
- Tests: `tests/extension-assistant.test.mjs`

### Credit display mismatch
- Original behavior: `src/lib/plans.ts` reported `smartMatch: 20` and `optimize: 20` while the server charged 0.
- Root cause: client informational costs drifted from `server/_lib/aiPolicy.ts`.
- Correction: client matrix now matches server policy. CV/proposal remain 20. Match, optimize, follow-up, parse, and B2B batch evaluation are 0. Server remains authoritative.
- Tests: `tests/career-platform-mvp.test.mjs`, existing `tests/credit-system.test.mjs` and `tests/ai-security.test.mjs`

### Opportunity status
- Original behavior: feed fetch always returned `unknown`, while later verification treated HTTP 2xx as verified open and 404 as removed.
- Root cause: a successful fetch or missing page was treated as stronger evidence than it is.
- Files: `src/lib/opportunityIntel.ts`, `server/_lib/opportunityIntel.ts`
- Correction: feed fetch remains `unknown`. HTTP 2xx without source-specific open evidence is `possibly_open`. 404/410 stay `unknown`. Failed checks are `source_error`. `verified_open` requires both a successful individual check and an explicit open hint.
- Tests: `tests/product-intelligence.test.mjs`, `tests/career-platform-mvp.test.mjs`, `tests/final-blocker-remediation.test.mjs`

## B. Feature completion

| Area | Status | Notes |
| --- | --- | --- |
| Extension general-page analysis | Complete | Readable general pages analyze; short pages explain why they cannot. |
| Upwork listing switching | Complete in automated fixtures | Real signed-in Upwork was not exercised in this session. |
| CV/Proposal generation actions | Complete in extension tests | Buttons stay disabled with a visible reason when content is insufficient. |
| Multiple CV extraction | Complete | Conservative heading split; single multi-section CVs stay together. |
| Credit consistency | Complete | Client display matches server policy. Balances were not mutated. |
| Career Profile | Partially complete | Uses existing `profiles` columns. Target titles, industries, employment types, location, salary, freelance specialties, and career direction are device-local and labeled as such. |
| Opportunity source adapters | Partially complete | Existing collectors are catalogued with permission status. Unresolved HTML collectors were not expanded. Collectors themselves were not rewritten into separate runtime adapters. |
| Opportunity status verification | Partially complete | Honest unknown / possibly-open / source-error behavior is in place. Per-listing `verified_open` is not claimed from feed fetches. |
| Personalized Opportunities feed | Partially complete | `/opportunities` searches existing sources, filters jobs/freelance/work mode, explains matches, saves to Apply Queue, and stores dismiss/report/view on the device. Signed-in live search was not browser-tested in this session. |
| Pipeline integrity | Partially complete | Existing duplicate guards and saved-not-applied behavior remain. Live production schema was not fully verified. |
| Apply Queue integrity | Partially complete | Save path stays on `apply_queue`. The unique-index draft was reviewed and not applied. The app does not assume that constraint exists. |
| SEO and organic acquisition | Complete for the reviewed local work | Acquisition routes, sitemap, canonicals, Fit Score advisory copy, and freelance-jobs copy were validated. No fabricated testimonials or hiring guarantees were added. |

## C. Preserved and excluded work

Preserved and included:
- Uncommitted extension listing-switch repair
- Organic acquisition pages, sitemap, metadata, and funnel notes
- Career profile, credit, opportunity-status, and Opportunities MVP work from this release

Preserved and excluded from this release commit:
- `supabase/functions/b2b-evaluate-cv/index.ts`
- `supabase/functions/_shared/documentExtract.ts`
- `tests/edge-functions.test.mjs`
- `supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql`
- Previous audit documents under `docs/SOVEREIGN_*.md` that were already untracked
- `extension-*.txt` repair dumps

The B2B evaluator change was reviewed. It switches analysis to stored organization documents and refuses request-text mismatches. It was not included because PDF extraction is a lightweight string pull, production function deploy is a separate backend change, and incomplete document extraction would be unsafe to ship as if it were complete.

The unique-index draft remains unapplied. Different users may store the same URL. Null/empty URLs are excluded from the draft uniqueness predicate. Application code continues to use client-side duplicate checks.

## D. Database and billing protection

- Production schema was not fully verified. Local env had an anon-only Supabase URL for project `tgexkepjmxydhmahhcnd`. OpenAPI schema inspection returned 401. A REST probe could reach `applications` and `apply_queue` under RLS with zero visible rows, while `profiles`, `organizations`, and `organization_members` returned 401. This is not a column/index/RLS inventory.
- Sandbox schema was not inspected.
- No migration ran.
- No database write occurred.
- No credit balance changed.
- No Paddle setting changed.
- No payment was attempted.

## E. Remaining limitations

- Career Profile fields that need new database columns are not pretended to be server-saved.
- Opportunity collectors with unresolved HTML terms were not expanded and were not rewritten into fully separate runtime adapters.
- Per-listing open verification is not available from the current feed collectors; the UI must keep showing unconfirmed status.
- `/opportunities` dismiss/report/view history is device-local.
- Live production schema, RLS, indexes, and sandbox differences remain unverified.
- Real Upwork, LinkedIn, and Fiverr pages were not used as live test targets.
- Signed-in Opportunities search and profile save were not exercised with a real account in the browser.
