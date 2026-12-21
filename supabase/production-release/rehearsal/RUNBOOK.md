# Production-clone rehearsal runbook (S0-S14 + H2)

Status: **prepared, not executed.** Nothing here has been run against Production, the existing Sandbox or any clone.
Every command below is for **you** to run from **your** shell. Connection strings stay in your shell
(`$env:REHEARSAL_DB_URL`); never paste them into a chat, a file or a commit.

Refs: Production `tgexkepjmxydhmahhcnd`. Existing Sandbox (`sovereign-paddle-sandbox`) `wnhbcljjbsmdjyyrhljd`.
The clone ref is a **third** ref that exists only after step 2.

## 1. Is the existing Sandbox a valid clone? **NO** (its content is UNKNOWN)

* It was created as a Paddle sandbox, not by restoring Production. `supabase/.temp/linked-project.json` (git-ignored) says so by name.
* The repository does not know its schema or data. S0-S14 and H2 are not confirmed applied there; the release README states S1-S13
  were written against *its* schema while Production may be older, which is exactly why a clone is needed.
* Even if its schema looked identical it would not carry Production's row shapes, duplicates, legacy plans or balances, which are
  what S0, S3, S10, S12, S14 and H2 abort on or depend on.
* Using it would also hide the real baseline gap (S0) and make a "PASS" meaningless.

**A separate clone is required.** Keep the Sandbox for Paddle sandbox work only.

## 2. How to create the clone (Supabase "Restore to a new project")

Source: https://supabase.com/docs/guides/platform/clone-project (page dated Nov 23 2026; re-read it before you start, it is Beta).

| Method | Verdict |
| --- | --- |
| **Dashboard -> Production project -> Database -> Backups -> "Restore to a new project"** | **Use this.** Copies schema, all data, roles, `auth.users` (hashed passwords), the encryption root key (Vault stays readable), compute size, disk, SSL enforcement and **network restrictions**. Same region as the source. |
| Supabase branching | **Not a clone.** A branch is built from the repository migrations and carries no Production data. The old README step "create a branch from Production" was wrong and has been replaced. |
| `supabase db dump` + `psql` restore | Fallback only (inspect cron/webhook objects before anything runs; does not carry the encryption root key). Needs a read-only Production connection and the owner's approval. |

Preconditions you must confirm in the dashboard (the repository cannot see them: **UNKNOWN**):

1. The organisation is on a **paid plan** and the Production project has **physical backups enabled** (the feature is unavailable otherwise).
2. A recent backup exists, or PITR is enabled and you pick a time. Write the backup time down: it is the clone's data time.
3. You accept the **monthly cost** shown before the restore (the clone mirrors Production's compute and disk).
4. A project created by a restore **cannot itself be used as a clone source**. If you destroy the rehearsal (or want a second attempt on pristine data) you restore from Production again. Plan for that.
5. Extensions come with the binary restore. `vector` must be installed for S0 (it is a hard requirement). `clone-preflight.sql` section 2 shows it.

What the restore does **not** carry (so a Preview deployment or Edge Function test against the clone will not work as-is):
storage objects (metadata only), Edge Functions (`manage-subscription` is absent), Auth settings and API keys, Realtime/database settings,
integrations and project add-ons. The database rehearsal does not need any of them.

Dangers specific to a binary restore:

* **`pg_cron` / `pg_net` / database-webhook jobs start running as soon as the restore ends** and cannot be paused beforehand.
  Run step 6 (`ClonePreflight`) immediately and read section 10. A job that calls an outside URL (calls_http = true) must be
  deactivated **on the clone** by the owner (`SELECT cron.alter_job(<jobid>, active := false);`) before anything else.
* The clone contains **real personal data** (users, e-mails, CVs). Treat it as Production: restrict dashboard access, never
  point an Auth e-mail flow, the live Paddle account or the live webhook at it, delete it when the rehearsal ends.
* The clone inherits Production's network restrictions. If your IP cannot connect, the **owner** adds it in the clone's settings.

Stop here until the owner has created the clone. Then record `CLONE_REF` (Dashboard -> clone project -> Settings -> General -> Reference ID) and
create a database password for it. Connection string: Dashboard -> Connect -> **Session pooler** (IPv4) or Direct.

## 3. One-time workstation setup (PowerShell)

```powershell
# PostgreSQL 17 client tools must be on PATH (psql). Not installed on this machine today.
psql --version          # expect 17.x; fix PATH or install the EDB command line tools if this fails

cd "C:\Users\ACER\Downloads\SOVEREİGN SON VERSİYON\sovereign-ai-paddle-sandbox-preview"
$CloneRef = '<20-character clone ref>'      # NOT tgexkepjmxydhmahhcnd, NOT wnhbcljjbsmdjyyrhljd
$env:REHEARSAL_DB_URL = Read-Host 'Clone connection string (postgresql://postgres.<ref>:<url-encoded password>@<host>:5432/postgres?sslmode=require)'
Set-Alias rh .\supabase\production-release\rehearsal\rehearsal.ps1
```

Do not use `supabase link`, `supabase db push`, `supabase migration up`, `supabase db reset` for this release: the local CLI link points at
the Sandbox while `supabase/config.toml` names Production, and `db push` would apply S1-S6 one by one without S0.

## 4. Project-ref and database-identity verification (before ANY write)

A Postgres database does not know its own Supabase ref. The ref is only in the connection host (`db.<ref>.supabase.co`) or in the pooler user name
(`postgres.<ref>`). So identity is established in four independent ways; all must agree:

1. **Dashboard**: the project you restored shows Reference ID = `$CloneRef`, and it is not one of the two forbidden refs.
2. **URL guard** (no connection is made):
   ```powershell
   rh -Step Validate -CloneRef $CloneRef       # exit 0 only if the host/user contain the clone ref and neither forbidden ref
   ```
   It refuses (exit 2): Production ref, Sandbox ref, a URL without the clone ref, a malformed URL. The password is never printed.
3. **Read-only identity query** (the first connection):
   ```powershell
   rh -Step Identity -CloneRef $CloneRef       # database, role, server_version, auth_users, profiles, extensions, has_clone_marker
   ```
   Expected before marking: `has_clone_marker = false`. `auth_users` / `profiles` should be of the order of Production's counts at the backup time.
4. **Fingerprint comparison**: `clone-preflight.sql` section 6 prints a schema fingerprint (md5 of public columns, policy, trigger, function,
   index counts). Run the same file once on Production **only with the owner's approval and a read-only role**; the fingerprints must be identical
   unless the schema changed after the backup. A mismatch means "not a clone of the current Production" - stop and find out why.

5. **Clone marker** (the only write that precedes the migrations, clone only):
   ```powershell
   rh -Step MarkClone -CloneRef $CloneRef -ConfirmWrite $CloneRef
   ```
   It creates `sov_rehearsal.clone_marker(project_ref)`. Every write step then starts with `write-guard.sql`, which **aborts the whole transaction**
   if the marker table is missing, its ref differs from `:clone_ref`, or it has more than one row. Production has no marker, so a migration
   aimed at Production by mistake dies before it changes anything. (The marker proves "a person declared this database the clone"; it does not
   replace the URL guard, which is why both exist.)

## 5. Read-only preflight on the clone (before any migration)

```powershell
rh -Step ClonePreflight       -CloneRef $CloneRef   # identity, roles, extensions, migration history, S0 hard requirements, which release objects already exist, schema fingerprint, row counts, data conditions, external jobs
rh -Step BaselineRequirements -CloneRef $CloneRef   # section A must be all true, otherwise S0 aborts BY DESIGN
rh -Step S3Diagnostics        -CloneRef $CloneRef   # section 3 must be empty (existing values that violate the CHECK sets S3 installs)
rh -Step AppSumoInventory     -CloneRef $CloneRef   # before S12
rh -Step Preflight            -CloneRef $CloneRef   # the existing preflight.sql; section 6 must be 0 duplicated Paddle ids (S10 aborts otherwise)
```

Outputs go to `rehearsal-output\<ref>\*.txt` (git-ignored; object names and counts only). Read them before continuing; the write steps refuse to run
unless `clone-preflight.txt` is less than 24 hours old.

Look for, in `clone-preflight.txt`:

| Section | Expectation | If not |
| --- | --- | --- |
| 1 roles | all present | not a Supabase project: stop |
| 2 extensions | `vector` installed | S0 aborts: stop, owner decision |
| 3 history | records Production's history; **will not contain S0-S14** (the bundle writes no history rows) | expected |
| 4 hard requirements | all true | S0 aborts: baseline gap that needs a separate decision |
| 5 release objects | all false (a clean clone) | a true row means that step was already applied: investigate before re-applying |
| 7 counts | plausible for Production | an empty clone is not a clone |
| 8 conditions | duplicate Paddle ids / customers = 0; duplicate signup bonuses = 0 (else S14 skips its unique index with a WARNING) | resolve by hand, never by script |
| 10 external jobs | none with `calls_http = true` | owner deactivates them on the clone |

## 6. Migration order and postchecks

Take the **bundle exactly as generated** for the first rehearsal. Do not prune skippable steps (`skipWhen`) yet: the steps are idempotent and the
full bundle is what Production will get; prune only after reading the preflight, then `npm run build:migration-bundle` and rehearse again.

| Order | Step | Runs as | Postcheck |
| --- | --- | --- | --- |
| 0 | marker | `rh -Step MarkClone ... -ConfirmWrite $CloneRef` | `has_clone_marker = true` |
| 1 | **S0-S14** | `rh -Step Bundle ... -ConfirmWrite $CloneRef` -> `write-guard.sql` + `production-bundle.sql` in **one** transaction (`psql --single-transaction -v ON_ERROR_STOP=1`) | `rh -Step Postcheck ...` -> `postcheck.sql`; exit 1 unless every row is true |
| 2 | **H2** (held) | `rh -Step H2 ... -ConfirmWrite $CloneRef` -> `write-guard.sql` + `20261221030000_organization_self_service.sql`, one transaction. Refused unless `postcheck.txt` is all true | `rh -Step PostcheckH2 ...` -> `postcheck-h2.sql` (about 30 checks) |
| 3 | credit reconciliation | `rh -Step Reconcile ...` (read-only, **never adjusts a balance**) | read the list; see section 7 |

Order inside the bundle is S0, S1, S2, S3, S4, S5, S6, S7, S8, S9, S10, S11, S12, S13, S14 (see `manifest.json`; the generated file carries a sha256 per step).
Why that order: S0 creates what S10/S11 alter; S1/S2 lock down entitlement writes and AppSumo before S4-S6 add billing RPCs; S3 relaxes the CHECK sets before
S10 writes new plan/status values; S6 aliases credits before S8/S14 build the ledger on them; S11 changes share-link policies (old frontends break, so the
frontend and S11 ship together); S12 needs `appsumo-inventory.sql`; S14 is last because it needs S6/S8 and the new signup code.
H2 comes after S14 and after the new frontend is live because it revokes table-level `SELECT` on `organizations` (an old frontend reading `organizations.*`
breaks) and backfills `organization_members` from `profiles.org_id`.

A failed `Bundle` or `H2` leaves the database unchanged (single transaction). A step that *succeeds* cannot be undone by this kit; see section 8.

Rehearsal outputs to keep: `preflight.txt`, `clone-preflight.txt`, `bundle.txt` (psql NOTICE/WARNING lines, including S14's duplicate-signup warning),
`postcheck.txt`, `postcheck-h2.txt`, `credit-reconciliation.txt`.

## 7. Credit reconciliation (read-only, separate)

After S14 (it needs the ledger columns): `rh -Step Reconcile -CloneRef $CloneRef`. It lists ids and numbers for accounts whose stored balance is not explained
by their history. **No balance is changed by anything in this kit.** The correction procedure is `credit_admin_adjust`, one account at a time with a reason,
documented in `credit-reconciliation.sql`; it is a Production owner decision after the numbers are understood and is not part of the rehearsal pass criteria.
S14 itself changes no existing balance and no existing history row (manifest `dataEffect`).

## 8. Backup and recovery

* **Before the rehearsal**: the Production backup the clone is restored from (time recorded). Nothing else is needed on Production for the rehearsal.
* **Clone, before the Bundle step** (optional): `pg_dump -Fc` of the clone only, stored encrypted and deleted with the clone. It contains personal data.
  Without it, the way back to pristine data is a new restore from Production (a clone cannot be cloned).
* **Recovery of a failed write step**: nothing to do, the transaction rolled back. Re-run `ClonePreflight`, fix the cause, re-run.
* **Recovery after a successful step you want to undo on the clone**: discard the clone and restore again. There is no down-migration; S11/H2 policy and grant
  changes are undone only from a backup (`20261010_sovereign_core.sql` has the original share policies), S10 `app_paused` only from a list taken before the apply
  (`SELECT id FROM profiles WHERE app_paused`).
* **Production (later, not now)**: a fresh backup immediately before; low-traffic window; frontend first, then bundle, then H2 (README "Production apply").

## 9. What is excluded, repaired or run separately

| Item | Handling |
| --- | --- |
| **H2** | Never inside the bundle. Separate transaction after S0-S14 are postchecked; Production: only after the new frontend is live. Org members holding a legacy `B2B_ENTERPRISE` plan with no Paddle subscription (preflight section 8) are **not** revoked by H2: an owner decision. |
| **H1** (revoke every AppSumo holder) | Superseded by S12, excluded everywhere (`migration-drafts/superseded/`). |
| **S0 abort** (missing `vector`, `has_role`, B2B/organisation tables) | Deliberate. A baseline gap is a separate decision, never patched during the rehearsal. |
| **S3 abort** (existing values violate the CHECK sets) | Deliberate. Resolve rows by hand after reading `s3-constraint-diagnostics.sql`. |
| **S10 abort** (duplicate `paddle_subscription_id` / `paddle_customer_id`) | Deliberate. Resolve by hand, never by script. |
| **S14 unique index skipped** (duplicate signup bonuses) | Warning only. The duplicates are a separate clean-up. |
| **Skippable S1-S6** (`skipWhen`) | Not pruned in the first rehearsal. |
| **Migration history** | The bundle writes no `supabase_migrations` row. Any `supabase migration repair` is a separate owner step after Production is applied, never during the rehearsal. |
| `supabase db push` / `migration up` / `db reset` | Not used. |
| Preview deployment + smoke list against the clone | Needs Vercel Preview environment variables pointed at the clone (a Vercel change), Edge Functions and Auth keys the restore does not carry, and a Paddle **Sandbox** only. Not part of this preparation; owner action. |

## 10. Blockers (nothing here can be removed from the repository side)

1. The clone does not exist. Creating it is a Supabase project creation with cost: **owner only.**
2. Paid plan and **physical backups enabled** on Production: UNKNOWN. Without them "Restore to a new project" is unavailable.
3. `psql` (and `pg_dump`) are not installed on this machine. `supabase`, `gh` are not installed either.
4. A Production read-only connection (owner-approved) is needed for the fingerprint comparison in section 4 (step 4). Without it identity rests on steps 1-3 and 5.
5. Production's real schema is UNKNOWN until `preflight.sql` / `clone-preflight.sql` are read; S0 may abort by design.
6. `pg_cron` / `pg_net` jobs in the restored clone may reach outside immediately: read `clone-preflight.txt` section 10 first.
7. The clone holds real personal data: access control, no live Paddle/Auth e-mail, deletion plan.
8. The PASS lines in the README come from the repository baseline plus synthetic rows. A Production-shaped result exists only after this rehearsal.
