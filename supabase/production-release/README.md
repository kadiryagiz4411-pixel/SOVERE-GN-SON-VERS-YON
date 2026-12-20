# Production database release runbook

Nothing in this folder has been applied to any database. The repository does not know the schema state of the
Production Supabase project (`tgexkepjmxydhmahhcnd`), so **the bundle must be rehearsed on a clone of Production
before it is applied to Production**.

| File | What it is |
| --- | --- |
| `manifest.json` | Ordered steps S1-S11, what each does, when it can be skipped, owner decisions. Source of truth. |
| `production-bundle.sql` | Generated from the manifest. S1-S11 concatenated, with a sha256 per step. |
| `production-bundle-held-for-owner.sql` | H1 (`20261220130000_appsumo_deactivation.sql`). Not applied without explicit owner sign-off. |
| `preflight.sql` | Read-only. Shows what Production already has, so skippable steps can be identified. |
| `postcheck.sql` | Read-only. Every row must be `true` after the bundle is applied. |

Regenerate after any migration change: `npm run build:migration-bundle` (the test suite fails when the committed bundle is stale).

## What was verified, and what was not

| Check | Result |
| --- | --- |
| Bundle applies on a clean baseline (repo migrations older than `20261218`) in PGlite | PASS (`isolated-db/bundle-test.mjs`) |
| Bundle re-applies cleanly a second time (idempotent) | PASS |
| `postcheck.sql` is all-true after the bundle, and mostly false before it | PASS (26 checks; 20 of 26 fail on the bare baseline) |
| Each draft's behaviour tests (ledger, Paddle state, B2B attacks, canceled, hardening: 37 checks) | PASS |
| Bundle applied to a **real Production clone** | **NOT DONE. Required.** PGlite is a single connection: row-lock concurrency is not exercised. |
| Production schema baseline | **UNKNOWN.** Run `preflight.sql`. |

## Procedure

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
| S7 | Grace period for `past_due` | None (lapsed immediately; keeps balance, no monthly credits). Change in `billing_subscription_is_lapsed` AND the TypeScript copies. |
| H1 | AppSumo lifetime holders | Held (not in the main bundle). The lifetime entitlement stays as the Production database has it until the owner decides. |
