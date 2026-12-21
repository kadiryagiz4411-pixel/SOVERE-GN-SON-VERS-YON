-- READ-ONLY. Shows which baseline objects S0 will create and which already exist. Names only, no row data.
-- Run on the Production CLONE, then on Production, BEFORE the bundle.
-- Run:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/baseline-requirements.sql
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
BEGIN READ ONLY;

\echo '== A. HARD REQUIREMENTS: S0 aborts the bundle if any row here says present = false (it will not invent them)'
SELECT kind, name, present FROM (
  SELECT 'table' AS kind, t AS name, to_regclass('public.' || t) IS NOT NULL AS present
    FROM unnest(ARRAY['profiles', 'proposals', 'organizations', 'b2b_credit_ledger', 'b2b_credit_transactions',
                      'job_postings', 'candidate_evaluations', 'application_outcomes']) AS t
  UNION ALL SELECT 'function', 'has_role(uuid, app_role)', to_regprocedure('public.has_role(uuid, public.app_role)') IS NOT NULL
  UNION ALL SELECT 'extension', 'vector', EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')
) x ORDER BY present, kind, name;

\echo '== B. CREATED BY S0 WHEN MISSING: present = false means S0 will create it; present = true means it is left untouched'
SELECT kind, name, present FROM (
  SELECT 'table' AS kind, t AS name, to_regclass('public.' || t) IS NOT NULL AS present
    FROM unnest(ARRAY['pending_upgrades', 'credit_transactions', 'billing_events', 'pending_pass_grants', 'trial_claims',
                      'batch_uploads', 'batch_candidates', 'batch_evaluations', 'share_links', 'client_decisions',
                      'job_analysis_cache']) AS t
  UNION ALL SELECT 'function', f, to_regprocedure('public.' || f) IS NOT NULL
    FROM unnest(ARRAY['set_updated_at()', 'appsumo_monthly_quota(integer, text)', 'purge_expired_job_cache()',
                      'expire_stale_b2b_trials()']) AS f
) x ORDER BY present, kind, name;

\echo '== C. profiles / proposals columns S0 adds when missing (present = false means S0 adds it)'
SELECT c.table_name, c.column_name, (i.column_name IS NOT NULL) AS present
  FROM (VALUES
    ('profiles','credits_balance'),('profiles','billing_period'),('profiles','monthly_credit_limit'),('profiles','remaining_credits'),
    ('profiles','credit_reset_date'),('profiles','credits_remaining'),('profiles','credits_reset_at'),('profiles','plan_type'),
    ('profiles','subscription_tier'),('profiles','subscription_status'),('profiles','subscription_paused_at'),
    ('profiles','subscription_pause_until'),('profiles','is_account_paused'),('profiles','appsumo_tier'),('profiles','appsumo_plan'),
    ('profiles','appsumo_codes_count'),('profiles','byok_unlocked'),('profiles','custom_openai_key'),('profiles','encrypted_openai_key'),
    ('profiles','trial_started_at'),('profiles','trial_claimed'),('profiles','trial_ends_at'),('profiles','is_trial_active'),
    ('profiles','has_used_trial'),('profiles','b2b_subscription_status'),('profiles','free_proposals_left'),('profiles','free_cvs_left'),
    ('profiles','single_pass_credits'),('profiles','paddle_customer_id'),('profiles','paddle_subscription_id'),
    ('profiles','paddle_transaction_id'),('profiles','org_id'),('profiles','org_role'),('proposals','share_token')
  ) AS c(table_name, column_name)
  LEFT JOIN information_schema.columns i
    ON i.table_schema = 'public' AND i.table_name = c.table_name AND i.column_name = c.column_name
 ORDER BY present, 1, 2;

\echo '== D. Anonymous-open policies that exist today on the share tables (S11 drops the five known ones; anything else listed here needs review)'
SELECT schemaname, tablename, policyname, cmd, roles, qual
  FROM pg_policies
 WHERE schemaname = 'public'
   AND tablename IN ('share_links', 'client_decisions', 'batch_candidates', 'batch_evaluations', 'batch_uploads', 'proposals')
   AND ('anon' = ANY (roles) OR 'public' = ANY (roles) OR qual = 'true' OR with_check = 'true')
 ORDER BY tablename, policyname;

ROLLBACK;
