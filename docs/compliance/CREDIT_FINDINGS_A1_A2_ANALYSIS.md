# Credit findings A1 and A2 — analysis only (2026-12-22)

No balance was changed, no migration or cron was created, no SQL was run against any database. Everything below is read from the repository; items about the live Production database are marked **UNVERIFIED** because they were not queried.

## A1. Free accounts: welcome credits and monthly credits, code versus Production

Two separate behaviours, reported separately.

### A1.1 The 100 welcome credits

| | Code (what a new account gets) | Production |
|---|---|---|
| Source | `handle_new_user` in step S14 of `supabase/production-release/production-bundle.sql:5227-5283`: `credits_balance`, `remaining_credits`, `credits_remaining` = 100, plan `FREE`, `free_proposals_left` = 1, `free_cvs_left` = 1, one `signup_bonus` ledger row of 100 | **UNVERIFIED that S14 is applied.** The release bundle is a draft until the owner applies it (`docs/PRODUCTION_RELEASE.md` section 14; `docs/PRODUCTION_LAUNCH_CHECKLIST.md` section 4 conditions) |
| Defect fixed by S14 | the older trigger wrote 100 into `credits_balance` and the history, but `remaining_credits` (the spendable column) kept its column default **50** (`production-bundle.sql:111`, comment at 5221-5226). Until S14 is applied a new account is shown 100 and can spend 50 | existing accounts are never touched by S14 (`PRODUCTION_RELEASE.md:229`) |
| Public text | no public page states the 100. Pricing/FAQ say "first proposal and first CV free" and "2 free generations to start" (`src/components/landing/StatsCounterSection.tsx:14`) | n/a |

What 100 credits buy: the first proposal and first CV use the free allowance, not credits (`aiGate.ts:277`, `freeAllowanceKind`; reserve order free -> monthly -> pass, `20261220090000_ai_action_credit_ledger.sql:126-174`), then 100 credits = 5 generations of 20.

### A1.2 The 50 monthly credits

* `monthly_credit_limit` defaults to **50** (`production-bundle.sql:111`) and `credit_reset_date` defaults to **now() + 30 days** (line 113).
* `reset_monthly_credits_if_due` (final definition `production-bundle.sql:2660-2763`; same logic in `supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql:290-391`) runs when the profile is read or an AI action is reserved (`src/lib/profileQuery.ts:77`, `server/extension/me.ts:85`, ledger draft line 99). For a Free account (monthly period, status active, limit 50) once the date has passed it sets the balance to **exactly 50** (`v_new_balance := v_limit`, lines 2746-2750) and moves the date one month ahead.
* Consequence in code: a Free account's unspent welcome credits are **replaced** by 50 at its first reset (balance above 50 is lost, balance below 50 is raised to 50). Free monthly refill is therefore "50 per month, no roll-over", and the 100 welcome credits are effectively valid for the first 30 days.
* This is not stated anywhere publicly. Terms/pricing describe monthly credits only for paid plans.

### A1.3 Production state that contradicts the code (owner-supplied, not re-queried)

`docs/PRODUCTION_LAUNCH_CHECKLIST.md:97-108` (status UNRESOLVED): two FREE profiles hold `remaining_credits` 400 (`credits_balance` 0, one with `credits_remaining` 100). Nothing in the repository produces 400 for a Free plan (signup gives 100/100/100, reset gives 50). Their origin must come from credit history.

**Risk that follows from the code (not previously stated):** because the reset sets the balance to the plan limit, those two profiles will be reduced from 400 to 50 the next time their `credit_reset_date` has passed and any reset call runs. That would be an automatic, silent change of a balance. It is not touched here. Decision needed from the owner before the bundle is applied or the date passes: leave, document and honour (for example raise their `monthly_credit_limit` by an explicit approved update), or accept the reduction.

### A1 recommendations (nothing implemented)

1. Do not change any balance and do not create a reset migration (as instructed).
2. Run the existing read-only `supabase/production-release/credit-discrepancy-readonly.sql` and `credit_ledger_reconciliation()` (after S14) to see their `credit_transactions` and `credit_reset_date`, then decide per account.
3. Decide whether Free should be described publicly (100 welcome credits valid for the first month, then 50 per month, no roll-over) or the behaviour changed; today the public text is silent, which is the safe state for Paddle review.
4. Paddle descriptions are about paid plans only and do not mention Free credits; no description change is needed for A1.

## A2. Automatic refund of stale reservations (`ai_action_refund_stale`)

### A2.1 What exists

* `ai_action_refund_stale(older_than_minutes default 15)` (`20261220090000_ai_action_credit_ledger.sql:271-300`; same in the bundle at `production-bundle.sql:3040`): operator/service-role only, rejects under 5 minutes, takes up to 500 oldest `reserved` rows older than the age, calls `ai_action_settle(..., 'refund')` for each, returns a counter. **Nothing schedules it** (`grep` finds no `cron.schedule` for it; the comment at line 270 says "schedule it only after the migration is approved").
* Why rows go stale: `aiGate.finish` only logs when settle fails (`server/_lib/aiGate.ts:320-321`), and the platform can kill a function before `finish` runs. `HANDLER_DEADLINE_MS = 52_000` (line 354) makes a timeout refund immediately, so stale rows come only from a failed settle RPC or a killed process.
* Whether these functions exist in Production is **UNVERIFIED** (they are in S8 of the bundle; `production-schema-check.sql:322,400` checks them).

### A2.2 Safety re-check of the function

| Concern | Result |
|---|---|
| Double refund | Not possible. `ai_action_settle` locks the profile, then the ledger row `FOR UPDATE`, and returns `noop` when the status is not `reserved` (lines 207-222). Two overlapping sweeps, or a sweep racing a normal refund, serialize on the profile lock; the second sees `refunded` and does nothing |
| Refund after a late success | A request still running after the age threshold would be refunded and then its `commit` is a no-op: the user would get the result and the credit back. With a 52 s handler deadline and a threshold of 15+ minutes this needs a stuck platform retry; the cost is one generation, not user harm. Keep the threshold far above 60 s |
| Amount | refunds exactly `ledger.amount` for the original `source` (free allowance, monthly credits, or pass) |
| Cap/reset interaction | a monthly refund adds the amount to the current balance without a cap (lines 242-251). If a monthly reset ran between reserve and refund, the balance can exceed the plan limit by at most 20; an annual cap of 2x can be exceeded by at most 20. Minor, bounded |
| Failure mode | one exception inside the loop rolls back the whole sweep (no per-row `BEGIN ... EXCEPTION`), and the returned counter counts `noop` rows too |
| Authorization | `billing_request_is_end_user()` is false for the job owner role (no JWT role), so a database-side scheduled job passes; browser roles cannot execute the function (`REVOKE ... FROM PUBLIC, anon, authenticated`) |

### A2.3 Mechanism options (none created)

1. **`pg_cron` in Supabase (recommended):** one job every 10 minutes running `SELECT public.ai_action_refund_stale(30)`. No network hop, no secret, runs as the database owner, the extension is available on Supabase, and the run history is in `cron.job_run_details`. Requires the owner to enable the extension and approve a migration; it must be added to `supabase/migration-drafts` manifest tests or kept in `supabase/proposals/` until approved.
2. Vercel Cron calling an authenticated route that calls the RPC with the service role: the Hobby plan only allows daily crons, the deployment is already one function (`api/index.ts`), and it needs a cron secret. Weaker.
3. Supabase scheduled Edge Function: more moving parts than option 1 for the same effect.

### A2.4 Conditions before scheduling

* Prove on the isolated real-PostgreSQL rig (`supabase/migration-drafts/isolated-db/real-postgres/ledger-test.mjs`, which already asserts the 5-minute floor) a concurrency case: stale row + simultaneous settle, and two overlapping sweeps. (Not run in this session: PGlite is not installed and no isolated server was started.)
* Use a threshold of at least 30 minutes, an interval of 10 minutes, and consider a per-row exception block so one bad row cannot roll back the sweep.
* Monitoring: a read-only check `count(*) where status = 'reserved' and created_at < now() - interval '30 minutes'` that must be 0 after a sweep; alert on non-zero or on a failed `cron.job_run_details` row. Log only counts, never user identifiers.
* Production data first: count current `reserved` rows older than 15 minutes (read-only) before the first scheduled run so that the first sweep is not a surprise.

## Update 2026-12-22 (consolidated pre-launch run)

### A1, separated as requested (analysis only; no balance touched, no reset triggered, no Production query)

| Question | Answer | Status |
|---|---|---|
| Welcome credit | New account: 100 in all three columns plus `free_proposals_left = 1`, `free_cvs_left = 1` (S14 `handle_new_user`) | CODE-REVIEW ONLY; PRODUCTION UNVERIFIED |
| Monthly Free credit | Limit 50; a reset sets the balance to exactly 50 and moves the date one month ahead (monthly accounts: balance := limit, no roll-over) | CODE-REVIEW ONLY |
| First free generations | The first proposal and first CV use the free allowance, not credits; then credits at 20 each | CODE-REVIEW ONLY |
| If S14 is **not** applied in Production | The older trigger writes 100 to `credits_balance` and the history but leaves `remaining_credits` at its default 50: a new account is shown 100 and can spend only 50 | CODE-REVIEW ONLY; PRODUCTION UNVERIFIED (existing accounts are never changed by S14) |
| Why the 400-credit pair is unexplained | No code path yields 400 for a Free plan (signup 100, reset 50). The credit history (`credit_transactions`) is the only evidence that can explain it | OWNER INPUT REQUIRED |
| First-reset loss risk | Those two profiles fall from 400 to 50 the first time their `credit_reset_date` has passed and any reset call runs (profile read or AI reservation). Silent and automatic | CODE-REVIEW ONLY; PRODUCTION UNVERIFIED (their reset dates are unknown) |

Required read-only queries (all single SELECTs, no identifiers printed; run one at a time in the Production SQL editor **only after the owner decides to**; nothing was run here):

1. `supabase/production-release/credit-discrepancy-readonly.sql`, in the order Q0, Q0b, Q1, Q2, Q3 (Q4, Q5 are context): which functions and triggers exist, the credit history of the two accounts, their `monthly_credit_limit` and `credit_reset_date`.
2. `supabase/production-release/credit-reconciliation.sql` / `credit_ledger_reconciliation()` after S14: which accounts disagree with their history.
3. For the first-reset risk specifically: Q1 must show each account's `credit_reset_date`; a date in the past means the next reset call reduces the balance.

Decision for the owner (not implemented): leave and honour the 400 (an explicit approved update of `monthly_credit_limit`), or accept the reduction to 50.

### A2, verified on a real PostgreSQL 17 (LOCAL POSTGRES VERIFIED; PRODUCTION UNVERIFIED)

`supabase/migration-drafts/isolated-db/real-postgres/stale-refund-concurrency-test.mjs` (new): 42 checks over 12 scenarios, all passed on 2026-12-22 on the local embedded PostgreSQL 17 (127.0.0.1:54329, synthetic `@test.invalid` users; no Supabase variable was set and the port was free before the rig started). The two existing baselines passed first on the same rig (`ledger-test.mjs` 39/39, `credit-ledger-concurrency-test.mjs` 15/15).

Scenarios: stale monthly / free / Single Pass reservation refunded once to the right counter; fresh reservation untouched; 12 parallel sweeps, no double refund; sweep racing a late commit or refund of the same reservation (6 rounds, one final state each, balance equals 100 minus 20 per committed, history equals balance); sweep racing new spends on the same account; committed and refunded rows untouched and a second sweep a no-op; threshold below 5 minutes or NULL rejected, anon and authenticated refused, end-user JWT refused through `service_role`, superuser without claims (the way `pg_cron` runs) allowed; batch limit 500 holds and repeated runs finish; orphan row (profile missing) does not break the sweep; a sweep waits for a profile lock and does not deadlock; reconciliation reports no inconsistent account and no balance went negative.

**Hardening (execution run, same day).** Findings (1) the returned count was the number of rows attempted, (2) an orphan reservation (profile gone) used one of the 500 slots on every run and could starve real refunds, and (3a) one failing row aborted the whole sweep, were fixed in `supabase/proposals/20261222025000_harden_ai_action_refund_stale.sql` (same name, signature and privileges; counts real refunds, ignores orphans, isolates a failing row with its own sub-transaction and a SQLSTATE-only warning). `stale-refund-concurrency-test.mjs` now first proves the three defects on the production-bundle function (509 orphans older than a real stale reservation prevent its refund; a poisoned row blocks a healthy refund; the count says 2 for 1 refund), applies the hardened function, and re-proves everything: **69 checks, all passed** on 2026-12-23 on the local PostgreSQL 17 rig (the count includes the `ai_action_settle` return-value contract and a one-fix-at-a-time check: removing only the orphan filter brings back the starvation, removing only the per-row isolation brings back the aborted sweep, and the full proposal clears both; 12 parallel sweeps, racing commits and spends, the 500-row limit, lock waiting and reconciliation are unchanged). The `pg_cron` proposal now lists the hardened function as a prerequisite and checks for it (step 0d). Still not applied anywhere; scheduling and applying remain owner steps. Remaining finding: (3) a reservation refunded by the sweep and then committed late would give one free generation (bounded by the 30-minute threshold). Not verified: `pg_cron` itself (not in the local engine) and anything on Production.

Draft only (not applied, not a migration): `supabase/proposals/20261222030000_schedule_ai_action_refund_stale.sql` (schedule every 10 minutes with a 30-minute threshold, idempotency / lock / privilege notes, rollback `cron.unschedule`, monitoring queries). OWNER INPUT REQUIRED to enable `pg_cron` and to apply it.
