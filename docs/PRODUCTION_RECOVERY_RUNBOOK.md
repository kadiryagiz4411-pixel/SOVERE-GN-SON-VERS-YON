# Production recovery runbook

Project: `tgexkepjmxydhmahhcnd` (`Sovereign 1.1`, `ap-southeast-1`)
Application: `https://sovereignapp.pro`
Organization plan observed through the Management API: `free`
Code rollback deployment that must remain available: `dpl_63d1TeoLrdGUh5Jne22SiRMvam2g` (commit `bef1065c4eca388a6efc4fdcffb5d4a72df78897`)
Earlier code rollback deployment: `dpl_FxXEFmo4zfbA9tWncLEwhstYxMBU` (commit `2fca1dae3b5dbb72d6392b3d85fb3eb48bc46c2b`)

This runbook does not authorize a Production restore, a plan upgrade, a DNS change, or a Paddle Live change.

## Backup status, kept separate

| Check | Result |
| --- | --- |
| Backup feature enabled | WAL-G reports `walg_enabled=true`. This is not proof that a restore point exists. |
| Backup actually present | No platform backup. `supabase backups list --project-ref tgexkepjmxydhmahhcnd` returned `backups: []` and an empty physical-backup payload. |
| PITR | `pitr_enabled=false`. PITR is not included on the Free plan. |
| Logical backup | Fresh dump taken on 2026-12-25 at `20261225T143651`, after the Production security migrations, with `supabase db dump --project-ref tgexkepjmxydhmahhcnd`. The default schema dump includes `CREATE EXTENSION`, including `vector`. Auth schema, storage schema, and data for `public`, `auth`, and `storage` were dumped separately. |
| Logical backup location | Encrypted files under the operator workstation backup directory for this project. The encryption key is stored in a separate restricted directory and is not kept beside the encrypted dump. Plaintext dumps are not stored in the repository. |
| Backup restorable | Yes, for the 2026-12-25 logical dump `20261225T143651`, on an isolated local Postgres container. This is not a platform restore point. |
| Restore procedure tested | Yes. Isolated restore of `20261225T143651` completed on 2026-12-25. Production was not restored. Storage object files were not part of that restore because the live object count was 0. |
| Latest verified recovery point | Logical dump `20261225T143651`. Platform daily backup: none. |
| RPO / RTO | Platform RPO/RTO remain unsubstantiated. The logical dump is a point-in-time export, not continuous recovery. |

Free plan projects do not include automatic daily backups. Pro is listed at $25/month and includes daily backups stored for 7 days. PITR is a separate add-on: 7 days about $100/month, 14 days about $200/month, 28 days about $400/month. Neither was purchased.

## Logical backup taken on 2026-12-25 after the security migrations

Stamp: `20261225T143651`

Encrypted artifact SHA-256:

| Artifact | SHA-256 |
| --- | --- |
| `schema.sql.aes` | `8A7BAA761D2FD0DA8FBD7093024ECA442954BA194468AA00040A02C4405F9B8F` |
| `data.sql.aes` | `19257AD639CDC7E2AFD9C85133A796659DCE7EA33278E1EB36F47B3FBF6FA003` |
| `auth-schema.sql.aes` | `451AE4B718F2214FD2E3CF979F33C8B08B008ECB59FA58381DC24784A495F174` |
| `storage-schema.sql.aes` | `628228238D1CE0FF3459FD8DF9DF933FE9D1BDAFBFCFF9DFAF68E1D079B6D56A` |

Dump contents verified without printing row data:

| Artifact | Result |
| --- | --- |
| Public schema | 55 tables, RLS enabled on 55 tables, 87 policies, `profiles_safe` present, `credit_transactions_no_rewrite` present |
| Auth schema | dumped separately; auth triggers present after the second apply |
| Storage schema | dumped separately; Storage object files are not inside the SQL dump |
| Data | `auth.users` = 2, `public.profiles` = 2, both profiles join to `auth.users`, `public.credit_transactions` = 3, `storage.buckets` = 2, `storage.objects` = 0 |
| Credits | profile sums `remaining_credits` = 800, `credits_remaining` = 500, `credits_balance` = 0 |
| Security grants restored | authenticated cannot SELECT stored key columns; authenticated cannot UPDATE `free_premium_downloads_used`; `get_candidates_ranked` is not executable by authenticated |
| Encryption | AES-256-CBC. Each `.aes` file starts with a 16-byte IV, followed by the ciphertext. The 32-byte key is stored separately from the dump directory. |

Earlier dumps `20261225T045042` and `20261225T141301` remain stored and are superseded by this recovery point. A logical SQL backup still does not contain Storage object files. On this date both buckets were inventoried and `storage.objects` was 0, so there were no object bytes to copy. That is not a complete file backup for a future non-empty bucket.

`avatars` is public. `organization-cvs` is private.

## Logical backup taken on 2026-12-24

Dump contents verified without printing row data:

| Artifact | Result |
| --- | --- |
| Public schema | 54 tables, RLS enabled on 54 tables, 87 policies, `credit_transactions_no_rewrite` present |
| Auth schema | dumped separately |
| Storage schema | dumped separately; Storage object files are not inside the SQL dump |
| Data | 89 `COPY` tables, including `auth.users` = 2, `public.profiles` = 2, `public.credit_transactions` = 3 |
| Encryption | AES-256-CBC. Each `.aes` file starts with a 16-byte IV, followed by the ciphertext. The 32-byte key is stored separately from the dump directory, readable only by the operator account, and is not stored in git. |

Isolated restore destination: local Docker container `public.ecr.aws/supabase/postgres:17.12.0.009`. Restore order that worked: drop `public`, `auth`, and `storage` as `supabase_admin`; restore auth schema, storage schema, then public schema; restore data; re-apply auth and storage schema so triggers and policies that depend on `public` functions can be created.

Verified after restore:

- 54 public tables, RLS enabled on 54 public tables, 87 public policies
- `auth.users` = 2, `public.profiles` = 2, and both profiles join to `auth.users`
- `public.credit_transactions` = 3
- `storage.buckets` = 2
- `credit_transactions_no_rewrite` present
- auth triggers `on_auth_user_created`, `on_auth_user_created_check_upgrades`, and `on_new_user_notify` present after the second auth-schema apply

Not verified: running the application against the restored database, and restoring Storage object files.

The first CLI dump attempt can fail with pooler `EAUTHQUERY` / invalid secret format. Retry the same `db dump --project-ref` command. Do not paste a dry-run password into tickets or chat. A dry-run prints a temporary login-role password and must not be used.

## Isolated restore procedure

1. Confirm the encrypted dump directory does not contain the encryption key, and confirm the key directory does not contain the encrypted dump.
2. Decrypt each `.aes` file with the separately stored key into a temporary directory outside the repository. Do not print the key or the dump contents.
3. Start an isolated Postgres 17 container and wait until it accepts queries. The Supabase Postgres image can report ready and then restart during first boot. Do not point this procedure at Production or at the sandbox project.
4. Connect as a superuser such as `supabase_admin`.
5. Drop and recreate `public`, `auth`, and `storage` only on the isolated destination.
6. Restore auth schema, storage schema, public schema, then data.
7. Re-apply auth schema and storage schema after the public schema exists. The first auth apply is expected to miss `public.handle_new_user`, `public.check_pending_upgrades`, and `public.notify_new_user_signup` until the public schema exists. The first storage apply is expected to miss policies that depend on `public.profiles`.
8. Compare table counts, `auth.users` to `public.profiles`, credit ledger row count, RLS, and `credit_transactions_no_rewrite`.
9. Destroy the isolated container and delete the temporary plaintext files. Do not keep restored customer rows on a workstation longer than the verification.

A logical SQL backup does not contain Storage object files. Restoring the dump restores bucket rows and storage policies, not the uploaded files themselves. Free-plan platform backups and PITR remain unavailable unless the owner later approves a paid plan.

`scripts/backupProductionRecovery.mjs` takes a new encrypted logical dump. The encryption key is written to a separate key directory. Storage object bytes must be exported separately when `storage.objects` is not empty. On 2026-12-25 the live object count was 0, so there were no object bytes to copy.

## Code rollback

Use this when the application deploy is bad and the database schema can stay as it is.

1. Confirm the live deployment id and commit.
2. Promote the previous known-good Production deployment. Do not delete it.
3. Confirm `https://sovereignapp.pro` serves that deployment.
4. Do not change DNS.
5. Do not drop Growth or H2 tables if they contain user data.
6. Do not rewrite credit balances or the credit ledger.

## Database recovery

Use this only after a restore point exists and the owner accepts the data-loss window.

1. Re-read `supabase backups list --project-ref tgexkepjmxydhmahhcnd`.
2. If the list is still empty and PITR is still disabled, stop. There is no verified restore point.
3. Do not restore onto Production until the owner approves the exact restore target and the expected data loss.
4. A Production restore makes the project inaccessible until it finishes and replaces newer data with the chosen restore point.
5. Prefer restoring into an isolated destination, then compare schema and protected table counts. Creating a new paid project was not authorized.
6. Never reverse `credit_transactions` or disable `credit_transactions_no_rewrite`.
7. After any restore, re-check Growth RLS, H2 functions, and the existing credit profiles without synchronizing credit aliases.
8. A logical dump used for an isolated restore contains customer rows. Keep it encrypted, outside the repository, and delete plaintext copies after verification.

## What would make recovery possible

1. Owner approval to move the organization off the Free plan, at the published Pro price, so daily platform backups can exist.
2. After the first daily backup appears, list its timestamp and retention before calling platform recovery ready.
3. A separate owner approval is required before enabling PITR or restoring Production.
4. Until then, keep taking encrypted logical dumps and repeating the isolated restore check.

## Contacts and safety

- Do not print database passwords, service-role keys, or access tokens.
- Keep Production checkout fail-closed while Paddle Live approval is pending.
- Sandbox remains project `wnhbcljjbsmdjyyrhljd` and must not be used as the Production restore target.
- Auth confirmation email currently fails because the Resend sender domain `sovereignapp.pro` is not verified. That is an email-delivery blocker, not a database restore path. Do not disable email confirmation to work around it.
