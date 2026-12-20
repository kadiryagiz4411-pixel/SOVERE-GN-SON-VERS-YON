-- DRAFT (NOT APPLIED). Apply to the Sandbox project only (wnhbcljjbsmdjyyrhljd), after
-- 20261220120000_paddle_state_integrity.sql. Production is a separate decision.
--
-- AppSumo is discontinued. This migration closes the remaining database-side entitlement paths.
-- It is ADDITIVE and DESTRUCTIVE-FREE: no table, column, row, code or billing record is changed or deleted.
-- Historical migrations are untouched.
--
-- Why it is needed: the Sandbox migration set (20261216, 20261219*) deliberately does not include the
-- 20261218* migrations, and 20261219110000 does not touch redeem_appsumo_code. So on a Sandbox that only has
-- the older AppSumo migrations (20261029 / 20261030), authenticated users can still execute
-- redeem_appsumo_code(text) and the monthly refresh job still tops up "lifetime" profiles.
--
-- 1. is_appsumo_lifetime_profile() is the single predicate the database uses to exempt a profile from the
--    subscription rules (monthly refill, "lapsed" check in ai_action_reserve, set_subscription_state).
--    It now always answers false, so a legacy lifetime row gets no entitlement of its own and follows the
--    ordinary Paddle subscription rules. The signature (p_row profiles) is unchanged, so every caller keeps working.
-- 2. Every redemption / generation / refresh function for AppSumo is revoked from every client role.
--    (Only service_role can still run them, and nothing in the application calls them.)
--
-- NEEDS OWNER DECISION (not decided in code): customers who bought an AppSumo lifetime deal lose the
-- entitlement the legacy rows carried. Their rows and credit balances are untouched; if any of them should be
-- honoured, issue them a Paddle subscription instead.

CREATE OR REPLACE FUNCTION public.is_appsumo_lifetime_profile(p_row public.profiles)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT false
$$;

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'redeem_appsumo_code',
        'redeem_stacking_code',
        'generate_appsumo_codes',
        'refresh_appsumo_monthly_credits'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn.signature);
    RAISE NOTICE 'AppSumo function locked to service_role: %', fn.signature;
  END LOOP;
END
$$;

-- Verification (read-only; run after applying):
--   SELECT public.is_appsumo_lifetime_profile(p) FROM public.profiles p LIMIT 5;      -- all false
--   SELECT p.oid::regprocedure,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
--          has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec
--   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--   WHERE n.nspname = 'public' AND p.proname LIKE '%appsumo%';                         -- both false
