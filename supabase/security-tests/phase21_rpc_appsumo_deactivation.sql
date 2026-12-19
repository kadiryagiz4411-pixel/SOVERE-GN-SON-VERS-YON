-- Access tests for 20261218080000_phase21_rpc_appsumo_deactivation.sql
-- Run only on a LOCAL database that already has Phase 2 + Phase 2.1 migrations.
-- Everything runs in one transaction and is rolled back.

BEGIN;

CREATE SCHEMA IF NOT EXISTS sec_test21;
CREATE TABLE IF NOT EXISTS sec_test21.results (n serial, name text, ok boolean, detail text);
TRUNCATE sec_test21.results;
CREATE OR REPLACE FUNCTION sec_test21.check(p_name text, p_ok boolean, p_detail text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = sec_test21 AS $$
  INSERT INTO sec_test21.results (name, ok, detail) VALUES (p_name, coalesce(p_ok, false), p_detail)
$$;
GRANT USAGE ON SCHEMA sec_test21 TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sec_test21.check(text, boolean, text) TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'alice21@example.test', now()),
  ('b1000000-0000-4000-8000-000000000002', 'bob21@example.test', now())
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET
  credits_balance = 100, remaining_credits = 40, monthly_credit_limit = 40,
  credit_reset_date = now() - interval '1 day', billing_period = 'monthly',
  subscription_status = 'active', plan_type = 'pro'
WHERE user_id = 'a1000000-0000-4000-8000-000000000001';

UPDATE public.profiles SET
  credits_balance = 80, remaining_credits = 20, monthly_credit_limit = 20,
  credit_reset_date = now() - interval '1 day', billing_period = 'yearly',
  subscription_status = 'active', plan_type = 'elite'
WHERE user_id = 'b1000000-0000-4000-8000-000000000002';

-- Catalog grants
SELECT sec_test21.check('anon cannot execute consume_credit',
  NOT has_function_privilege('anon', 'public.consume_credit(uuid,integer,text)', 'EXECUTE'));
SELECT sec_test21.check('authenticated cannot execute consume_credit',
  NOT has_function_privilege('authenticated', 'public.consume_credit(uuid,integer,text)', 'EXECUTE'));
SELECT sec_test21.check('service_role can execute consume_credit',
  has_function_privilege('service_role', 'public.consume_credit(uuid,integer,text)', 'EXECUTE'));
SELECT sec_test21.check('anon cannot execute reset_monthly_credits_if_due',
  NOT has_function_privilege('anon', 'public.reset_monthly_credits_if_due(uuid)', 'EXECUTE'));
SELECT sec_test21.check('authenticated can execute reset_monthly_credits_if_due',
  has_function_privilege('authenticated', 'public.reset_monthly_credits_if_due(uuid)', 'EXECUTE'));
SELECT sec_test21.check('anon cannot execute redeem_stacking_code',
  NOT has_function_privilege('anon', 'public.redeem_stacking_code(text,uuid)', 'EXECUTE'));
SELECT sec_test21.check('authenticated cannot execute redeem_stacking_code',
  NOT has_function_privilege('authenticated', 'public.redeem_stacking_code(text,uuid)', 'EXECUTE'));
SELECT sec_test21.check('authenticated cannot execute redeem_appsumo_code',
  NOT has_function_privilege('authenticated', 'public.redeem_appsumo_code(text)', 'EXECUTE'));

-- anon blocked
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
DO $$ BEGIN
  PERFORM public.consume_credit('a1000000-0000-4000-8000-000000000001', 1, 'x');
  PERFORM sec_test21.check('anon: consume_credit denied', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test21.check('anon: consume_credit denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.reset_monthly_credits_if_due('a1000000-0000-4000-8000-000000000001');
  PERFORM sec_test21.check('anon: reset denied', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test21.check('anon: reset denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.redeem_stacking_code('X', 'a1000000-0000-4000-8000-000000000001');
  PERFORM sec_test21.check('anon: redeem_stacking denied', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test21.check('anon: redeem_stacking denied', true);
END $$;

-- authenticated cannot touch other accounts
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.reset_monthly_credits_if_due('b1000000-0000-4000-8000-000000000002');
  PERFORM sec_test21.check('authenticated: cannot reset other user', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test21.check('authenticated: cannot reset other user', true);
END $$;
DO $$ BEGIN
  PERFORM public.redeem_appsumo_code('ANY');
  PERFORM sec_test21.check('authenticated: redeem_appsumo denied', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test21.check('authenticated: redeem_appsumo denied', true);
END $$;

-- own-account SaaS monthly reset still works
SELECT sec_test21.check('authenticated: own monthly reset applies',
  public.reset_monthly_credits_if_due('a1000000-0000-4000-8000-000000000001') = 40);
RESET ROLE;
SELECT sec_test21.check('monthly reset balance persisted',
  (SELECT remaining_credits FROM public.profiles WHERE user_id = 'a1000000-0000-4000-8000-000000000001') = 40
  AND (SELECT credit_reset_date FROM public.profiles WHERE user_id = 'a1000000-0000-4000-8000-000000000001') > now());

-- yearly rollover for bob (as bob)
UPDATE public.profiles SET remaining_credits = 10, credit_reset_date = now() - interval '1 day'
WHERE user_id = 'b1000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SELECT sec_test21.check('authenticated: yearly rollover caps at 2x',
  public.reset_monthly_credits_if_due('b1000000-0000-4000-8000-000000000002') = 30);
RESET ROLE;

-- service_role consume_credit (Edge Function fallback)
UPDATE public.profiles SET credits_balance = 100
WHERE user_id = 'a1000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT sec_test21.check('service_role: consume_credit deducts',
  public.consume_credit('a1000000-0000-4000-8000-000000000001', 5, 'edge_fallback') = true);
RESET ROLE;
SELECT sec_test21.check('consume_credit balance persisted',
  (SELECT credits_balance FROM public.profiles WHERE user_id = 'a1000000-0000-4000-8000-000000000001') = 95);

-- AppSumo refresh is no-op
SET LOCAL ROLE service_role;
SELECT sec_test21.check('refresh_appsumo_monthly_credits is no-op',
  public.refresh_appsumo_monthly_credits() = 0);
RESET ROLE;

SELECT n, CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS result, name, detail
FROM sec_test21.results ORDER BY n;

DO $$
DECLARE v_failed integer; v_total integer;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok), count(*) INTO v_failed, v_total FROM sec_test21.results;
  IF v_failed > 0 THEN
    RAISE EXCEPTION '% of % phase 2.1 checks failed', v_failed, v_total;
  END IF;
  RAISE NOTICE 'All % phase 2.1 checks passed', v_total;
END $$;

ROLLBACK;
