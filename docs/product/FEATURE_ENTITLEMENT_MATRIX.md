# Feature-to-entitlement matrix (Elite and Enterprise / Agency)

Prepared 2026-12-22 from the code in this repository. Prices, Paddle product and price ids, credit allocations and the
entitlement tiers themselves were **not changed**; only wording that promised something a gate did not deliver was
corrected. Display names on the pricing page are now the Paddle product names: Standard, Pro, Elite (the earlier
"Starter / Professional / Advanced" labels were removed on 2026-12-22; `src/config/pricing.ts`, tested by
`tests/billing-config-diagnostics.test.mjs` and `tests/website-claim-consistency.test.mjs`).

Legend for "Enforced where": **UI** = route/component gate (`useEntitlement`, `FeatureGuard`, `tierNav`); **Server** =
Vercel API route or Supabase edge function checks the caller; **Credits** = the action costs credits, so a caller without
credits is refused whatever the plan.

## Elite

| Plan-card promise (src/config/pricing.ts) | Gate key (src/lib/entitlements.ts) | Min tier | Enforced where | Status |
|---|---|---|---|---|
| "Multi-job proposal workspace: compare job postings from one file with your profile and generate a proposal for the ones you choose (20 credits per proposal)" | `FREELANCE_PITCH_GEN` (guard `freelance_pitch`, `ProposalEngineModule.tsx`); `tierNav.ts` declares the nav entry `/dashboard/proposals` ("Multi-Job Proposals") as `required: 'elite'` (was `pro`; aligned 2026-12-22), and `AppShell.tsx` (`showAgencyTools = isSuperAdmin || hasB2BAccess || featureRank >= 3`) hides it from accounts below Elite, so a Pro user does not see it in the sidebar | elite (page content) | UI (`FeatureGuard`) + Credits (one paid `/api/proposal` per chosen job). **Server-side Elite check (finding C1, implemented 2026-12-22):** the workspace posts to `POST /api/multi-job-proposal` (`server/multi-job-proposal.ts`, served by `api/index.ts`); its gate (`requiredPlan: 'elite'`, `isEliteEntitled` in `server/_lib/aiCredits.ts`) refuses guests (401 `auth_required`), accounts below Elite (403 `elite_required`) and an unreadable profile (503 `entitlement_unavailable`) before any credit reservation or model call. The ordinary `/api/proposal` has no plan check and stays open to every plan (design and limit: `docs/product/MULTI_JOB_SERVER_ENTITLEMENT_DESIGN.md`) | Consistent for the workspace: a Pro user does not see the sidebar entry, a direct URL shows the Elite upgrade lock, and the workspace's own server route refuses lower plans. Honest limit: the ordinary `/api/proposal` still serves a hand-crafted call from any plan that has credits (it is the same 20-credit proposal every plan may write on the Proposal screen), so the server cannot stop a lower plan from writing a proposal through the ordinary route. The earlier "B2B Batch Generator" (`/batch-proposal`) is switched off (`BATCH_PROPOSALS_ENABLED = false`) and was **removed from the navigation on 2026-12-22**; the route and page stay in the code, and the CRM "generate" button now opens `/dashboard/proposals`. |
| "Interview practice simulator (built-in question templates and local feedback, no credits)" | `AI_INTERVIEW_SIMULATOR` | elite | UI (`/interview-simulator`) | Consistent. No model call and no credits (`src/services/interviewSim.ts`); the card used to say "Interactive interview simulator". |
| (earlier card text, removed 2026-12-22) "Priority high speed execution queue" | `PRIORITY_LLM_SPEED` | elite | **nothing**: the flag is defined in `permissions.ts` and `entitlements.ts`, no request path reads it and no queue exists | **Unsupported claim, removed from the card.** The gate text now says it changes nothing. Owner decision: build it, or delete the key later. |
| (earlier card text, removed 2026-12-22) "multi-resume" lines | none | n/a | n/a | **Removed from Elite.** Bulk and multi-CV analysis are Enterprise-only (below). |
| not on the card | `FREELANCE_PITCH_GEN` | elite | UI | Gate exists; card says "Pitches" in the description |
| not on the card | `PORTFOLIO_WEB_EXPORT` | elite | UI (`/portfolio-builder`) | Gate exists |
| not on the card | `CV_FRAUD_ANALYZER` (title: "Document Consistency Notes") | elite | UI (`/cv-analyzer`) | Internal key still says "fraud"; the visible title and text say it extracts what a CV states and lists unclear dates. No judgement of the person. |
| not on the card | `LEADERBOARD_EXPORT` (title: "Document Report CSV / Excel Export") | elite | **no consumer**: the only export UI uses `BATCH_EXPORT_CSV` (enterprise) | Dead gate. `permissions.ts` still says `leaderboardExport: enterprise \|\| elite`, but no Elite screen exposes document reports. Not advertised. Owner decision: delete the dead key later. |

Server-side note: `server/_lib/aiPolicy.ts` does not check the plan tier for the proposal, CV or interview operations; it
checks credits (`SERVER_COST_PER_ACTION`) and, for `batch_evaluate`, `requiresB2B`. Elite exclusivity is therefore a UI gate
backed by credits, not a hard server rule. Nothing public claims technical exclusivity.

## Enterprise / Agency

| Plan-card promise | Gate key | Min tier | Enforced where | Status |
|---|---|---|---|---|
| "Bulk upload of up to 2,000 CV files per upload, one evidence report per document. The 2,000 figure is an upload queue limit, not a verified full-batch processing result" | `BULK_CV_PARSER` | enterprise | UI (`BulkCVUploader`, `MAX_FILES = 2000`) + Server (`requireB2BCaller`, 30 analyses/min/user, new org queue ceiling of 2,000 pending + processing) | Consistent as an upload limit. Full 2,000-file processing has not been verified. The 2,000 figure is in one place: `src/config/b2bLimits.ts`. |
| "One file containing several CVs (up to 50 documents per file)" | `BULK_CV_PARSER` family; route `/dashboard/evaluator` | enterprise | UI (route guard + early refusal above 50) + Server (`MAX_BATCH_CANDIDATES = 50`, `batch_evaluate` `requiresB2B`, 6 requests per 10 minutes per user) | Consistent. The earlier "1–200+ CVs" wording was unsupported and was removed. |
| "Command Center with activity history and a memory bank of notes you write" | route `/dashboard/command-center` | enterprise | UI | Consistent |
| "Live client sharing link for read-only document reports" | share links (`get_share_portal`) | enterprise (creation screen) | UI creates; database checks code and passcode | Consistent. Visitors cannot approve, reject or mark anyone. Security hardening is a separate proposal (`supabase/proposals/20261222010000_share_link_security.sql`). |
| "Team workspace. The seat limit is the limit stored for your organization and is shown there" | `MULTI_SEAT_ACCESS` | enterprise | Invitations stop when `used_seats` reaches that organization's `max_seats`. The schema default is 10. A local unapplied draft sets 6 for newly created organizations. The public card does not state a fixed seat count. | Consistent with the stored limit. A fixed "1 + 5" count is not claimed. |
| "Per-document evidence reports against your job requirements" | `XAI_COMPLIANCE_REPORTS` ("Source-Evidence Reports and Audit Log") | enterprise | UI | Consistent. The title no longer says "GDPR/KVKK compliant". |
| "AI-assisted reading with source excerpts. No scoring, ranking or hiring decisions about people" | all of the above | enterprise | Server prompt + `evidenceReport.ts` strips banned legacy keys | Consistent; tested in `tests/b2b-evidence-report.test.mjs` and `tests/b2b-remediation.test.mjs` |
| not on the card | `BATCH_EXPORT_CSV` | enterprise | UI (`DocumentReportList`) | Gate exists |
| not on the card | `TALENT_POOL_VECTOR_SEARCH` ("Document Library Search") | enterprise | UI (keyword search; no vectors are used any more) | Internal key keeps the old name |
| not on the card | `GDPR_COMPLIANCE_EXPORT` ("GDPR / KVKK Audit Export") | enterprise | UI | Text now says it helps answer access and deletion requests and is not legal advice |
| not on the card | `AI_FRAUD_DETECTOR` ("Document Extraction Notes") | enterprise | UI | Internal key keeps the old name; visible text is neutral |

## What the Enterprise card does not promise (and the product does not do)

A per-document credit price; "remaining analyses"; a monthly document counter; scoring, ranking, categorizing,
shortlisting or recommending people; fraud or authenticity detection; legal compliance of the customer's own processing.

## Open owner decisions from this matrix

1. Historical note, resolved in code on 2026-12-22: `/dashboard/proposals` is Elite in `tierNav.ts` and `ProposalEngineModule.tsx`, and `POST /api/multi-job-proposal` refuses plans below Elite. The ordinary `/api/proposal` still serves any plan that has credits.
2. Decide whether to build an actual priority path for Elite (the card line was removed because none exists).
3. Delete the dead `LEADERBOARD_EXPORT` key and the `leaderboardExport` Elite flag in a later cleanup.
4. Decide whether Elite exclusivity should be enforced on the server (it is a UI gate plus credits today).
