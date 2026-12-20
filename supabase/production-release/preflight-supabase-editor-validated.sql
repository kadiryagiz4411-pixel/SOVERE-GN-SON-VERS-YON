-- READ-ONLY preflight for the Supabase SQL Editor. VALIDATED variant of preflight-supabase-editor.sql (that file is unchanged).
-- Paste the whole file into the SQL Editor of the project you intend to inspect and run it once.
--
-- Differences from preflight-supabase-editor.sql, and why:
--  1. ONE SINGLE STATEMENT. No BEGIN / ROLLBACK. The editor may show only the result of the LAST statement (a trailing
--     ROLLBACK would leave the grid empty) and a transaction left open on a pooled connection would be worse. A single
--     SELECT has neither problem.
--  2. Read-only is still enforced, inside that statement: the first thing it does is
--     set_config('transaction_read_only', 'on', true), and every inspection query is skipped unless that returned 'on'.
--     Any attempt by an inspection query to write would fail with "read-only transaction". Section 0 reports the setting.
--  3. ONE ROW PER INSPECTION (20 rows) instead of one row per item (several hundred on a real project). The editor
--     limits how many rows it displays; one row per inspection cannot be cut off. `detail` is a JSON array, `items` its length.
--
-- * Only SELECT is used. Output is counts, object names, column names and policy names: no row contents, no e-mail,
--   no ids, no secrets.
-- * A missing table gives a SKIPPED row; a missing optional column is read through to_jsonb() and gives null / 0.
-- * The project is the one selected in the dashboard. SQL cannot reveal the project ref: check the dashboard URL
--   (supabase.com/dashboard/project/<ref>) BEFORE you press Run. Production ref: tgexkepjmxydhmahhcnd.
-- * Click a `detail` cell to expand or copy it; send me the whole grid (all 20 rows).

WITH ro AS MATERIALIZED (
  SELECT set_config('transaction_read_only', 'on', true) AS read_only
),
checks(section, title, guard, q) AS (VALUES

  ('00', '== 0. Which project is this? (compare with the dashboard URL; the session must report read_only = on)', NULL::text,
   $q$ SELECT current_database() AS database, current_user AS role, now() AS checked_at,
              current_setting('transaction_read_only') AS read_only, current_setting('server_version') AS server_version $q$),

  ('01', '== 1. Applied migrations recorded by the Supabase CLI (names only)', 'supabase_migrations.schema_migrations',
   $q$ SELECT m.version, to_jsonb(m)->>'name' AS name
       FROM supabase_migrations.schema_migrations m
       WHERE m.version >= '20261001'
       ORDER BY m.version $q$),

  ('01b', '== 1b. Release migrations S1-S12: recorded in the CLI history? (false can still mean "applied by hand": see section 12)', 'supabase_migrations.schema_migrations',
   $q$ SELECT v.step, v.version,
              EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = v.version) AS recorded
       FROM (VALUES ('S1','20261218070000'), ('S2','20261218080000'), ('S3','20261219090000'), ('S4','20261219100000'),
                    ('S5','20261219110000'), ('S6','20261219120000'), ('S7','20261220080000'), ('S8','20261220090000'),
                    ('S9','20261220100000'), ('S10','20261220120000'), ('S11','20261221000000'), ('S12','20261221010000')) AS v(step, version)
       ORDER BY v.version $q$),

  ('02', '== 2. Functions the release needs (present = true)', NULL,
   $q$ SELECT f.name,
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
       ORDER BY f.name $q$),

  ('03', '== 3. Tables the release needs (present = true)', NULL,
   $q$ SELECT t.name, to_regclass('public.' || t.name) IS NOT NULL AS present
       FROM (VALUES ('billing_fulfillment_keys'), ('billing_events'), ('pending_upgrades'), ('pending_pass_grants'),
                    ('ai_action_ledger'), ('share_links'), ('client_decisions'), ('proposals')) AS t(name)
       ORDER BY t.name $q$),

  ('03b', '== 3b. Triggers the release needs (a missing trigger simply does not appear)', NULL,
   $q$ SELECT tgname AS trigger_name, tgrelid::regclass::text AS on_table
       FROM pg_trigger
       WHERE NOT tgisinternal
         AND tgname IN ('zz_guard_profile_entitlements', 'trg_sync_profile_credit_aliases', 'zz_guard_profile_admin_columns')
       ORDER BY tgname $q$),

  ('04', '== 4. profiles columns the release reads or writes (present = true)', NULL,
   $q$ SELECT c.name,
              EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = c.name) AS present
       FROM (VALUES
         ('plan_type'), ('subscription_tier'), ('subscription_status'), ('remaining_credits'), ('credits_remaining'),
         ('credits_balance'), ('single_pass_credits'), ('paddle_customer_id'), ('paddle_subscription_id'),
         ('paddle_subscription_status'), ('paddle_subscription_version'), ('app_paused'), ('is_account_paused'),
         ('role'), ('is_admin')
       ) AS c(name)
       ORDER BY c.name $q$),

  ('05', '== 5. CHECK constraints on profiles / pending_upgrades (S3 needs these to accept standard, pro, elite, single_pass, trialing, past_due)', NULL,
   $q$ SELECT conrelid::regclass::text AS table_name, conname, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE contype = 'c'
         AND conrelid IN (to_regclass('public.profiles'), to_regclass('public.pending_upgrades'))
         AND (pg_get_constraintdef(oid) ILIKE '%plan%' OR pg_get_constraintdef(oid) ILIKE '%subscription%')
       ORDER BY 1, 2 $q$),

  ('06', '== 6. Duplicate Paddle ids (S10 aborts if any; counts only; a missing column counts as 0 duplicates, see section 4)', 'public.profiles',
   $q$ SELECT
         (SELECT count(*) FROM (SELECT to_jsonb(p)->>'paddle_subscription_id' AS v FROM public.profiles p
            WHERE COALESCE(to_jsonb(p)->>'paddle_subscription_id', '') <> ''
            GROUP BY 1 HAVING count(*) > 1) d) AS duplicated_subscription_ids,
         (SELECT count(*) FROM (SELECT to_jsonb(p)->>'paddle_customer_id' AS v FROM public.profiles p
            WHERE COALESCE(to_jsonb(p)->>'paddle_customer_id', '') <> ''
            GROUP BY 1 HAVING count(*) > 1) d) AS duplicated_customer_ids $q$),

  ('07', '== 7. Rows S10 would mark app_paused (counts only; column-safe: read through to_jsonb, so a missing column cannot raise an error)', 'public.profiles',
   $q$ SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_account_paused') AS has_is_account_paused,
              count(*) FILTER (WHERE COALESCE(to_jsonb(p)->>'is_account_paused', 'false') = 'true'
                                  OR to_jsonb(p)->>'subscription_status' = 'paused') AS currently_paused_accounts
       FROM public.profiles p $q$),

  ('08', '== 8. Anonymous exposure that S11 removes (policies granting anon / public access; names only)', NULL,
   $q$ SELECT schemaname, tablename, policyname, cmd, roles::text AS roles
       FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename IN ('share_links', 'batch_candidates', 'batch_evaluations', 'client_decisions', 'proposals')
         AND ('anon' = ANY (roles) OR 'public' = ANY (roles))
       ORDER BY tablename, policyname $q$),

  ('09', '== 9. Who can still redeem AppSumo codes? (S2 closes this; expect false / false; a missing function does not appear)', NULL,
   $q$ SELECT p.proname,
              has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_can_execute,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('redeem_appsumo_code', 'redeem_stacking_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits')
       ORDER BY p.proname $q$),

  ('10', '== 10. Legacy plan data S3 must not break (counts per value, no user data; column-safe)', 'public.profiles',
   $q$ SELECT to_jsonb(p)->>'plan_type' AS plan_type, to_jsonb(p)->>'subscription_tier' AS subscription_tier,
              to_jsonb(p)->>'subscription_status' AS subscription_status, count(*) AS accounts
       FROM public.profiles p
       GROUP BY 1, 2, 3
       ORDER BY accounts DESC
       LIMIT 200 $q$),

  ('11', '== 11. Avatars bucket (S11 adds / tightens it)', 'storage.buckets',
   $q$ SELECT b.id, to_jsonb(b)->>'public' AS is_public, to_jsonb(b)->>'file_size_limit' AS file_size_limit,
              to_jsonb(b)->'allowed_mime_types' AS allowed_mime_types
       FROM storage.buckets b
       WHERE b.id = 'avatars' $q$),

  ('12', '== 12. Release objects added by S7-S12 (present = true). Everything false = S7-S12 not applied yet.', NULL,
   $q$ SELECT o.name, o.present FROM (VALUES
         ('column profiles.past_due_since',        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='past_due_since')),
         ('column profiles.legacy_lifetime_tier',  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='legacy_lifetime_tier')),
         ('function billing_subscription_effective_lapsed', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='billing_subscription_effective_lapsed')),
         ('trigger yy_track_profile_past_due_since', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='yy_track_profile_past_due_since' AND NOT tgisinternal)),
         ('table appsumo_legacy_holders',          to_regclass('public.appsumo_legacy_holders') IS NOT NULL),
         ('trigger aa_appsumo_block_new_redemption', EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='aa_appsumo_block_new_redemption' AND NOT tgisinternal)),
         ('column profiles.app_paused (S10)',      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='app_paused')),
         ('table billing_fulfillment_keys (S10)',  to_regclass('public.billing_fulfillment_keys') IS NOT NULL),
         ('table ai_action_ledger (S8)',           to_regclass('public.ai_action_ledger') IS NOT NULL)
       ) AS o(name, present) $q$),

  ('13', '== 13. Profile columns the release would add or reuse, with type and nullability (compare to S1-S12)', NULL,
   $q$ SELECT column_name, data_type, is_nullable, column_default IS NOT NULL AS has_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles'
         AND column_name IN ('past_due_since', 'legacy_lifetime_tier', 'app_paused', 'paddle_subscription_version', 'appsumo_tier', 'appsumo_plan', 'appsumo_codes_count', 'is_appsumo', 'b2b_access', 'b2b_subscription_status', 'byok_unlocked')
       ORDER BY column_name $q$),

  ('14', '== 14. appsumo_codes shape (S12 reads holders through redeemed_by / redeemed_by_user_id / user_id and is_redeemed / status)', NULL,
   $q$ SELECT to_regclass('public.appsumo_codes') IS NOT NULL AS table_exists,
              (SELECT string_agg(column_name || ' ' || data_type, ', ' ORDER BY ordinal_position)
               FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'appsumo_codes') AS columns $q$),

  ('15', '== 15. Indexes on the tables the release touches (names only)', NULL,
   $q$ SELECT tablename, indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename IN ('profiles', 'ai_action_ledger', 'billing_fulfillment_keys', 'billing_events', 'appsumo_codes', 'share_links', 'client_decisions')
       ORDER BY tablename, indexname $q$),

  ('15b', '== 15b. SECURITY DEFINER functions and who may execute them (anon / authenticated)', NULL,
   $q$ SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_x
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
       ORDER BY p.proname $q$),

  ('16', '== 16. Policies and RLS flags on every public table (names only)', NULL,
   $q$ SELECT c.relname AS table_name, c.relrowsecurity AS rls_on,
              (SELECT count(*) FROM pg_policies pol WHERE pol.schemaname = 'public' AND pol.tablename = c.relname) AS policies,
              has_table_privilege('anon', c.oid, 'SELECT') AS anon_select
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY c.relname $q$)

),
res AS MATERIALIZED (
  SELECT c.section, c.title, c.guard, ro.read_only,
         (c.guard IS NOT NULL AND to_regclass(c.guard) IS NULL) AS missing,
         CASE WHEN ro.read_only = 'on' AND (c.guard IS NULL OR to_regclass(c.guard) IS NOT NULL)
              THEN query_to_xml('SELECT COALESCE(json_agg(row_to_json(t)), ''[]''::json)::text AS j FROM (' || c.q || ') t', false, false, '')
         END AS x
  FROM checks c CROSS JOIN ro
),
out AS (
  SELECT s.section, s.title,
         CASE
           WHEN s.read_only IS DISTINCT FROM 'on' THEN '{"status":"SKIPPED","reason":"read-only mode could not be enforced"}'
           WHEN s.missing THEN '{"status":"SKIPPED","reason":"' || s.guard || ' does not exist"}'
           ELSE replace(replace(replace((xpath('/table/row/j/text()', s.x))[1]::text, '&gt;', '>'), '&lt;', '<'), '&amp;', '&')
         END AS detail
  FROM res s
)
SELECT o.section,
       o.title,
       CASE WHEN left(o.detail, 1) = '[' THEN json_array_length(o.detail::json) END AS items,
       o.detail
FROM out o
ORDER BY o.section;