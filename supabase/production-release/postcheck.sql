-- READ-ONLY post-apply verification. Run after the bundle on the rehearsal clone, and again on Production.
-- Every row must show ok = true. Prints names only.
-- Run:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/postcheck.sql

WITH checks(name, ok) AS (
  VALUES
  -- objects exist
  ('function ai_action_reserve',        EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='ai_action_reserve')),
  ('function apply_subscription_entitlements', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='apply_subscription_entitlements')),
  ('function set_subscription_state',   EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='set_subscription_state')),
  ('function revoke_paddle_purchase',   EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='revoke_paddle_purchase')),
  ('function get_share_portal',         EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_share_portal')),
  ('function get_shared_proposal',      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_shared_proposal')),
  ('table ai_action_ledger',            to_regclass('public.ai_action_ledger') IS NOT NULL),
  ('table billing_fulfillment_keys',    to_regclass('public.billing_fulfillment_keys') IS NOT NULL),
  ('unique index paddle_subscription_id', to_regclass('public.profiles_paddle_subscription_id_uidx') IS NOT NULL),
  ('unique index paddle_customer_id',   to_regclass('public.profiles_paddle_customer_id_uidx') IS NOT NULL),
  ('trigger zz_guard_profile_entitlements', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='zz_guard_profile_entitlements' AND NOT tgisinternal)),
  ('trigger zz_guard_profile_admin_columns', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='zz_guard_profile_admin_columns' AND NOT tgisinternal)),
  -- privileged RPCs are not callable by the browser roles
  ('anon cannot run ai_action_*',       NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                          WHERE n.nspname='public' AND p.proname LIKE 'ai\_action\_%' AND (has_function_privilege('anon', p.oid,'EXECUTE') OR has_function_privilege('authenticated', p.oid,'EXECUTE')))),
  ('anon cannot run grant_single_pass / revoke / restore / apply_subscription_entitlements', NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                          WHERE n.nspname='public' AND p.proname IN ('grant_single_pass','revoke_paddle_purchase','restore_paddle_purchase','apply_subscription_entitlements','set_subscription_state')
                                            AND (has_function_privilege('anon', p.oid,'EXECUTE') OR has_function_privilege('authenticated', p.oid,'EXECUTE')))),
  ('anon cannot redeem AppSumo codes',  NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                          WHERE n.nspname='public' AND p.proname IN ('redeem_appsumo_code','redeem_stacking_code','generate_appsumo_codes','refresh_appsumo_monthly_credits')
                                            AND (has_function_privilege('anon', p.oid,'EXECUTE') OR has_function_privilege('authenticated', p.oid,'EXECUTE')))),
  -- 7-day past_due grace (S7 / S8)
  ('function billing_subscription_effective_lapsed', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='billing_subscription_effective_lapsed')),
  ('column profiles.past_due_since',    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='past_due_since')),
  ('trigger yy_track_profile_past_due_since', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='yy_track_profile_past_due_since' AND NOT tgisinternal)),
  ('grace window is 7 days',            public.billing_past_due_grace() = interval '7 days'),
  ('past_due inside grace is not lapsed, at 7 days it is', NOT public.billing_subscription_effective_lapsed('past_due', now() - interval '6 days 23 hours')
                                          AND public.billing_subscription_effective_lapsed('past_due', now() - interval '7 days')
                                          AND public.billing_subscription_effective_lapsed('past_due', NULL)
                                          AND public.billing_subscription_effective_lapsed('canceled', now())),
  -- AppSumo: redemption closed, holders preserved (S12)
  ('table appsumo_legacy_holders (RLS on, no client grant)', to_regclass('public.appsumo_legacy_holders') IS NOT NULL
                                          AND EXISTS (SELECT 1 FROM pg_class WHERE oid='public.appsumo_legacy_holders'::regclass AND relrowsecurity)
                                          AND NOT has_table_privilege('anon', 'public.appsumo_legacy_holders', 'SELECT')
                                          AND NOT has_table_privilege('authenticated', 'public.appsumo_legacy_holders', 'SELECT')),
  ('column profiles.legacy_lifetime_tier', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='legacy_lifetime_tier')),
  ('trigger yz_guard_legacy_lifetime_tier', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='yz_guard_legacy_lifetime_tier' AND NOT tgisinternal)),
  ('AppSumo redemption trigger is installed (or the code table is absent)', to_regclass('public.appsumo_codes') IS NULL
                                          OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='aa_appsumo_block_new_redemption' AND NOT tgisinternal)),
  ('browser roles cannot write appsumo_codes', to_regclass('public.appsumo_codes') IS NULL
                                          OR (NOT has_table_privilege('anon', 'public.appsumo_codes', 'INSERT,UPDATE,DELETE')
                                              AND NOT has_table_privilege('authenticated', 'public.appsumo_codes', 'INSERT,UPDATE,DELETE'))),
  -- Paddle subscription details (S13)
  ('columns profiles.paddle_price_id / paddle_product_id / paddle_scheduled_change_action / paddle_scheduled_change_at', (SELECT count(*) FROM information_schema.columns
                                          WHERE table_schema='public' AND table_name='profiles'
                                            AND column_name IN ('paddle_price_id','paddle_product_id','paddle_scheduled_change_action','paddle_scheduled_change_at')) = 4),
  ('trigger yz_guard_paddle_subscription_details', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='yz_guard_paddle_subscription_details' AND NOT tgisinternal)),
  ('record_paddle_subscription_details: service_role only', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                          WHERE n.nspname='public' AND p.proname='record_paddle_subscription_details'
                                            AND has_function_privilege('service_role', p.oid,'EXECUTE')
                                            AND NOT has_function_privilege('anon', p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid,'EXECUTE'))),
  -- Credit ledger completeness (S14)
  ('S14: credit_transactions has unit / idempotency_key / metadata', (SELECT count(*) FROM information_schema.columns
                                          WHERE table_schema='public' AND table_name='credit_transactions'
                                            AND column_name IN ('unit','idempotency_key','metadata')) = 3),
  ('S14: the credit history is append-only (trigger present, browser roles cannot write)', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='credit_transactions_no_rewrite' AND NOT tgisinternal)
                                          AND NOT has_table_privilege('anon', 'public.credit_transactions', 'INSERT,UPDATE,DELETE')
                                          AND NOT has_table_privilege('authenticated', 'public.credit_transactions', 'INSERT,UPDATE,DELETE')),
  ('S14: the profile credit trigger and the AI ledger triggers are installed', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='zzz_profiles_credit_ledger' AND NOT tgisinternal)
                                          AND (to_regclass('public.ai_action_ledger') IS NULL
                                               OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='ai_action_credit_rows_ins' AND NOT tgisinternal))),
  ('S14: credit_admin_adjust and credit_ledger_reconciliation are service_role only', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                          WHERE n.nspname='public' AND p.proname IN ('credit_admin_adjust','credit_ledger_reconciliation')
                                            AND has_function_privilege('service_role', p.oid,'EXECUTE')
                                            AND NOT has_function_privilege('anon', p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated', p.oid,'EXECUTE')) = 2),
  ('S14: at most one signup bonus per account (unique index present, or no duplicates exist)', EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='credit_transactions_signup_once')
                                          OR NOT EXISTS (SELECT 1 FROM public.credit_transactions WHERE transaction_type='signup_bonus' GROUP BY user_id HAVING count(*) > 1)),  -- public share links keep working
  ('anon can run get_share_portal',     EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_share_portal' AND has_function_privilege('anon', p.oid,'EXECUTE'))),
  ('anon can run submit_client_decision', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='submit_client_decision' AND has_function_privilege('anon', p.oid,'EXECUTE'))),
  ('anon can run get_shared_proposal',  EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_shared_proposal' AND has_function_privilege('anon', p.oid,'EXECUTE'))),
  -- anonymous table access is gone
  ('every policy open to anon/public on the share tables is owner-scoped (auth.uid())', NOT EXISTS (SELECT 1 FROM pg_policies
                                          WHERE schemaname='public' AND tablename IN ('share_links','batch_candidates','batch_evaluations','client_decisions','proposals')
                                            AND ('anon' = ANY(roles) OR 'public' = ANY(roles))
                                            AND COALESCE(qual,'') NOT ILIKE '%auth.uid()%' AND COALESCE(with_check,'') NOT ILIKE '%auth.uid()%')),
  -- avatars
  ('avatars bucket excludes SVG and is capped', EXISTS (SELECT 1 FROM storage.buckets WHERE id='avatars' AND file_size_limit IS NOT NULL AND NOT ('image/svg+xml' = ANY(COALESCE(allowed_mime_types, ARRAY[]::text[]))))),
  -- S0 baseline catch-up: the schema S10 / S11 / S9 depend on exists
  ('S0: profiles.paddle_customer_id / paddle_subscription_id / byok_unlocked exist', (SELECT count(*) FROM information_schema.columns
                                          WHERE table_schema='public' AND table_name='profiles'
                                            AND column_name IN ('paddle_customer_id','paddle_subscription_id','byok_unlocked')) = 3),
  ('S0: share / batch tables and proposals.share_token exist', to_regclass('public.share_links') IS NOT NULL
                                          AND to_regclass('public.client_decisions') IS NOT NULL
                                          AND to_regclass('public.batch_uploads') IS NOT NULL
                                          AND to_regclass('public.batch_candidates') IS NOT NULL
                                          AND to_regclass('public.batch_evaluations') IS NOT NULL
                                          AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='proposals' AND column_name='share_token')),
  ('S0: share / batch tables have RLS enabled', NOT EXISTS (
                                          SELECT 1 FROM unnest(ARRAY['share_links','client_decisions','batch_uploads','batch_candidates','batch_evaluations']) AS t
                                           WHERE to_regclass('public.' || t) IS NULL
                                              OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.' || t) AND relrowsecurity))),
  ('S0: billing tables exist (credit_transactions, pending_pass_grants, pending_upgrades, billing_events)', to_regclass('public.credit_transactions') IS NOT NULL
                                          AND to_regclass('public.pending_pass_grants') IS NOT NULL
                                          AND to_regclass('public.pending_upgrades') IS NOT NULL
                                          AND to_regclass('public.billing_events') IS NOT NULL),
  ('S0: expire_stale_b2b_trials() and purge_expired_job_cache() exist; purge is service-role only and expire is not callable by anon (signed-in users call it for the trial banner)', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='expire_stale_b2b_trials')
                                          AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='purge_expired_job_cache')
                                          AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                                                           WHERE n.nspname='public' AND p.proname IN ('expire_stale_b2b_trials','purge_expired_job_cache')
                                                             AND (p.proname='purge_expired_job_cache' OR has_function_privilege('anon', p.oid,'EXECUTE'))
                                                             AND (has_function_privilege('anon', p.oid,'EXECUTE') OR (p.proname='purge_expired_job_cache' AND has_function_privilege('authenticated', p.oid,'EXECUTE'))))),
  -- plan values the webhook writes are accepted
  ('profiles CHECK constraints allow paid plan values', NOT EXISTS (SELECT 1 FROM pg_constraint
                                          WHERE contype='c' AND conrelid='public.profiles'::regclass
                                            AND pg_get_constraintdef(oid) ILIKE '%plan_type%' AND pg_get_constraintdef(oid) NOT ILIKE '%standard%'))
)
SELECT name, ok FROM checks ORDER BY ok, name;

-- Behavioural check: an anonymous caller must see nothing in the tables behind share links.
-- Runs inside a transaction that is rolled back; it writes nothing.
BEGIN;
SET LOCAL ROLE anon;
SELECT 'anon sees no share_links'       AS name, (SELECT count(*) FROM public.share_links) = 0       AS ok
UNION ALL SELECT 'anon sees no batch_candidates',   (SELECT count(*) FROM public.batch_candidates) = 0
UNION ALL SELECT 'anon sees no batch_evaluations',  (SELECT count(*) FROM public.batch_evaluations) = 0
UNION ALL SELECT 'anon sees no client_decisions',   (SELECT count(*) FROM public.client_decisions) = 0
UNION ALL SELECT 'anon sees no proposals',          (SELECT count(*) FROM public.proposals) = 0;
ROLLBACK;
