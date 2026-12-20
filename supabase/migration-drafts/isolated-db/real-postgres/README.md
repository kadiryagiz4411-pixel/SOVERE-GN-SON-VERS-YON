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

Last recorded result (2026-12-20): release-rehearsal 68/68.
