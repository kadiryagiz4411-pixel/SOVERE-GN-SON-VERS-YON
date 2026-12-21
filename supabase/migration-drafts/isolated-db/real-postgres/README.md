# Real PostgreSQL 17 rehearsal (no remote database)

Runs the release SQL on a real engine on localhost:54329. The bundle is applied on top of the committed baseline with synthetic
rows; nothing here connects to Production or Sandbox, and the harness has no connection setting other than localhost.

```powershell
mkdir $env:TEMP\sov-rehearsal; cd $env:TEMP\sov-rehearsal
npm init -y; npm i embedded-postgres pg
copy <repo>\supabase\migration-drafts\isolated-db\real-postgres\*.mjs .
node server.mjs                      # leave running (prints SERVER_READY)
$env:SOV_REPO = '<repo>'            # second terminal, same folder
node run.mjs release-rehearsal.mjs   # bundle on seeded data, 7-day past_due, AppSumo, concurrency, permission/RLS audit
node run.mjs bundle-test.mjs         # bundle + re-run + preflight/postcheck
node run.mjs hardening-test.mjs      # share portal, proposals, avatars, admin columns
node run.mjs ledger-test.mjs; node run.mjs paddle-state-test.mjs; node run.mjs b2b-attacks.mjs; node run.mjs canceled-test.mjs
```

Organization, credit and type-generation checks (same folder, same server; the org tests also run on PGlite from `isolated-db/`):

```powershell
copy <repo>\supabase\migration-drafts\isolated-db\org-*.mjs .   # they import ./harness.mjs, i.e. this real PostgreSQL harness
node run.mjs org-access-separation-test.mjs   # plan separation, branding, team e-mails, shared batches, parallel leave/accept/redeem
node run.mjs org-self-service-test.mjs
node run.mjs credit-ledger-concurrency-test.mjs
$env:SOV_HARNESS = ([Uri](Resolve-Path .\harness.mjs).Path).AbsoluteUri
node <repo>\scripts\generateMigrationTypes.mjs --write   # regenerates src/integrations/supabase/types.ts (migration-derived)
```

Last recorded results: release-rehearsal 87/87 (2026-12-21; 68/68 on 2026-12-20), org-access-separation 68, org-self-service 76, credit-ledger-concurrency 15, hardening 37.
