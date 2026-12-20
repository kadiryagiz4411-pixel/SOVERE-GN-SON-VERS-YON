# Manual SQL scripts (not migrations)

These files were run by hand in the Supabase SQL editor at some point. They have no timestamp, so the Supabase CLI
(`db push`, `db reset`) never runs them, and they used to sit in `supabase/migrations/`, which made the history look
replayable when it was not. They live here so nothing is lost and nothing is ambiguous.

* `appsumo_setup.sql` - AppSumo table / RPC bootstrap. Its column additions are now carried by the ordered migration
  `20261028090000_appsumo_codes_replay_compat.sql`. AppSumo is discontinued; do not run this script again.
* `apply_subscriptions_table.sql`, `verify_agency_kb.sql` - one-off helpers from earlier phases.

Never run anything from this folder against Production or Sandbox without an explicit decision.
