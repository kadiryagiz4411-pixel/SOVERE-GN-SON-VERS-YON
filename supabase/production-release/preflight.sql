-- READ-ONLY preflight. Run against a Production CLONE (rehearsal) first, then against Production itself.
-- Every statement is a SELECT. It changes nothing. It prints counts and names only, never row contents or secrets.
-- Use the result to decide which manifest steps are already applied (see "skipWhen" in manifest.json).
-- Run:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/preflight.sql
-- The session below is forced READ ONLY: even a mistaken statement could not write.
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;

\echo '== 0. Which project is this? (must match the target you intend; the ref is in the host name of DB_URL)'
SELECT current_database() AS database, current_user AS role, now() AS checked_at;

\echo '== 1. Applied migrations recorded by the Supabase CLI (names only)'
SELECT version, name
FROM supabase_migrations.schema_migrations
WHERE version >= '20261001'
ORDER BY version;

\echo '== 2. Functions the release needs (present = true)'
SELECT f.name,
       EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = f.name) AS present
FROM (VALUES
  ('billing_request_is_end_user'), ('guard_profile_entitlements'), ('apply_credit_change'),
  ('claim_pending_pass_grants'), ('deduct_monthly_credit'), ('reset_monthly_credits_if_due'),
  ('consume_credit'), ('grant_single_pass'), ('apply_subscription_entitlements'), ('claim_pending_billing'),
  ('billing_lock_profile'), ('billing_plan_credit_limit'), ('sync_profile_credit_aliases'),
  ('billing_subscription_is_lapsed'), ('set_subscription_state'), ('revoke_paddle_purchase'), ('restore_paddle_purchase'),
  ('ai_action_reserve'), ('ai_action_settle'), ('ai_action_refund_stale'),
  ('b2b_caller_in_org'), ('add_b2b_credits'), ('consume_b2b_credit'),
  ('get_share_portal'), ('get_share_decisions'), ('submit_client_decision'), ('get_shared_proposal'),
  ('guard_profile_admin_columns')
) AS f(name)
ORDER BY f.name;

\echo '== 3. Tables / triggers the release needs'
SELECT t.name,
       to_regclass('public.' || t.name) IS NOT NULL AS present
FROM (VALUES ('billing_fulfillment_keys'), ('billing_events'), ('pending_upgrades'), ('pending_pass_grants'),
             ('ai_action_ledger'), ('share_links'), ('client_decisions'), ('proposals')) AS t(name)
ORDER BY t.name;

SELECT tgname AS trigger_name, tgrelid::regclass AS on_table
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgname IN ('zz_guard_profile_entitlements', 'trg_sync_profile_credit_aliases', 'zz_guard_profile_admin_columns');

\echo '== 4. profiles columns the release reads or writes (present = true)'
SELECT c.name,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = c.name) AS present
FROM (VALUES
  ('plan_type'), ('subscription_tier'), ('subscription_status'), ('remaining_credits'), ('credits_remaining'),
  ('credits_balance'), ('single_pass_credits'), ('paddle_customer_id'), ('paddle_subscription_id'),
  ('paddle_subscription_status'), ('paddle_subscription_version'), ('app_paused'), ('is_account_paused'),
  ('role'), ('is_admin')
) AS c(name)
ORDER BY c.name;

\echo '== 5. CHECK constraints on profiles / pending_upgrades (S3 needs these to accept standard, pro, elite, single_pass, trialing, past_due)'
SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'c'
  AND conrelid IN ('public.profiles'::regclass, to_regclass('public.pending_upgrades'))
  AND (pg_get_constraintdef(oid) ILIKE '%plan%' OR pg_get_constraintdef(oid) ILIKE '%subscription%');

\echo '== 6. Duplicate Paddle ids (S10 aborts if any; counts only)'
SELECT
  (SELECT count(*) FROM (SELECT paddle_subscription_id FROM public.profiles
     WHERE paddle_subscription_id IS NOT NULL AND paddle_subscription_id <> ''
     GROUP BY 1 HAVING count(*) > 1) d) AS duplicated_subscription_ids,
  (SELECT count(*) FROM (SELECT paddle_customer_id FROM public.profiles
     WHERE paddle_customer_id IS NOT NULL AND paddle_customer_id <> ''
     GROUP BY 1 HAVING count(*) > 1) d) AS duplicated_customer_ids;

\echo '== 7. Rows S10 would mark app_paused (counts only; skipped when the column does not exist yet)'
SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='is_account_paused')
            THEN (SELECT count(*) FROM public.profiles WHERE COALESCE(is_account_paused,false) OR subscription_status = 'paused')
            ELSE NULL END AS currently_paused_accounts;

\echo '== 8. Anonymous exposure that S11 removes (counts of policies granting anon access)'
SELECT schemaname, tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('share_links', 'batch_candidates', 'batch_evaluations', 'client_decisions', 'proposals')
  AND ('anon' = ANY (roles) OR 'public' = ANY (roles))
ORDER BY tablename, policyname;

\echo '== 9. Who can still redeem AppSumo codes? (S2 closes this; expect false / false)'
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('redeem_appsumo_code', 'redeem_stacking_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits');

\echo '== 10. Legacy plan data S3 must not break (counts per value, no user data)'
SELECT plan_type, subscription_tier, subscription_status, count(*) AS accounts
FROM public.profiles
GROUP BY 1, 2, 3
ORDER BY accounts DESC;

\echo '== 11. Avatars bucket (S11 creates / tightens it)'
SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'avatars';

\echo '== 12. Release objects added by S7-S12 (present = true). Everything false = S7-S12 not applied yet.'
SELECT o.name, o.present FROM (VALUES
  ('column profiles.past_due_since',        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='past_due_since')),
  ('column profiles.legacy_lifetime_tier',  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='legacy_lifetime_tier')),
  ('function billing_subscription_effective_lapsed', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='billing_subscription_effective_lapsed')),
  ('trigger yy_track_profile_past_due_since', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='yy_track_profile_past_due_since' AND NOT tgisinternal)),
  ('table appsumo_legacy_holders',          to_regclass('public.appsumo_legacy_holders') IS NOT NULL),
  ('trigger aa_appsumo_block_new_redemption', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='aa_appsumo_block_new_redemption' AND NOT tgisinternal)),
  ('column profiles.app_paused (S10)',      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='app_paused')),
  ('table billing_fulfillment_keys (S10)',  to_regclass('public.billing_fulfillment_keys') IS NOT NULL),
  ('table ai_action_ledger (S8)',           to_regclass('public.ai_action_ledger') IS NOT NULL)
) AS o(name, present);

\echo '== 13. Which profile columns the release would add or reuse, with type and nullability (compare to S1-S12)'
SELECT column_name, data_type, is_nullable, column_default IS NOT NULL AS has_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'profiles'
  AND column_name IN ('past_due_since', 'legacy_lifetime_tier', 'app_paused', 'paddle_subscription_version', 'appsumo_tier', 'appsumo_plan', 'appsumo_codes_count', 'is_appsumo', 'b2b_access', 'b2b_subscription_status', 'byok_unlocked')
ORDER BY column_name;

\echo '== 14. appsumo_codes shape (S12 reads holders through redeemed_by / redeemed_by_user_id / user_id and is_redeemed / status)'
SELECT column_name, data_type FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'appsumo_codes' ORDER BY ordinal_position;

\echo '== 15. Indexes and grants on the tables the release touches (names only)'
SELECT tablename, indexname FROM pg_indexes
WHERE schemaname = 'public' AND tablename IN ('profiles', 'ai_action_ledger', 'billing_fulfillment_keys', 'billing_events', 'appsumo_codes', 'share_links', 'client_decisions')
ORDER BY tablename, indexname;

SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_x
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
ORDER BY p.proname;

\echo '== 16. Policies and RLS flags on every public table (names only)'
SELECT c.relname AS table_name, c.relrowsecurity AS rls_on,
       (SELECT count(*) FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = c.relname) AS policies,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname;
