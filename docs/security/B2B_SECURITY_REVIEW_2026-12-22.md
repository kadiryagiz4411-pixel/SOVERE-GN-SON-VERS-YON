# B2B security review (code and isolated-database review)

Prepared 2026-12-22. Scope: the Enterprise / Agency surface (document analysis, storage, deletion, share links, legacy
database functions, extension). Method: reading the repository and running the release bundle plus proposals on isolated
PostgreSQL 17. **No Production system was queried**; every statement about Production is "unverified" until the owner runs
`supabase/proposals/read-only/production_state_verification.sql`.

## 1. Findings and status

| # | Area | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | Cross-organization access (API) | `b2b-evaluate-cv` resolves the caller's organization on the server (`requireB2BCaller`, `requireOwnOrg`) and no longer trusts an organization id from the body. Document deletion looks the record up inside the caller's organization and refuses storage paths outside `<organization id>/`. | n/a | Verified in code and with mocks |
| 2 | Cross-organization access (database) | `candidate_evaluations` rows are visible to members via `profiles.org_id`; DELETE needs `organization_members.role IN ('owner','hr_manager')`. PostgreSQL 17 test: a recruiter, an owner of another organization and a profile-only member cannot delete; owner and HR manager can. | n/a | Verified on PG17 (`deletion-authorization-test.mjs`) |
| 3 | Storage delete policy | "Org members can delete CVs" lets **any** member (recruiter) delete **any** original file of the organization through the Storage API, bypassing the app's owner / HR-manager rule. | **Medium** | Fixed in a **proposal** (`20261222020000_...`), proven on PG17. Not applied |
| 4 | Legacy ranking surface | `get_candidates_ranked` and `search_talent_pool` were executable by `authenticated`; `submit_client_decision` by `anon`; `get_share_portal` returned stored scores / recommendations / decisions / raw source text to link holders. | **High** (live behaviour the product says it does not have) | Fixed in a **proposal** (`20261222000000_...`), 30 checks on PG17. Not applied |
| 5 | Share passcode | Plain-text storage and comparison; unlimited guessing; locked links revealed their title; payload carried share id, batch id, owner id and row ids; app codes had 48 bits. | **Medium** | New codes are 128-bit now (frontend, no database change). Hashing, throttling, expiry, revocation and minimal payload are in a **proposal** (`20261222010000_...`), 49 checks on PG17 incl. rollback. Not applied |
| 6 | Share link enumeration | A passcode-less link opens, an unknown code returns nothing: the existence of passcode-less links can be probed. High-entropy codes and per-client throttling (proposal) make probing impractical; the two cases cannot be made identical without breaking passcode-less links. | Low | Accepted, documented |
| 7 | Rate-limit race | The 30-per-minute limit in `b2b-evaluate-cv` counts claimed rows and is not atomic: parallel requests can pass it together. The new queue ceiling (2,000 pending + processing per organization) bounds the damage. | Low | Documented; fixing needs an atomic claim function (migration) |
| 8 | Other rate limits | `batch_evaluate`: 6 requests per 10 minutes per user and 50 documents each, body ≤ 768 KB. | n/a | Present, unchanged |
| 9 | Service role | The edge function uses the service role after authenticating the caller and scoping by organization. `consume_b2b_credit`, `add_b2b_credits` are service-role only; nothing calls `consume_b2b_credit`. Internal share functions are service-role only in the proposal. | n/a | Verified in code and bundle grants |
| 10 | SECURITY DEFINER | Every SECURITY DEFINER function in the bundle and in the proposals sets `search_path` (static test in `tests/b2b-remediation.test.mjs`). Production: run check 2 of the verification script. | n/a | Verified in repo; Production unverified |
| 11 | Injection | Application queries use the PostgREST builder with parameters. The few `.or(\`user_id.eq.${id}...\`)` filters interpolate the signed-in user's own UUID from the session, not free text. No raw SQL is built from input. | Low | No action |
| 12 | IDOR | Batch, candidate, share and decision tables are owner-only by row-level security (uploader); share visitors never read tables, only `get_share_portal`. Batch deletion adds `user_id = caller`. | n/a | Verified in bundle and tests |
| 13 | Sensitive logging | Deletion and compliance logs carry ids and outcome codes only (tested). Client console logs `[Auth Check]` print the signed-in user's own e-mail in their own browser; edge functions `notify-new-user`, `user-sync`, `email-webhook` log customer e-mail addresses to provider logs. No candidate data was found in any log statement. | Low | The e-mail logging is existing behaviour; recommend dropping addresses from those three logs |
| 14 | Legacy rows readable by their owner | `batch_evaluations` and `client_decisions` remain readable by the uploader through the REST API (owner-only policy) even though no screen shows them. | Low | Owner decision (see data-retention doc) |
| 15 | Extension | Content script is loaded on every site but inert; scans only on user message; host permission is broad. | Medium (perception and blast radius) | Reviewed, not narrowed; browser test plan written |
| 16 | `organization_members` gap | The app's delete rule needs an `organization_members` row. A user who is in an organization only through `profiles.org_id` cannot delete. | Low | Check 5 of the verification script counts them before adopting the storage proposal |

## 2. Order of adoption (owner, when ready; nothing is applied by these files)

1. Run `supabase/proposals/read-only/production_state_verification.sql` and `legacy_historical_data_inventory.sql`; read both.
2. Deploy the frontend of this release first (it already works with and without the database changes: new share codes, Close
   link button, throttled message, batch deletion). The share page keeps working against the old `get_share_portal`.
3. Apply `20261222000000_retire_legacy_candidate_decision_surface.sql`, then `20261222010000_share_link_security.sql`, then
   `20261222020000_document_deletion_authorization.sql`, each on a Supabase branch / staging copy first. Re-run the
   verification script after each and compare with its `expected_after_proposals` column.
4. Only after step 3 for share links: the backfill (section 6 of that file) is part of the file; once it has run, **do not
   roll back** the passcode column (the file's header says what to do instead).

## 3. Compatibility of existing share links

* Links with no passcode: unchanged.
* Links with a plain-text passcode: keep working with the same passcode before the backfill (compared as before) and after
  it (bcrypt). Visitors cannot tell the difference.
* Closed (`is_active = false`) links: still closed; they now also get `revoked_at` the next time they are toggled.
* Short codes made by older versions: still resolve (the length check allows 6 to 64 characters).
* Throttling can lock a legitimate visitor out for up to 15 minutes (per client) or an hour (per code under attack). The page
  says "Too many attempts. Please try again later."
* The public payload no longer contains `share_id`, `batch_id`, `owner_user_id`, per-person database ids, stored scores,
  decisions or stored source text. The page code never read them (`loadShareByCode` uses the candidates list and the title only).

## 4. What could not be verified without Production access

Actual grants on the legacy functions in Production; whether the Production storage policies match the migration file;
whether any user has a profile organization but no `organization_members` row; counts of legacy score / decision /
embedding rows; the client address header that Supabase forwards (the throttle uses `x-forwarded-for`; the per-code limit does
not depend on it, the per-client limit does). The two read-only scripts answer all but the last.

## 5. Addendum: re-review of the three proposals (consolidated pre-launch run, 2026-12-22)

Reviewed by reading `supabase/proposals/*.sql` again. The proposal tests were not re-run in that session; they are re-run in 5.1 below. Nothing was applied anywhere; no B2B price, credit meter,
entitlement or the 2,000-document limit was changed. The B2B model stays document evidence only.

| # | Observation | Risk | Missing test / action |
|---|---|---|---|
| R1 | `share_portal_check` takes the client key from the **first** entry of `x-forwarded-for`. A caller can send that header themselves, so the per-client limits (5 per pair, 20 per client) can be sidestepped by rotating the value. The per-code limit (50 failed attempts per hour) cannot be sidestepped. | Medium: passcode guessing is bounded by the per-code limit only; bcrypt cost 10 per wrong guess is also CPU work on the database | Test that a spoofed rotating header cannot exceed 50 failed attempts per code per hour. Prefer the last trusted hop of the header (Supabase appends the real address) before adopting. OWNER / ENGINEERING |
| R2 | The per-code limit lets an attacker lock a legitimate visitor out of a link for up to an hour. | Low (availability) | Documented; owner can accept or add a second factor |
| R3 | The failed-attempt count is read and then inserted (not atomic). A parallel burst can pass the `< 5` test together and exceed the limit by the burst size. | Low | No real-PostgreSQL concurrency test exists for the throttle; add one (as for the credit ledger) before adoption |
| R4 | `get_share_portal` becomes VOLATILE and writes on failure; `anon` can call it. Growth is bounded by the throttle and by the 2-day opportunistic cleanup (2% of unavailable calls). | Low | Add a retention job or a size check to the monitoring list |
| R5 | The share payload still carries each document's e-mail address, photo URL, location and summary as extracted from the document. The proposals remove scores, decisions, ids and raw text, but personal data in the documents stays visible to anyone with the link (and the passcode). | Medium (privacy, by design of a client-sharing feature) | Owner / legal decision: minimise fields or state it in the DPA and the sharing dialog |
| R6 | The deletion proposal needs an `organization_members` row; users who are members only through `profiles.org_id` lose file deletion in the app. | Low | The preflight query in the file counts them; run it first |
| R7 | The retirement proposal keeps the legacy rows (`candidate_evaluations`, `batch_evaluations`, `client_decisions`) and `service_role` keeps EXECUTE on the old functions. | Low | Retention / anonymisation is a separate owner and legal decision (see DATA_INVENTORY_AND_RETENTION.md) |
| R8 | Order matters: retirement, then share-link security (it redefines `get_share_portal` again), then deletion. Applying them out of order re-opens the retired payload. | Medium if mis-ordered | The adoption order in section 2 stands; add a post-apply check that `get_share_portal` returns no `evaluations` content |

Apply nothing to Production; each file needs a branch / staging rehearsal first (section 2).

### 5.1 Closure of R1, R3, R4, R5, R8 (execution run, 2026-12-22)

The proposals were fixed (not only described) and **all proposal tests were re-run on the local PostgreSQL 17 rig** (embedded-postgres, 127.0.0.1:54329, synthetic data, no `SUPABASE_*` variable set): `legacy-surface-retirement-test` 30/30, `share-link-security-test` 67/67 (was 50), `deletion-authorization-test` 19/19, `historical-inventory-test` 26/26, `stale-refund-concurrency-test` 69/69 (re-run 2026-12-23). Still nothing applied to any remote database; the B2B model and every price, credit and entitlement value are unchanged.

| # | Status | What changed in `supabase/proposals/20261222010000_share_link_security.sql` | Proof |
|---|---|---|---|
| R1 | Mitigated, residual documented | The client key still comes from the first `x-forwarded-for` entry (it cannot be verified from SQL which hop the platform appends, so it is not changed blindly: the last hop could be a shared proxy address and lock out everybody). The security control is the per-code limit, now proven under a rotating spoofed header; section 7b gives the owner a read-only query to check, after real traffic, that the client key neither collapses nor explodes. | 90 parallel wrong passcodes with 90 different spoofed headers log exactly 50 failures; the right passcode is refused afterwards; no call opens the link |
| R3 | Closed | `share_portal_check` takes two transaction advisory locks (code, then client; fixed order, no deadlock) before counting. | 36 parallel wrong passcodes from one client log exactly 5 failures; the same burst against a copy of the function without the locks logs more than 5 (the race is real and the test sees it); re-applying restores the exact limit |
| R4 | Closed in the proposal; scheduling is an owner step | New `share_access_attempts_prune(interval)` (service role only, minimum retention 2 hours, returns the number removed) plus size query 7c and an optional `pg_cron` line. | Prune keeps recent rows, removes old ones, refuses `1 hour` / NULL, refused for anon and authenticated |
| R5 | Closed (technical part) | `get_share_portal` no longer sends e-mail, photo, location, experience, education or work history; the share page renders none of them. The evidence report and extracted skills / summary remain. Whether the report itself may contain personal data stays in the DPA / legal review. | Document keys are exactly `full_name,id,n,raw_data,skills,summary,title`; the stored e-mail address is not in the payload |
| R8 | Closed | The retirement proposal now refuses to run once `share_access_attempts` exists (`ORDER:` error), so it can no longer undo the throttle by redefining `get_share_portal`. Section 7a is a read-only post-apply check. | Running the retirement proposal after the share-link proposal fails and `get_share_portal` stays the throttled version; check 7a returns true / true / true |

R2, R6 and R7 are unchanged (accepted risk, preflight query, owner / legal retention decision).

### 5.2 Log privacy (finding 13)

`notify-new-user`, `user-sync` and `email-webhook` no longer write the customer's e-mail address (or name) to the function logs; four browser `[Auth Check]` console lines no longer print the e-mail address. `tests/log-privacy.test.mjs` scans every single-line `console` call in `src`, `server`, `api` and `supabase/functions` and fails on an interpolated or printed e-mail address.

## 6. Production state checked on 2026-12-24

Checked from the encrypted logical schema dump taken that day, plus anonymous Production probes that recorded only status codes and object names. No row contents, passcodes, or keys were printed. No Production SQL was run.

Already in force on Production:

* Public share-link, shared-proposal, client-decision, batch-candidate, and workflow-event policies are owner-scoped. The earlier public read and anonymous insert policies are absent.
* `add_b2b_credits`, `consume_b2b_credit`, and `grant_org_admin` are granted to `service_role` only and reject an end-user caller.
* `get_org_members`, `remove_org_member`, `redeem_org_license`, `get_candidates_ranked`, and `search_talent_pool` require the caller to match `auth.uid()` or organization membership. An anonymous `get_org_members` call returned permission denied.
* Shared proposals are fetched through `get_shared_proposal`. A fake token returned no rows.

Still open on Production, and still only in the unapplied proposals:

* `get_share_portal` still returns owner id, candidate e-mail, `raw_data`, stored scores, and decisions to a caller who has the share code.
* `submit_client_decision` and `get_share_decisions` remain executable by `anon`. The write path resolves the share and checks the passcode.
* Share passcodes are stored and compared as entered. `passcode_hash`, expiry, and the attempt throttle are absent.
* Storage policy `Org members can delete CVs` still lets any organization member delete files in that organization's folder.

Apply nothing from this note. The proposal order in section 2 remains the required Production change, after a staging rehearsal and an explicit owner apply.
