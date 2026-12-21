-- READ-ONLY diagnostics for S3 (CHECK constraint replacement). Run on the Production CLONE first, then on Production.
-- Nothing is written. The session is forced read-only; plan / status labels and row COUNTS only, never user data.
-- Run:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/s3-constraint-diagnostics.sql
--
-- S3 drops and re-adds (without NOT VALID, so every existing row is validated):
--   profiles_plan_type_check                  profiles.plan_type
--   profiles_subscription_tier_check          profiles.subscription_tier
--   profiles_subscription_status_check        profiles.subscription_status
--   profiles_b2b_subscription_status_check    profiles.b2b_subscription_status
--   pending_upgrades_plan_check               pending_upgrades.plan
-- The sets below are exactly the S3 sets (also pre-checked, fail-fast, by S0 section 7). A row outside its set
-- makes the bundle abort. This script only reports; it never deletes or rewrites anything. Decide each case explicitly.
-- If a column below does not exist yet in Production (see baseline-requirements.sql), the query naming it errors
-- with "column does not exist". That is expected on an old baseline: S0 adds the column with a valid default
-- before S3 runs, so only the columns that DO exist can hold a conflicting value.
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
BEGIN READ ONLY;

\echo '== 1. Constraints currently on the five columns (definitions)'
SELECT c.conrelid::regclass AS "table", c.conname, pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated
  FROM pg_constraint c
 WHERE c.contype = 'c'
   AND c.conname IN ('profiles_plan_type_check', 'profiles_subscription_tier_check', 'profiles_subscription_status_check',
                     'profiles_b2b_subscription_status_check', 'pending_upgrades_plan_check')
 ORDER BY 1, 2;

\echo '== 2. Other CHECK constraints that mention these columns under a different name (S3 would leave them in place)'
SELECT c.conrelid::regclass AS "table", c.conname, pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.contype = 'c'
   AND c.conrelid IN ('public.profiles'::regclass, 'public.pending_upgrades'::regclass)
   AND c.conname NOT IN ('profiles_plan_type_check', 'profiles_subscription_tier_check', 'profiles_subscription_status_check',
                         'profiles_b2b_subscription_status_check', 'pending_upgrades_plan_check')
   AND pg_get_constraintdef(c.oid) ~ '(plan_type|subscription_tier|subscription_status|b2b_subscription_status|plan)'
 ORDER BY 1, 2;

\echo '== 3. Existing values OUTSIDE the set S3 installs (must be empty for S3 to apply)'
SELECT 'profiles.plan_type' AS column_checked, plan_type AS value, count(*) AS rows
  FROM public.profiles
 WHERE plan_type IS NOT NULL
   AND plan_type NOT IN ('FREE', 'PRO_MONTHLY', 'B2B_ENTERPRISE', 'free', 'single_pass', 'standard', 'pro', 'elite')
 GROUP BY plan_type
UNION ALL
SELECT 'profiles.subscription_tier', subscription_tier, count(*)
  FROM public.profiles
 WHERE subscription_tier IS NOT NULL
   AND subscription_tier NOT IN ('free', 'appsumo_tier1', 'appsumo_tier2', 'appsumo_b2b', 'pro_monthly', 'enterprise', 'standard', 'pro', 'elite')
 GROUP BY subscription_tier
UNION ALL
SELECT 'profiles.subscription_status', subscription_status, count(*)
  FROM public.profiles
 WHERE subscription_status IS NOT NULL
   AND subscription_status NOT IN ('active', 'paused', 'canceled', 'trialing', 'past_due')
 GROUP BY subscription_status
UNION ALL
SELECT 'profiles.b2b_subscription_status', b2b_subscription_status, count(*)
  FROM public.profiles
 WHERE b2b_subscription_status IS NOT NULL
   AND b2b_subscription_status NOT IN ('none', 'trialing', 'active', 'past_due', 'paused', 'canceled')
 GROUP BY b2b_subscription_status
UNION ALL
SELECT 'pending_upgrades.plan', plan, count(*)
  FROM public.pending_upgrades
 WHERE plan IS NOT NULL
   AND plan NOT IN ('pro', 'elite', 'single_pass', 'standard', 'B2B_ENTERPRISE')
 GROUP BY plan
 ORDER BY 1, 2;

\echo '== 4. Full value distribution per column (what Production actually holds today)'
SELECT 'profiles.plan_type' AS column_checked, plan_type AS value, count(*) AS rows FROM public.profiles GROUP BY plan_type
UNION ALL SELECT 'profiles.subscription_tier', subscription_tier, count(*) FROM public.profiles GROUP BY subscription_tier
UNION ALL SELECT 'profiles.subscription_status', subscription_status, count(*) FROM public.profiles GROUP BY subscription_status
UNION ALL SELECT 'profiles.b2b_subscription_status', b2b_subscription_status, count(*) FROM public.profiles GROUP BY b2b_subscription_status
UNION ALL SELECT 'pending_upgrades.plan', plan, count(*) FROM public.pending_upgrades GROUP BY plan
 ORDER BY 1, 2;

\echo '== 5. Values these columns could not hold before (rows S3 newly allows are fine); NULLs (CHECK passes NULL, columns are NOT NULL on profiles)'
SELECT 'profiles.plan_type IS NULL' AS check_name, count(*) AS rows FROM public.profiles WHERE plan_type IS NULL
UNION ALL SELECT 'profiles.subscription_tier IS NULL', count(*) FROM public.profiles WHERE subscription_tier IS NULL
UNION ALL SELECT 'profiles.subscription_status IS NULL', count(*) FROM public.profiles WHERE subscription_status IS NULL
UNION ALL SELECT 'profiles.b2b_subscription_status IS NULL', count(*) FROM public.profiles WHERE b2b_subscription_status IS NULL;

ROLLBACK;
