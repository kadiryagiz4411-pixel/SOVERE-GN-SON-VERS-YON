# Production database release runbook

Nothing in this folder has been applied to any database. The repository does not know the schema state of the
Production Supabase project (`tgexkepjmxydhmahhcnd`), so **the bundle must be rehearsed on a clone of Production
before it is applied to Production**.

| File | What it is |
| --- | --- |
| `manifest.json` | Ordered steps S0-S14, what each does, when it can be skipped, owner decisions. Source of truth. |
| `production-bundle.sql` | Generated from the manifest. S0-S14 concatenated, with a sha256 per step. |
| `production-bundle-held-for-owner.sql` | Empty. H1 (revoke every AppSumo holder) is superseded by S12 and kept under `migration-drafts/superseded/`; it is in no bundle. |
| `appsumo-inventory.sql` | Read-only counts of AppSumo codes, redeemed codes, flagged profiles. Run it before S12. |
| `preflight.sql` | Read-only. Shows what Production already has, so skippable steps can be identified. |
| `postcheck.sql` | Read-only. Every row must be `true` after the bundle is applied. |
| `baseline-requirements.sql` | Read-only. Which baseline objects S0 requires (hard), creates when missing, or adds. Run it before the rehearsal. |
| `s3-constraint-diagnostics.sql` | Read-only. Constraint definitions and the existing values that would violate the CHECK sets S3 installs (labels and counts only). |
| `credit-reconciliation.sql` | Read-only, run after S14. Accounts whose balance is not explained by their credit history (ids and numbers only) and the manual correction procedure (`credit_admin_adjust`, one account at a time, never a batch update). |

Regenerate after any migration change: `npm run build:migration-bundle` (the test suite fails when the committed bundle is stale).

## What was verified, and what was not

| Check | Result |
| --- | --- |
| Bundle applies on the baseline (repo migrations older than `20261218`) **with synthetic existing rows**, on real PostgreSQL 17 | PASS (`isolated-db/real-postgres/release-rehearsal.mjs`, 68/68) |
| Concurrency (12 parallel reserves, same request id, commit-vs-refund race, parallel fulfilment and out-of-order webhooks) on real PostgreSQL | PASS |
| Permission matrix and RLS audit over the whole public schema | PASS (open INSERT policies: `leads`, `workflow_events`; anon reads: `credit_packages`, `b2b_credit_packages`, `reviews`; all by design) |
| Bundle re-applies cleanly a second time (idempotent) | PASS |
| `postcheck.sql` is all-true after the bundle | PASS (35 checks) |
| Each draft's behaviour tests on real PostgreSQL (ledger 39, Paddle state 61, B2B attacks 37, canceled, hardening 37) | PASS |
| Bundle applied to a **real Production clone** | **NOT DONE. Required.** The rehearsals above use the repository baseline, not Production's actual schema. |
| Production schema baseline | **UNKNOWN.** Run `preflight.sql`. |

## S0: Production baseline catch-up (new, runs first)

S1-S13 were written against the Sandbox schema. A static analysis (`scripts/analyzeMigrationBaseline.mjs`, no database) found
objects they read or alter that an older Production baseline may lack: `profiles.paddle_customer_id`, `paddle_subscription_id`,
`byok_unlocked` (S10), the batch / share-link / client-decision tables and `proposals.share_token` (S11), and the functions
`expire_stale_b2b_trials()` / `purge_expired_job_cache()` that S9 grants on. S0 adds exactly those, idempotently, with owner-only
RLS. S1-S13 are unchanged. S0 never deletes or rewrites data, and it aborts the whole single transaction first, with names and
counts only, when (a) the B2B / organisation tables, `has_role` or pgvector are missing, or (b) existing values would violate the
CHECK constraints S3 installs. Details and the exact dependency map: the header of
`supabase/migration-drafts/20261218060000_production_baseline_catchup.sql`.

## Procedure

### 0. Read-only inspection of Production (before anything else)

`preflight.sql` forces a read-only session and prints names and counts only. Run it with a database role that has **read-only
rights**, from your own shell (the connection string stays with you; never paste it into a chat or a file):

1. Confirm the target: the host in the connection string must contain `tgexkepjmxydhmahhcnd` and must not contain the Sandbox ref `wnhbcljjbsmdjyyrhljd`.
2. `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/preflight.sql > preflight-production.txt`
3. `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/appsumo-inventory.sql > appsumo-inventory-production.txt`
   `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/baseline-requirements.sql > baseline-requirements-production.txt` (section A must be all `true`; otherwise S0 will abort by design) and `psql ... -f supabase/production-release/s3-constraint-diagnostics.sql` (section 3 must be empty).
4. Sections 1 and 12 show which of S1-S12 are already applied (S13 is new: it is not in the preflight lists, so a missing S13 there is expected); sections 13-16 are the schema, index, grant and policy facts to compare with the bundle.
   Both output files contain counts and object names only, no e-mail address, name or code value.

### 1. Rehearsal (no Production data is changed)

1. In the Supabase dashboard create a **branch from Production** or restore the latest Production backup into a new
   scratch project. Never rehearse on Production itself and never on the Sandbox project.
2. Take its connection string (`REHEARSAL_DB_URL`). Confirm the host is the scratch project, not `tgexkepjmxydhmahhcnd`.
3. `psql "$REHEARSAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/preflight.sql > preflight-before.txt`
4. Read `preflight-before.txt`:
   * Section 6 must show `0` duplicated Paddle ids (S10 aborts otherwise; resolve duplicates by hand, never by script).
   * Section 5 shows the CHECK constraints S3 relaxes. If they already accept `standard`, `pro`, `elite`, `single_pass`, `trialing`, `past_due`, S3 can be dropped from the manifest.
   * Section 9 must show `false / false`. If `true`, S2 is mandatory.
   * Steps whose `skipWhen` condition is met may be removed from `manifest.json`; then `npm run build:migration-bundle`.
5. `psql "$REHEARSAL_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f supabase/production-release/production-bundle.sql`
6. `psql "$REHEARSAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/postcheck.sql` - every row `true`.
7. Point a **Preview** deployment at the scratch project and run the smoke list below.
8. Load-test the credit ledger concurrently (two parallel AI calls at 1 credit left must charge once). PGlite could not do this.

### 2. Production apply (only after the rehearsal passed and the owner approves)

1. Take a backup (Dashboard -> Database -> Backups; confirm a fresh one exists). Record the time.
2. Choose a low-traffic window. S11 and the frontend in this release must go live together: **old frontend bundles read the share tables directly and stop working for anonymous visitors once S11 is applied.** Order: deploy the new frontend (it works before and after S11 for owners; the share pages need S11), then apply the bundle immediately.
3. `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/preflight.sql > preflight-production-before.txt` and compare with the rehearsal.
4. `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f supabase/production-release/production-bundle.sql`
   (`--single-transaction`: any error rolls everything back.)
5. `psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/postcheck.sql` - every row `true`.
6. Run the smoke list.

### Smoke list (after the apply, on the target)

* Anonymous: open a share link -> locked page shows only the title; wrong passcode refused; correct passcode shows candidates; approve / reject saves.
* Anonymous: `GET /rest/v1/share_links`, `/client_decisions`, `/batch_candidates`, `/proposals?share_token=not.is.null` return `[]`.
* Signed-in user: `PATCH /rest/v1/profiles` with `plan_type`, `role`, `is_admin` is rejected.
* Paddle (Live, after owner approval): one real low-value Single Pass purchase -> webhook -> `billing_events` row -> `single_pass_credits = 1`; one AI action consumes it; a refund removes it.
* One AI action as a signed-in user charges exactly once; a forced model failure refunds it.

## Rollback

* Nothing is dropped, so there is no data to restore for S1-S9 and S11. Every step is `CREATE OR REPLACE` / `IF NOT EXISTS`.
* If the single-transaction apply fails, the database is unchanged.
* After a successful apply that has to be undone: S11 is undone by restoring the previous policies from the Production backup taken in step 1 (the original policies are in `20261010_sovereign_core.sql`); the frontend in this release stops working for share links until the new RPCs exist, so roll the frontend back with the database. Billing RPC changes are rolled back by re-applying the previous function bodies from the Production backup, not by hand.
* S10 sets `profiles.app_paused = true` for accounts that are paused today. To revert it, record `SELECT id FROM profiles WHERE app_paused` before the apply and restore from that list. Accounts are never auto-resumed by the application.

## Owner decisions that change the bundle

| Id | Decision | Default in this release |
| --- | --- | --- |
| S7 | Grace period for `past_due` | **Decided 2026-12-20: 7 days.** Paid access is kept for 7 days from `profiles.past_due_since`, then lapses; canceled / unpaid / expired lapse at once. The monthly refill is never minted while `past_due`. One rule in SQL and three TypeScript copies. |
| S12 / H1 | AppSumo lifetime holders | **Decided 2026-12-20: close new redemption, keep every legitimate holder, revoke nobody.** S12 is in the bundle; H1 is superseded. Holders are those with a redeemed code; flagged profiles without a code keep their data but get no lifetime rights until the owner reviews them. |
