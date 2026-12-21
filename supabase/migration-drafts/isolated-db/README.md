# Isolated database verification (PGlite)

These scripts replay the repository migrations plus the three **unapplied drafts** in this
folder's parent into an in-memory Postgres (PGlite, WASM). Nothing connects to Supabase,
Sandbox or Production. They are not part of `npm test` and add no dependency to the app.

Run from a scratch directory outside the repo:

```
mkdir sov-pg && cd sov-pg
npm init -y
npm i @electric-sql/pglite @electric-sql/pglite-pgvector
copy <repo>\supabase\migration-drafts\isolated-db\*.mjs .
set SOV_REPO=<repo>
node ledger-test.mjs     # 20261220090000_ai_action_credit_ledger.sql
node b2b-attacks.mjs     # 20261220100000_b2b_rpc_caller_authorization.sql (before / after)
node canceled-test.mjs  # 20261220080000_lapsed_subscription_policy.sql (active refills, canceled/past_due/paused keep balance)
node paddle-state-test.mjs  # 20261220120000_paddle_state_integrity.sql (stale/concurrent, pause, refund, guest claim, uniqueness)
node hardening-test.mjs    # 20261221000000_production_security_hardening.sql (share portal RPCs, shared proposals, profile admin guard, avatars)
node affiliate-retirement-test.mjs  # production-release/affiliate-retirement/affiliate-program-retirement.sql and its rollback (no new affiliate/referral rows, history kept, signup works)
```

Known limits (state them in any review):

* PGlite is a single connection. Row-lock **concurrency** of the ledger is not exercised;
  it must be load-tested against a real Sandbox branch before production use.
* `pg_net` does not exist in PGlite, and two older migrations fail to replay there
  (environment drift, not caused by the drafts).
* Role switching uses `SET ROLE` plus `request.jwt.claims`, which mirrors how PostgREST
  presents a caller; it is not a full Supabase stack.
