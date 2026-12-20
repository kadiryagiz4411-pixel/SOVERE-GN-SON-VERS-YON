-- Sandbox entitlement RPC security.
-- Release plan: applied to the Paddle Sandbox project (wnhbcljjbsmdjyyrhljd) first. It is also a step in supabase/production-release/manifest.json and reaches Production ONLY through that bundle, after a rehearsal on a Production clone and explicit owner approval. Never `supabase db push` this file to Production directly.
-- Depends on:
--   20261219090000_sandbox_billing_plan_compatibility.sql
--   20261219100000_sandbox_billing_entitlements.sql
-- Create-only. Do not apply until explicitly requested.
--
-- This is the Sandbox-minimal subset of Phase 2 / Phase 2.1:
--   keep authenticated deduct, claim, and monthly reset for the caller's own account
--   lock grant_single_pass and consume_credit to service_role
--   add the missing profile entitlement guard
-- AppSumo redemption rewrites and Phase 2.1 reset-body replacement are omitted
-- so the live Sandbox credit engine, including its existing AppSumo branch, stays intact.

-- ─── Request identity ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.billing_request_is_end_user()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
      ''
    ) IN ('anon', 'authenticated') THEN true
    WHEN coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
      ''
    ) = '' THEN auth.uid() IS NOT NULL
    ELSE false
  END
$$;

REVOKE ALL ON FUNCTION public.billing_request_is_end_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_request_is_end_user() TO service_role;

-- ─── Profile entitlement guard ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_profile_entitlements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  protected CONSTANT text[] := ARRAY[
    'id', 'user_id',
    'plan_type', 'plan_tier', 'tier', 'subscription_plan', 'subscription_tier',
    'subscription_status', 'subscription_expires_at', 'billing_period',
    'subscription_paused_at', 'subscription_pause_until', 'subscription_pause_reason',
    'is_account_paused',
    'credits', 'credits_balance', 'credits_limit', 'credits_remaining',
    'remaining_credits', 'monthly_credit_limit', 'credit_reset_date',
    'credits_reset_at', 'last_usage_reset', 'daily_proposals_used',
    'bonus_credits', 'single_pass_credits', 'free_credits_granted',
    'free_proposals_left', 'free_cvs_left',
    'paddle_customer_id', 'paddle_subscription_id', 'paddle_transaction_id',
    'ls_customer_id', 'ls_subscription_id', 'polar_customer_id', 'polar_subscription_id',
    'appsumo_plan', 'appsumo_tier', 'appsumo_codes_count', 'is_appsumo',
    'b2b_access', 'b2b_features_enabled', 'b2b_subscription_status',
    'apply_queue_access', 'byok_unlocked', 'org_id', 'org_role',
    'is_trial_active', 'trial_started_at', 'trial_ends_at', 'trial_claimed', 'has_used_trial',
    'referral_reward_at', 'referral_count'
  ];
  v_new jsonb;
  v_old jsonb;
  v_keep jsonb := '{}'::jsonb;
  v_col text;
  v_default text;
  v_value jsonb;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    FOR v_col, v_default IN
      SELECT a.attname::text, pg_get_expr(d.adbin, d.adrelid)
      FROM pg_attribute a
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = TG_RELID
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.attname::text = ANY (protected)
        AND a.attname::text <> 'user_id'
    LOOP
      IF v_default IS NULL THEN
        v_value := 'null'::jsonb;
      ELSE
        EXECUTE format('SELECT to_jsonb(%s)', v_default) INTO v_value;
      END IF;
      v_keep := v_keep || jsonb_build_object(v_col, v_value);
    END LOOP;
    RETURN jsonb_populate_record(NEW, v_keep);
  END IF;

  v_new := to_jsonb(NEW);
  v_old := to_jsonb(OLD);
  FOREACH v_col IN ARRAY protected LOOP
    CONTINUE WHEN NOT (v_new ? v_col);
    CONTINUE WHEN (v_new -> v_col) IS NOT DISTINCT FROM (v_old -> v_col);
    CONTINUE WHEN v_col = 'subscription_status'
      AND (v_old ->> v_col, v_new ->> v_col) IN (('active', 'paused'), ('paused', 'active'));
    CONTINUE WHEN v_col = 'is_trial_active' AND (v_new -> v_col) = 'false'::jsonb;
    CONTINUE WHEN v_col = 'b2b_subscription_status'
      AND v_new ->> v_col = 'canceled'
      AND (v_old ->> v_col) IS DISTINCT FROM 'active';
    v_keep := v_keep || jsonb_build_object(v_col, v_old -> v_col);
  END LOOP;

  IF v_keep = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  RETURN jsonb_populate_record(NEW, v_keep);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_profile_entitlements() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_guard_profile_entitlements ON public.profiles;
CREATE TRIGGER zz_guard_profile_entitlements
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_entitlements();

-- ─── grant_single_pass / apply_subscription_entitlements: service role only ──

REVOKE ALL ON FUNCTION public.grant_single_pass(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_single_pass(uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.billing_lock_profile(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.claim_pending_billing(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_billing(uuid, text) TO service_role;

-- ─── apply_credit_change: own-account deductions only ────────────────────────

CREATE OR REPLACE FUNCTION public.apply_credit_change(
  _user_id uuid,
  _amount integer,
  _transaction_type text,
  _reference_type text DEFAULT NULL,
  _reference_id text DEFAULT NULL,
  _description text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  _current_balance integer;
  _new_balance integer;
BEGIN
  IF _user_id IS NULL OR _amount IS NULL THEN
    RAISE EXCEPTION 'INVALID_CREDIT_CHANGE' USING ERRCODE = '22023';
  END IF;

  IF public.billing_request_is_end_user() THEN
    IF auth.uid() IS DISTINCT FROM _user_id THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF _amount >= 0 THEN
      RAISE EXCEPTION 'CREDIT_GRANT_REQUIRES_SERVICE_ROLE' USING ERRCODE = '42501';
    END IF;
  END IF;

  v_row := public.billing_lock_profile(_user_id);
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  _current_balance := COALESCE(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance, 0);
  _new_balance := _current_balance + _amount;

  IF _new_balance < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREDITS';
  END IF;

  UPDATE public.profiles
  SET remaining_credits = _new_balance,
      credits_remaining = _new_balance,
      credits_balance = _new_balance,
      updated_at = now()
  WHERE id = v_row.id;

  INSERT INTO public.credit_transactions (
    user_id,
    amount,
    balance_after,
    transaction_type,
    reference_type,
    reference_id,
    description
  ) VALUES (
    _user_id,
    _amount,
    _new_balance,
    _transaction_type,
    _reference_type,
    _reference_id,
    _description
  );

  RETURN _new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_credit_change(uuid, integer, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_credit_change(uuid, integer, text, text, text, text) TO authenticated, service_role;

-- ─── claim_pending_pass_grants: own account; session email ignored ────────────

CREATE OR REPLACE FUNCTION public.claim_pending_pass_grants(
  user_id_input uuid,
  email_input text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  email_norm text;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  IF public.billing_request_is_end_user() THEN
    IF auth.uid() IS DISTINCT FROM user_id_input THEN
      RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT lower(u.email) INTO email_norm
    FROM auth.users u
    WHERE u.id = user_id_input
      AND u.email_confirmed_at IS NOT NULL;
  ELSE
    email_norm := lower(COALESCE(email_input, ''));
    IF email_norm = '' THEN
      SELECT lower(u.email) INTO email_norm
      FROM auth.users u
      WHERE u.id = user_id_input;
    END IF;
  END IF;

  IF email_norm IS NULL OR email_norm = '' THEN
    RETURN 0;
  END IF;

  RETURN public.claim_pending_billing(user_id_input, email_norm);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_pass_grants(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pending_pass_grants(uuid, text) TO authenticated, service_role;

-- ─── deduct_monthly_credit: own account, positive amounts ────────────────────

CREATE OR REPLACE FUNCTION public.deduct_monthly_credit(
  user_id_input uuid,
  amount_input integer DEFAULT 1
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_remaining integer := 0;
  v_pass integer := 0;
BEGIN
  IF amount_input IS NULL OR amount_input < 1 THEN
    RAISE EXCEPTION 'INVALID_CREDIT_AMOUNT' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM user_id_input THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  PERFORM public.reset_monthly_credits_if_due(user_id_input);

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RETURN FALSE;
  END IF;
  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance, 0);
  v_pass := COALESCE(v_row.single_pass_credits, 0);

  IF v_remaining >= amount_input THEN
    UPDATE public.profiles
    SET remaining_credits = v_remaining - amount_input,
        credits_remaining = v_remaining - amount_input,
        credits_balance = v_remaining - amount_input,
        updated_at = now()
    WHERE id = v_row.id;
    RETURN TRUE;
  END IF;

  IF v_pass >= 1 THEN
    UPDATE public.profiles
    SET single_pass_credits = GREATEST(COALESCE(single_pass_credits, 0) - 1, 0),
        updated_at = now()
    WHERE id = v_row.id;
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_monthly_credit(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_monthly_credit(uuid, integer) TO authenticated, service_role;

-- ─── consume_credit: service_role only ───────────────────────────────────────

REVOKE ALL ON FUNCTION public.consume_credit(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) TO service_role;

-- ─── reset_monthly_credits_if_due: keep live engine, add own-account check ───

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
  v_appsumo     boolean;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  IF public.billing_request_is_end_user()
     AND auth.uid() IS DISTINCT FROM user_id_input THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RETURN 0;
  END IF;

  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance, 0);
  v_limit     := COALESCE(v_row.monthly_credit_limit, 0);
  v_period    := COALESCE(v_row.billing_period, 'monthly');
  v_status    := COALESCE(v_row.subscription_status, 'active');
  v_appsumo   := public.is_appsumo_lifetime_profile(v_row);

  IF v_row.credit_reset_date IS NULL OR v_row.credit_reset_date > now() THEN
    RETURN v_remaining;
  END IF;

  -- Paused accounts keep their current remaining balance, including AppSumo.
  IF v_status = 'paused' OR COALESCE(v_row.is_account_paused, false) THEN
    UPDATE public.profiles
    SET
      remaining_credits = v_remaining,
      credits_remaining = v_remaining,
      credits_balance   = v_remaining,
      credit_reset_date = now() + interval '1 month',
      updated_at        = now()
    WHERE id = v_row.id;
    RETURN v_remaining;
  END IF;

  IF v_appsumo THEN
    IF v_limit <= 0 THEN
      v_limit := public.appsumo_monthly_quota(v_row.appsumo_tier, v_row.appsumo_plan);
    END IF;
    UPDATE public.profiles
    SET
      remaining_credits    = v_limit,
      credits_remaining    = v_limit,
      credits_balance      = v_limit,
      monthly_credit_limit = v_limit,
      credit_reset_date    = now() + interval '1 month',
      updated_at           = now()
    WHERE id = v_row.id;
    RETURN v_limit;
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

REVOKE ALL ON FUNCTION public.check_pending_upgrades() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_entitlements() FROM PUBLIC, anon, authenticated;
