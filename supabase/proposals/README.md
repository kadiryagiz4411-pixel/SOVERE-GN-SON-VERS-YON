# supabase/proposals

SQL that is **proposed, not applied, and deliberately outside** `supabase/migrations`, `supabase/migration-drafts` and the
Production release bundle (`tests/production-bundle.test.mjs` requires every draft to be in the release manifest, so proposals
live here). Nothing in this folder has been run against Production or any remote database. Each file was run only on an
isolated PostgreSQL 17 built from the production bundle.

| File | What it does | Proven by |
|---|---|---|
| `20261222000000_retire_legacy_candidate_decision_surface.sql` | no browser role can call the old ranking / talent search / decision functions; share payload reduced to documents and reports | `migration-drafts/isolated-db/legacy-surface-retirement-test.mjs` (30 checks) |
| `20261222010000_share_link_security.sql` | hashed passcodes, expiry, revocation, brute-force throttling, minimal public payload | `.../share-link-security-test.mjs` (67 checks incl. rollback, real-PostgreSQL concurrency of the throttle, header rotation, retention, order guard) |
| `20261222020000_document_deletion_authorization.sql` | storage delete policy limited to owner / HR manager | `.../deletion-authorization-test.mjs` |
| `20261222025000_harden_ai_action_refund_stale.sql` | apply first: `ai_action_refund_stale` returns the real refund count, ignores orphan reservations, isolates a failing row | `migration-drafts/isolated-db/real-postgres/stale-refund-concurrency-test.mjs` (69 checks, before / after, settle return values, one fix removed at a time) |
| `20261222030000_schedule_ai_action_refund_stale.sql` | `pg_cron` job (every 10 minutes, `ai_action_refund_stale(30)`) with preflight, monitoring and rollback; needs the hardened function | same test (`pg_cron` itself is not in the local engine) |
| `read-only/legacy_historical_data_inventory.sql` | counts of legacy score / decision / embedding rows | `.../historical-inventory-test.mjs` (runs inside a READ ONLY transaction) |
| `read-only/production_state_verification.sql` | who can execute what, policies, plain-text passcodes, definer functions without search_path | same test, before and after the proposals |

Order, compatibility and rollback: `docs/security/B2B_SECURITY_REVIEW_2026-12-22.md`.

Running the PostgreSQL 17 tests: see `supabase/migration-drafts/isolated-db/README.md` (the real-postgres harness; localhost
only). Do not point any of these tests at a remote database.
