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
  -- public share links keep working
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
