-- Phase 2.1: lock remaining entitlement RPCs + deactivate AppSumo redemption.
-- Additive. Does not drop tables/columns. Does not change Phase 2 migration.
-- Depends on public.billing_request_is_end_user() from 20261218070000.

-- ─── 1. consume_credit: service_role only ────────────────────────────────────

REVOKE ALL ON FUNCTION public.consume_credit(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) TO service_role;

-- ─── 2. reset_monthly_credits_if_due: own account for end users; SaaS only ───

CREATE OR REPLACE FUNCTION public.reset_monthly_credits_if_due(user_id_input uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row         public.profiles%ROWTYPE;
  v_limit       integer;
  v_remaining   integer;
  v_new_balance integer;
  v_period      text;
  v_status      text;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  IF public.billing_request_is_end_user()
     AND auth.uid() IS DISTINCT FROM user_id_input THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_row
  FROM public.profiles
  WHERE user_id = user_id_input OR id = user_id_input
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_balance, 0);
  v_limit     := COALESCE(v_row.monthly_credit_limit, 0);
  v_period    := COALESCE(v_row.billing_period, 'monthly');
  v_status    := COALESCE(v_row.subscription_status, 'active');

  -- SaaS only. AppSumo lifetime refill branch removed (product discontinued).

  IF v_row.credit_reset_date IS NULL OR v_row.credit_reset_date > now() THEN
    RETURN v_remaining;
  END IF;

  IF v_status = 'paused' THEN
    UPDATE public.profiles
    SET credit_reset_date = now() + interval '1 month', updated_at = now()
    WHERE id = v_row.id;
    RETURN v_remaining;
  END IF;

  IF v_limit <= 0 THEN
    UPDATE public.profiles
    SET credit_reset_date = now() + interval '1 month', updated_at = now()
    WHERE id = v_row.id;
    RETURN v_remaining;
  END IF;

  IF v_period IN ('yearly', 'annual', 'annually') THEN
    v_new_balance := LEAST(v_remaining + v_limit, v_limit * 2);
  ELSE
    v_new_balance := v_limit;
  END IF;

  UPDATE public.profiles
  SET
    remaining_credits = v_new_balance,
    credits_remaining = v_new_balance,
    credits_balance   = v_new_balance,
    credit_reset_date = now() + interval '1 month',
    updated_at        = now()
  WHERE id = v_row.id;

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_monthly_credits_if_due(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_monthly_credits_if_due(uuid) TO authenticated, service_role;

-- ─── 3. Disable AppSumo redemption RPCs ──────────────────────────────────────

CREATE OR REPLACE FUNCTION public.redeem_stacking_code(
  input_code text,
  target_user_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN 'disabled';
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_appsumo_code(code_input text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN jsonb_build_object(
    'success', false,
    'error', 'disabled',
    'message', 'AppSumo redemption is no longer available.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_appsumo_monthly_credits()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_appsumo_codes(p_count integer, p_tier_level integer)
RETURNS TABLE(code text, tier_level integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'APPSUMO_DISABLED' USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_stacking_code(text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.redeem_appsumo_code(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.refresh_appsumo_monthly_credits() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_appsumo_codes(integer, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Keep service_role able to call the no-op refresh if an old cron still fires.
GRANT EXECUTE ON FUNCTION public.refresh_appsumo_monthly_credits() TO service_role;

-- Unschedule AppSumo monthly refill cron when pg_cron is present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('refresh-appsumo-monthly-credits');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- ─── Rollback ────────────────────────────────────────────────────────────────
-- New migration only. Restore prior bodies from:
--   consume_credit grants: GRANT EXECUTE ... TO PUBLIC
--   reset_monthly_credits_if_due: 20261028_fix_missing_profiles_cols_and_rpc.sql
--     + GRANT TO anon, authenticated, service_role
--   redeem_stacking_code: 20260902_appsumo_stacking_engine.sql
--   redeem_appsumo_code: 20261030_appsumo_code_tier_level.sql
--   refresh_appsumo_monthly_credits + cron: 20261022_appsumo_lifetime_credit_reset.sql
--   generate_appsumo_codes: 20261030_appsumo_code_tier_level.sql
