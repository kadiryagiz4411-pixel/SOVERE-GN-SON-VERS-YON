-- READ-ONLY clone preflight. Run it on the rehearsal clone BEFORE any migration (and, with the owner's approval and a
-- read-only role, once on Production to compare fingerprints). Every statement is a SELECT. It prints object names,
-- counts and hashes only: no e-mail address, no name, no code value, no secret.
--
--   psql "$env:REHEARSAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/rehearsal/clone-preflight.sql > clone-preflight.txt
--   (rehearsal.ps1 -Step ClonePreflight does exactly this after its target checks)
--
-- The session is forced READ ONLY: a mistaken statement could not write.
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
BEGIN READ ONLY;

\echo '== 0. Identity of THIS database (the project ref itself is only in the connection host: compare it by hand, see RUNBOOK 4)'
SELECT current_database()                         AS database,
       current_user                               AS role,
       current_setting('transaction_read_only')   AS read_only_session,
       current_setting('server_version')          AS server_version,
       current_setting('server_version_num')::int AS server_version_num,
       pg_postmaster_start_time()                 AS server_started,
       now()                                      AS checked_at;

\echo '== 1. Required roles (Supabase managed)'
SELECT r AS role, EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) AS present
FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin']) AS r ORDER BY 1;

\echo '== 2. Extensions: installed version / available version (S0 HARD-REQUIRES vector)'
SELECT e.name,
       e.installed_version,
       e.default_version AS available_version,
       (e.installed_version IS NOT NULL) AS installed
FROM pg_available_extensions e
WHERE e.name IN ('vector', 'pgcrypto', 'uuid-ossp', 'pg_net', 'pg_cron', 'pg_stat_statements', 'supabase_vault')
ORDER BY e.name;

\echo '== 3. Migration history recorded by the Supabase CLI (names only; a restored clone carries Production''s history)'
SELECT CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN 'no supabase_migrations.schema_migrations table' ELSE 'present' END AS history_table;
SELECT (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM supabase_migrations.schema_migrations', false, true, '')))[1]::text AS applied_migrations
WHERE to_regclass('supabase_migrations.schema_migrations') IS NOT NULL;
SELECT x.version, x.name
FROM (
  SELECT (xpath('/row/version/text()', r))[1]::text AS version, (xpath('/row/name/text()', r))[1]::text AS name
  FROM (SELECT CASE WHEN to_regclass('supabase_migrations.schema_migrations') IS NULL THEN NULL::xml ELSE query_to_xml('SELECT version, name FROM supabase_migrations.schema_migrations WHERE version >= ''20261001'' ORDER BY version', false, false, '') END AS doc) d,
       LATERAL unnest(xpath('/table/row', d.doc)) AS r
) x ORDER BY x.version;

\echo '== 4. S0 HARD requirements (S0 aborts the whole bundle if any is false)'
SELECT kind, name, present FROM (
  SELECT 'table' AS kind, t AS name, to_regclass('public.' || t) IS NOT NULL AS present
    FROM unnest(ARRAY['profiles', 'proposals', 'organizations', 'b2b_credit_ledger', 'b2b_credit_transactions',
                      'job_postings', 'candidate_evaluations', 'application_outcomes']) AS t
  UNION ALL SELECT 'function', 'has_role(uuid, app_role)', to_regprocedure('public.has_role(uuid, public.app_role)') IS NOT NULL
  UNION ALL SELECT 'extension', 'vector', EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')
) x ORDER BY present, kind, name;

\echo '== 5. Is the clone CLEAN? Which release objects already exist (expect false for everything this release adds)'
SELECT step, marker, present FROM (VALUES
  ('S0',  'table public.batch_uploads',                    to_regclass('public.batch_uploads') IS NOT NULL),
  ('S0',  'column profiles.paddle_customer_id',            EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='paddle_customer_id')),
  ('S1',  'function guard_profile_entitlements',           EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='guard_profile_entitlements')),
  ('S4',  'table billing_fulfillment_keys',                to_regclass('public.billing_fulfillment_keys') IS NOT NULL),
  ('S6',  'trigger trg_sync_profile_credit_aliases',       EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_sync_profile_credit_aliases' AND NOT tgisinternal)),
  ('S7',  'column profiles.past_due_since',                EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='past_due_since')),
  ('S8',  'table ai_action_ledger',                        to_regclass('public.ai_action_ledger') IS NOT NULL),
  ('S10', 'function set_subscription_state',               EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='set_subscription_state')),
  ('S11', 'function get_share_portal',                     EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_share_portal')),
  ('S12', 'table appsumo_legacy_holders',                  to_regclass('public.appsumo_legacy_holders') IS NOT NULL),
  ('S13', 'column profiles.paddle_price_id',               EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='paddle_price_id')),
  ('S14', 'index credit_transactions_signup_once',         EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='credit_transactions_signup_once')),
  ('H2',  'function set_org_branding',                     EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='set_org_branding')),
  ('H2',  'column organization_members.granted_b2b_access', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_members' AND column_name='granted_b2b_access'))
) AS m(step, marker, present) ORDER BY step, marker;

\echo '== 6. Schema fingerprint of public (compare with the same query on Production: identical = same structure)'
SELECT count(DISTINCT table_name)                                                         AS tables_and_views,
       count(*)                                                                           AS columns,
       md5(string_agg(table_name || '.' || column_name || ':' || data_type || ':' || is_nullable, ',' ORDER BY table_name, column_name)) AS column_fingerprint
FROM information_schema.columns WHERE table_schema = 'public';
SELECT (SELECT count(*) FROM pg_policies WHERE schemaname = 'public')                                 AS policies,
       (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal) AS triggers,
       (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public') AS functions,
       (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public')                                   AS indexes,
       (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity) AS tables_with_rls;

\echo '== 7. Data volume of the tables the release reads or alters (row COUNTS only; a missing table shows as null)'
SELECT t.name AS table_name,
       CASE WHEN to_regclass(t.name) IS NULL THEN NULL
            ELSE (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %s', t.name), false, true, '')))[1]::text::bigint END AS row_count
FROM unnest(ARRAY['auth.users', 'public.profiles', 'public.proposals', 'public.credit_transactions', 'public.pending_upgrades',
                  'public.billing_events', 'public.organizations', 'public.organization_members', 'public.organization_invites',
                  'public.appsumo_codes', 'public.batch_uploads', 'public.batch_candidates', 'public.batch_evaluations',
                  'public.share_links', 'public.ai_action_ledger', 'public.job_postings', 'public.candidate_evaluations']) AS t(name)
ORDER BY t.name;

\echo '== 8. Existing-data conditions that make a step abort or need a decision (counts only)'
SELECT * FROM (
  SELECT 'profiles with a balance >= 999999 (legacy marker, shown as a legacy plan)' AS check_name,
         CASE WHEN to_regclass('public.profiles') IS NULL THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='remaining_credits') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.profiles WHERE remaining_credits >= 999999', false, true, '')))[1]::text::bigint END AS n
  UNION ALL
  SELECT 'profiles whose three credit columns disagree (S6 will start syncing them)',
         CASE WHEN to_regclass('public.profiles') IS NULL THEN NULL
              WHEN (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name IN ('remaining_credits','credits_remaining','credits_balance')) < 3 THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.profiles WHERE remaining_credits IS DISTINCT FROM credits_remaining OR remaining_credits IS DISTINCT FROM credits_balance', false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'duplicate paddle_subscription_id values (S10 aborts)',
         CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='paddle_subscription_id') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM (SELECT paddle_subscription_id FROM public.profiles WHERE paddle_subscription_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d', false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'duplicate paddle_customer_id values (S10 aborts)',
         CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='paddle_customer_id') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM (SELECT paddle_customer_id FROM public.profiles WHERE paddle_customer_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d', false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'accounts with more than one signup-bonus history row (S14 skips its unique index with a WARNING)',
         CASE WHEN to_regclass('public.credit_transactions') IS NULL THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='credit_transactions' AND column_name='transaction_type') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml($q$SELECT count(*) AS n FROM (SELECT user_id FROM public.credit_transactions WHERE transaction_type = 'signup_bonus' GROUP BY 1 HAVING count(*) > 1) d$q$, false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'profiles linked to an organization (H2 keeps organization_members in step with them)',
         CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='org_id') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.profiles WHERE org_id IS NOT NULL', false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'organization members already holding a B2B plan with no Paddle subscription (legacy plan written by the old license redemption; H2 does NOT revoke it)',
         CASE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='org_id') THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='paddle_subscription_id') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.profiles WHERE org_id IS NOT NULL AND plan_type = ''B2B_ENTERPRISE'' AND paddle_subscription_id IS NULL', false, true, '')))[1]::text::bigint END
  UNION ALL
  SELECT 'organizations with no administrator profile (an existing data problem H2 cannot repair)',
         CASE WHEN to_regclass('public.organizations') IS NULL OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='org_role') THEN NULL
              ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM public.organizations o WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.org_id = o.id AND p.org_role = ''org_admin'')', false, true, '')))[1]::text::bigint END
) q ORDER BY check_name;

\echo '== 9. Storage and RLS facts the release relies on'
SELECT 'storage bucket avatars' AS fact,
       CASE WHEN to_regclass('storage.buckets') IS NULL THEN 'no storage.buckets' ELSE (xpath('/row/n/text()', query_to_xml('SELECT count(*) AS n FROM storage.buckets WHERE id = ''avatars''', false, true, '')))[1]::text END AS value;
SELECT c.relname AS table_without_rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1;

\echo '== 10. Jobs that reach OUTSIDE the clone (a binary restore starts pg_cron / pg_net work as soon as it finishes; command text is NOT printed, only a hash and flags)'
SELECT x.jobid, x.jobname, x.schedule, x.active, x.command_md5, x.calls_http
FROM (
  SELECT (xpath('/row/jobid/text()', r))[1]::text    AS jobid,
         (xpath('/row/jobname/text()', r))[1]::text  AS jobname,
         (xpath('/row/schedule/text()', r))[1]::text AS schedule,
         (xpath('/row/active/text()', r))[1]::text   AS active,
         (xpath('/row/command_md5/text()', r))[1]::text AS command_md5,
         (xpath('/row/calls_http/text()', r))[1]::text  AS calls_http
  FROM (SELECT CASE WHEN to_regclass('cron.job') IS NULL THEN NULL::xml
                    ELSE query_to_xml('SELECT jobid, jobname, schedule, active, md5(command) AS command_md5, (command ~* ''net\.http|http_post|http_get|supabase_functions'') AS calls_http FROM cron.job ORDER BY jobid', false, false, '') END AS doc) d,
       LATERAL unnest(xpath('/table/row', d.doc)) AS r
) x ORDER BY x.jobid::bigint;
SELECT 'cron.job table' AS fact, CASE WHEN to_regclass('cron.job') IS NULL THEN 'absent (pg_cron not installed: nothing scheduled)' ELSE 'present: see rows above' END AS value
UNION ALL SELECT 'public/supabase_functions functions that call net.http_*', count(*)::text
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'supabase_functions') AND p.prosrc ~* 'net\.http_'
UNION ALL SELECT 'triggers that call supabase_functions.http_request (database webhooks)', count(*)::text
  FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE NOT t.tgisinternal AND n.nspname = 'supabase_functions' AND p.proname = 'http_request';

ROLLBACK;
