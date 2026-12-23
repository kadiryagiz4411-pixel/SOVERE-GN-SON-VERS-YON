# Multi-Job Proposals: server-side Elite entitlement (finding C1) — IMPLEMENTED (local code, not deployed)

Date: 2026-12-22. Status: **Implemented** in the working tree (not committed, not deployed). Sections 1-6 are the original analysis; section 7 records what was built. No price, credit amount, SQL or plan entitlement value was changed.

## 1. What the code does today (verified)

| Layer | Behaviour | Evidence |
|---|---|---|
| Plan promise | Elite and Enterprise: "Multi-job proposal workspace" (Elite description, `docs/product/FEATURE_ENTITLEMENT_MATRIX.md`) | `scripts/paddle/proposedDescriptions.mjs` (elite), matrix row 17 |
| Client flag | `freelancePitch` is true only for `elite`, `enterprise` (rank >= 3) and super admin | `src/lib/permissions.ts` `flagsForTier` (line 159) |
| Page | `GatedAppPage required="pro"` wraps `FeatureGuard feature="freelance_pitch"`; a Pro user who opens the URL sees the Elite lock | `src/pages/ProposalEngineModule.tsx:68-73` |
| Route | `ProtectedRoute` only (sign-in), no tier | `src/App.tsx:287` |
| Sidebar | declared `required: 'pro'` in `tierNav.ts:19`, but `AppShell.tsx:163-168` (`showAgencyTools = isSuperAdmin \|\| hasB2BAccess \|\| featureRank >= 3`) hides it from accounts below Elite | `src/config/tierNav.ts`, `src/components/AppShell.tsx` |
| Ranking of postings | runs in the browser (`evaluateJobsBatch`, `src/lib/ai/proposalEngine.ts`); there is no server endpoint for it | `UniversalJobUpload.tsx`, `proposalEngine.ts:39` |
| Paid step | one `POST /api/proposal` per chosen job via `generateAutoFillPayload` -> `runPaidProposal` -> `postLiveProposal` | `src/lib/actions/ghostActions.ts:21-24`, `src/lib/paidOperations.ts:111`, `src/lib/liveGenerate.ts:138-139` |
| Server | `runWithGate(req, { operation: 'proposal' }, ...)`: rate limit, bounded body, auth (guests allowed with the guest quota), credit reservation. **No plan check.** | `server/proposal.ts:46`, `server/_lib/aiGate.ts:107-335` |

Key consequence: the multi-job request is **byte-for-byte the same request as an ordinary dashboard proposal** (`jobDescription` + `userProfile`). The server cannot tell them apart, and ordinary proposals are legitimately available to every plan (and to guests within the guest quota). A check on `/api/proposal` itself would break Standard, Pro, Single Pass, Free and guest users.

## 2. What can and cannot be enforced

* There is no server-exclusive Elite computation (ranking is client-side). What Elite buys is the **workspace** (upload a file of postings, rank, generate per chosen job), and the credits it spends are the same 20 credits an ordinary proposal costs.
* So a Pro user who calls `/api/proposal` directly gets exactly what any Pro user may already get through the Proposal screen. That is by design and is not a leak.
* A server check can therefore only protect a **dedicated multi-job entry point**: it makes the labelled path Elite-only on the server, and keeps the client lock and the server consistent. It does not (and must not) stop ordinary proposals. A request-body flag chosen by the client (`purpose: 'multi_job'`) is **not** a security boundary (the client can omit it), so the discriminator must be the route, which the server owns.

## 3. Recommended design (Option A: dedicated route, same operation and price)

1. **New route** `POST /api/multi-job-proposal`, registered in `api/index.ts` `ROUTES` (single Hobby function, no new deployed function) and served by the same proposal handler.
2. **Operation stays `proposal`** (same policy, same 20 credits, same free-first-proposal allowance, same ledger reservation/settlement, same 52 s deadline refund). No price, credit or policy value changes.
3. **New optional gate option**, `GateOptions.requiredPlan?: 'elite'`. In `openAiGate`:
   * anonymous caller with `requiredPlan` -> 401 `auth_required` (guests never use the workspace);
   * verified user -> owner passes; otherwise `loadProfile(userId)`; read failure -> 503 `entitlement_unavailable`; no profile -> 403 `profile_not_found`; not entitled -> **403 `elite_required`** ("The Multi-Job Proposal workspace is part of the Elite plan and above.");
   * the check runs **before** `reserveAiAction`, next to the existing `requiresB2B` block (`aiGate.ts:244-254`), so a denial never reserves, charges, or consumes the free allowance.
4. **New helper** `isEliteEntitled(row, email, emailConfirmed)` in `server/_lib/aiCredits.ts`, database rows only, mirroring the client `flagsForTier` (rank >= 3):
   * owner (verified) / admin profile / `legacy_lifetime_tier >= 3` -> true (same as `isB2BEntitled`);
   * lapsed (`isSubscriptionLapsed`) or paused -> false;
   * `b2b_access === true`, `b2b_subscription_status === 'active'` -> true;
   * plan blob matches `(^|_)(elite|enterprise|agency|b2b)(_|$)` -> true;
   * **Decision for the owner:** whether an active B2B *trial* (`is_trial_active`) counts. `isB2BEntitled` counts it and the client `hasB2BAccess` shows the sidebar entry for it, so counting it keeps client and server consistent; excluding it is stricter than the UI.
   * Pro, Standard, Single Pass, Free -> false.
5. **Client**: `ghostActions.generateAutoFillPayload` passes `{ route: 'multi-job' }`; `postLiveProposal` posts to `/api/multi-job-proposal` for that option; `paidOperations.ts` maps `elite_required` to a clear message (today every 403 maps to the generic `auth` message, `paidOperations.ts:81`). Ordinary callers of `runPaidProposal` (Dashboard, `aiService`, `proposals.ts`) keep `/api/proposal`.
6. **Align the client declarations with what already happens**: `tierNav.ts:19` and `ProposalEngineModule.tsx:69` -> `required: 'elite'` (the sidebar and `FeatureGuard` already require Elite). Update the matrix open decision.
7. **Error and idempotency behaviour unchanged**: same `Idempotency-Key`, same 402/409/429/504 handling.

## 4. Files affected (when implemented)

* `server/_lib/aiGate.ts` (option + check), `server/_lib/aiCredits.ts` (`isEliteEntitled`), `server/proposal.ts` (handler factory so the same code serves both routes) or a small `server/multi-job-proposal.ts` wrapper, `api/index.ts` (route entry), `vercel.json` only if routes are listed there (the `/api/:path*` rewrite already covers it).
* `src/lib/liveGenerate.ts`, `src/lib/paidOperations.ts`, `src/lib/actions/ghostActions.ts`, `src/config/tierNav.ts`, `src/pages/ProposalEngineModule.tsx`.
* Tests: `tests/ai-security.test.mjs` (new cases below; pattern at lines 847 and 1535), `tests/client-fail-closed.test.mjs` (ghostActions test at line 145 asserts one request to the proposal endpoint: update the URL), `tests/paddle-cli-compliance.test.mjs` (line 303 feature checks), `tests/website-claim-consistency.test.mjs` / `tests/b2b-remediation.test.mjs` if the declared tier changes.
* Docs: `docs/product/FEATURE_ENTITLEMENT_MATRIX.md`.
* **Not touched**: `server/extension/*` (the extension uses `/api/extension/auto-fill-payload` and `/parse-dom`, which do not call `operation: 'proposal'`), `/api/batch/evaluate` (`requiresB2B`), B2B entitlements (`isB2BEntitled`), credit amounts, `reserveAiAction` / `settleAiAction`, the SQL.

## 5. Test scenarios

Server (JS mocks, as in `tests/ai-security.test.mjs`):

1. Free, Standard, Single Pass, Pro (active) -> 403 `elite_required` on `/api/multi-job-proposal`; **no reservation call, balance and free allowance unchanged, no model call**.
2. Elite active, Enterprise/Agency active, `b2b_access`, active B2B subscription, legacy tier >= 3, verified owner, admin profile -> 200; one `ai_action_reserve` of 20 credits, `commit` on success, `refund` on a fallback result (unchanged behaviour).
3. Elite lapsed (canceled/unpaid/expired/past_due beyond 7 days) -> 403; Elite paused -> 403 (and `account_paused` would follow anyway).
4. Guest -> 401 `auth_required`; invalid token -> 401; profile unreadable -> 503; no profile -> 403.
5. B2B trial: documented decision (allowed if trial counts).
6. Plan spoofing: body fields `plan`, `tier`, `intent`, `operation` are ignored; `customApiKey` handling unchanged (a BYOK key does not bypass the Elite check because the check precedes it).
7. Ordinary `/api/proposal` still works for Free (first free proposal), Standard, Pro and guests exactly as today (regression guard, including free-allowance spend and 402 on no credits).
8. `/api/batch/evaluate` still `requiresB2B`; an Elite-only account still gets `b2b_required` there (B2B entitlement not widened by the new helper).
9. Replay: same `Idempotency-Key` twice on the new route -> second is 409 `duplicate_request`, charged once.
10. Operation conflict body (`intent: 'cv'`) on the new route is not able to change the operation or price (the route fixes `proposal`).

Client:

11. `ghostActions` posts to `/api/multi-job-proposal`; Dashboard / `aiService` / `proposals.ts` post to `/api/proposal`.
12. `elite_required` surfaces its own message (not the generic sign-in message); Pro direct URL still shows the Elite lock; sidebar entry hidden below Elite; `tierNav` and `ProposalEngineModule` both say Elite.

## 6. Limits to state honestly

* A Pro user can still produce the same proposal text through the ordinary proposal screen with their own credits. The server check protects the Elite workspace route, not the underlying 20-credit generation.
* If the owner wants the Elite promise to be unbypassable, a larger change is needed (for example a server-side batch endpoint that does the ranking and issues a short-lived signed batch token required for generation). That is a product decision, not a text fix, and is not proposed here.
* `Intelligence Hub` (`/dashboard/intelligence`) and `Agency Knowledge Base` have the same `required: 'pro'` vs hidden-below-Elite mismatch in `tierNav.ts` / `AppShell.tsx`; they are outside C1 and are not covered by this design.

## 7. Implementation record (2026-12-22)

* **Route**: `POST /api/multi-job-proposal` (`server/multi-job-proposal.ts`), registered in `api/index.ts` (still one serverless function). It reuses the proposal handler (`proposalRequestHandler` in `server/proposal.ts`): same `proposal` operation, same 20 credits, same ledger reservation and settlement, same refund on a failed or fallback result. `/api/proposal` is unchanged.
* **Gate**: `GateOptions.requiredPlan: 'elite'` in `server/_lib/aiGate.ts`. Order: rate limit, bounded body, operation, authentication, guest refusal (401 `auth_required`), owner test, **plan check**, Pro+ trial, BYOK, paused check, credit reservation, model call. A refused request is never charged and never reaches the model.
* **Errors**: guest 401 `auth_required`; below Elite 403 `elite_required`; profile unreadable 503 `entitlement_unavailable`; no profile 403 `profile_not_found`; a paused Elite account passes the plan check and is answered 403 `account_paused` by the existing paused check.
* **Entitlement (`isEliteEntitled`, database rows only)**: allowed = verified owner, admin profile, `legacy_lifetime_tier >= 3`, an Elite plan, an active Enterprise / Agency plan, `b2b_subscription_status = active`, `b2b_access = true` (verified org owner/admin, Agency fulfillment). Refused = Free, Single Pass, Standard, Pro, a B2B **trial** (`is_trial_active`, `trialing`), canceled / unpaid / expired, past_due beyond the 7-day grace, a paused Enterprise. The open point of section 3 is decided as: a trial does **not** count as Elite.
* **Client**: `ghostActions.generateAutoFillPayload` passes `{ route: 'multi-job' }`; `postLiveProposal` posts to the new route only for that option; `paidOperations.ts` maps `elite_required` to its own message; `tierNav.ts` and `ProposalEngineModule.tsx` now say Elite.
* **Product limit (stated honestly)**: this route cannot stop a lower plan from writing a proposal through the ordinary `/api/proposal` route, which every plan is entitled to, with its own 20 credits. The generation is the same; what the server now protects is the Elite workspace path. Ranking still happens in the browser. If the Elite promise must be unbypassable, a server-side batch endpoint with a signed batch token would be needed (not built; a product decision).
* **Tests**: `tests/multi-job-entitlement.test.mjs` (27 tests: role matrix, ordering, spoof resistance, BYOK, replay, refund, static wiring). Local mocks only; nothing was verified against Production.
