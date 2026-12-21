# Production schema check: how to run it and how to read it

File: `supabase/production-release/production-schema-check.sql` (generated, 55 KB, one `SELECT`).
It replaces the Production clone: it compares what Production has with what the application and the migrations S0-S14 + H2 need.

## Run it (Production project, nothing else)

1. Supabase Dashboard -> **Production** project (`tgexkepjmxydhmahhcnd`; check the ref in the browser URL) -> **SQL Editor** -> New query.
2. Open the `.sql` file, copy **all** of it, paste, **Run**. It takes a few seconds.
3. Send me (or keep) the result table (`section | item | status | detail`). Use "Download CSV" or paste the rows. It contains object names, step labels and counts only.

Safety: one `SELECT` over system catalogs, the migration-history table and a few `count(*)`. No write statement, no transaction control, no migration is executed,
nothing is printed from user, auth, billing, credit or organization rows (function bodies are only compared by hash, never shown). The SQL Editor may show a
"destructive query" prompt because some policy names contain ordinary words such as "update"; the statement is a `SELECT`, confirm it.
Verified on real PostgreSQL 17 inside a `READ ONLY` transaction on five schema states (`schema-check-test.mjs`, 17 checks) and by a static test in `npm test`.

## Reading the result

| Section | Meaning |
| --- | --- |
| `00 VERDICT` | **YES** = every checked object exists as the release expects, no migration needed. **NO - ...** = see the next sections. |
| `01 ENVIRONMENT` | PostgreSQL version, extension `vector` (S0 aborts without it), Supabase roles. "read-only: off" is normal in the editor. |
| `02 STEP <id>` | One row per step. `PRESENT` all objects found. `PARTIAL` some missing. `ABSENT` none found (not applied). `PREREQ` = S0 hard prerequisites; `BASE` = baseline tables/columns/functions the app uses. Also says whether the step's version is in the migration history (`yes/no`; S0, S7-S14 and H2 are applied by the bundle, which writes no history row, so `no` there proves nothing). |
| `03 NOT OK (<step>)` | Every object that is not as expected, with `MISSING`, `INCOMPATIBLE` (a column has another type) or `DIFFERENT` (a function body, policy or constraint is another version: the step or a later change is not applied), and the step that creates it. |
| `04 APPLICATION NEEDS` | Tables and functions the current code calls that Production lacks, with the step that supplies them. |
| `05 HISTORY` | `supabase_migrations.schema_migrations` rows with version >= 20261001 (names only). |
| `06 DATA (counts only)` | Counts that decide whether a step would abort: duplicated Paddle ids (S10), duplicated signup bonuses (S14), credit-column disagreement (S6), organisations without administrator and legacy B2B members (H2). `not applicable` = table or column missing. |

Function-privilege differences (`fn_priv`) matter most: they show whether `anon`/`authenticated` can still call credit, billing and organisation functions that S1, S5, S9 and H2 lock down.

## Decision rules (no clone needed)

| Result | Deploy the new code without migrations? |
| --- | --- |
| `00` = YES | **Yes.** Production already has the whole release schema. |
| `00` = NO, `04` is empty, no `INCOMPATIBLE`, `PREREQ` present | **Technically yes, not recommended.** Every table and function the code calls exists, but `DIFFERENT` rows mean older credit/billing/security function versions are still live. Decide step by step from `02`/`03`. |
| `04` has rows | **No.** Those tables/functions are called by the new code and do not exist. The step named on each row is the minimal migration; it must be rehearsed and approved first, never applied blindly. |
| `PREREQ`/`BASE` rows missing, or `vector` missing | **No, stop.** Baseline gap: S0 aborts by design. A person must decide how to close the gap. |
| any `INCOMPATIBLE` | **No.** A column has another type than the code and migrations expect. |

Before any step that `06` flags (S10 duplicates, S14 duplicates), resolve those rows by hand: nothing here changes data.

## Limits (honest)

* Expectations were produced by replaying the repository baseline and S0-S14 + H2 on a local PostgreSQL 17, so they describe *this repository's* schema. A Production database built differently
  can show `DIFFERENT` for constraints or policies that are functionally equal (PostgreSQL deparses expressions slightly differently across versions); judge `DIFFERENT` by name, not by count.
  `MISSING`, `INCOMPATIBLE` and `04` rows are not affected by that.
* Row-level data, Auth settings, storage objects, Edge Functions, cron jobs and secrets are outside its scope.
* It checks that objects exist and have the expected shape; it cannot prove behaviour (that is what the PostgreSQL 17 behaviour tests prove, on synthetic data).
* Also read-only and available separately: `preflight.sql`, `baseline-requirements.sql`, `s3-constraint-diagnostics.sql` (CHECK-value violations S3 would hit), `appsumo-inventory.sql`.
