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
| Backup actually present | No. `supabase backups list --project-ref tgexkepjmxydhmahhcnd` returned `backups: []` and an empty physical-backup payload. |
| PITR | `pitr_enabled=false`. PITR is not included on the Free plan. |
| Backup restorable | Not verified. There is no listed restore point. |
| Restore procedure tested | No. No isolated restore was executed. |
| Latest verified recovery point | None. |
| RPO / RTO | Not substantiated. Do not quote a recovery window. |

Free plan projects do not include automatic daily backups. Pro is listed at $25/month and includes daily backups stored for 7 days. PITR is a separate add-on, listed at about $100/month for 7 days of retention. Neither was purchased.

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
5. Prefer restoring into an isolated project, then compare schema and protected table counts. Creating a new paid project was not authorized.
6. Never reverse `credit_transactions` or disable `credit_transactions_no_rewrite`.
7. After any restore, re-check Growth RLS, H2 functions, and the existing credit profiles without synchronizing credit aliases.
8. Do not copy Production customer rows onto a workstation as a substitute for a restore test.

## What would make recovery possible

1. Owner approval to move the organization off the Free plan, at the published Pro price, so daily backups can exist.
2. After the first daily backup appears, list its timestamp and retention before calling recovery ready.
3. A separate owner approval is required before enabling PITR or restoring Production.

## Contacts and safety

- Do not print database passwords, service-role keys, or access tokens.
- Keep Production checkout fail-closed while Paddle Live approval is pending.
- Sandbox remains project `wnhbcljjbsmdjyyrhljd` and must not be used as the Production restore target.
- Auth confirmation email currently fails because the Resend sender domain `sovereignapp.pro` is not verified. That is an email-delivery blocker, not a database restore path. Do not disable email confirmation to work around it.
