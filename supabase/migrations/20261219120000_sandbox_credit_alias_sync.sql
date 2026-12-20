-- Sandbox credit alias synchronization.
-- Release plan: applied to the Paddle Sandbox project (wnhbcljjbsmdjyyrhljd) first. It is also a step in supabase/production-release/manifest.json and reaches Production ONLY through that bundle, after a rehearsal on a Production clone and explicit owner approval. Never `supabase db push` this file to Production directly.
-- Depends on:
--   20261219090000_sandbox_billing_plan_compatibility.sql
--   20261219100000_sandbox_billing_entitlements.sql
--   20261219110000_sandbox_billing_rpc_security.sql
-- Create-only. Do not apply until explicitly requested.
--
-- Canonical rule:
--   remaining_credits is the spendable monthly / AppSumo balance.
--   credits_remaining and credits_balance are aliases of that same number.
--   single_pass_credits stays a separate one-time balance.
--   A stored remaining_credits value, including 0, wins over a stale sibling.
--   This migration does not rewrite existing profile balances.

CREATE OR REPLACE FUNCTION public.billing_canonical_monthly_credits(
  remaining_input integer,
  credits_remaining_input integer,
  credits_balance_input integer
)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT GREATEST(
    COALESCE(remaining_input, credits_remaining_input, credits_balance_input, 0),
    0
  )
$$;

REVOKE ALL ON FUNCTION public.billing_canonical_monthly_credits(integer, integer, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_profile_credit_aliases()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_source integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.remaining_credits IS DISTINCT FROM OLD.remaining_credits THEN
      v_source := NEW.remaining_credits;
    ELSIF NEW.credits_remaining IS DISTINCT FROM OLD.credits_remaining THEN
      v_source := NEW.credits_remaining;
    ELSIF NEW.credits_balance IS DISTINCT FROM OLD.credits_balance THEN
      v_source := NEW.credits_balance;
    END IF;
  END IF;

  IF v_source IS NOT NULL THEN
    NEW.remaining_credits := GREATEST(COALESCE(v_source, 0), 0);
    NEW.credits_remaining := NEW.remaining_credits;
    NEW.credits_balance := NEW.remaining_credits;
  ELSE
    NEW.credits_remaining := COALESCE(NEW.credits_remaining, NEW.remaining_credits, NEW.credits_balance, 0);
    NEW.remaining_credits := COALESCE(NEW.remaining_credits, NEW.credits_remaining, 0);
    NEW.credits_balance := COALESCE(NEW.credits_balance, NEW.remaining_credits);
  END IF;

  -- Verified live requirements from 20260902_appsumo_stacking_engine.sql.
  -- These keep existing BYOK key aliases, pause flags, and reset-date aliases.
  NEW.credits_reset_at := COALESCE(NEW.credits_reset_at, NEW.credit_reset_date);
  NEW.credit_reset_date := COALESCE(NEW.credit_reset_date, NEW.credits_reset_at);

  IF NEW.encrypted_openai_key IS NULL AND NEW.custom_openai_key IS NOT NULL THEN
    NEW.encrypted_openai_key := NEW.custom_openai_key;
  END IF;
  IF NEW.custom_openai_key IS NULL AND NEW.encrypted_openai_key IS NOT NULL THEN
    NEW.custom_openai_key := NEW.encrypted_openai_key;
  END IF;
  IF NEW.is_account_paused IS TRUE THEN
    NEW.subscription_status := 'paused';
  ELSIF NEW.subscription_status = 'paused' THEN
    NEW.is_account_paused := TRUE;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_profile_credit_aliases() FROM PUBLIC, anon, authenticated;

-- Trigger name sorts before zz_guard_profile_entitlements, so PostgreSQL runs
-- alias sync first and the entitlement guard last. The guard therefore sees the
-- post-sync row and can revert unauthorized credit or pause writes.
DROP TRIGGER IF EXISTS trg_sync_profile_credit_aliases ON public.profiles;
CREATE TRIGGER trg_sync_profile_credit_aliases
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_profile_credit_aliases();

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

  _current_balance := public.billing_canonical_monthly_credits(
    v_row.remaining_credits,
    v_row.credits_remaining,
    v_row.credits_balance
  );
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

CREATE OR REPLACE FUNCTION public.consume_credit(
  _user_id uuid,
  _amount integer DEFAULT 1,
  _reason text DEFAULT 'cv_optimization'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_balance integer;
BEGIN
  IF _user_id IS NULL OR _amount IS NULL OR _amount < 1 THEN
    RETURN FALSE;
  END IF;

  v_row := public.billing_lock_profile(_user_id);
  IF v_row.id IS NULL THEN
    RETURN FALSE;
  END IF;

  v_balance := public.billing_canonical_monthly_credits(
    v_row.remaining_credits,
    v_row.credits_remaining,
    v_row.credits_balance
  );
  IF v_balance < _amount THEN
    RETURN FALSE;
  END IF;

  UPDATE public.profiles
  SET remaining_credits = v_balance - _amount,
      credits_remaining = v_balance - _amount,
      credits_balance = v_balance - _amount,
      updated_at = now()
  WHERE id = v_row.id;

  INSERT INTO public.credit_transactions (
    user_id, amount, balance_after, transaction_type, reference_type, description
  ) VALUES (
    _user_id,
    -_amount,
    v_balance - _amount,
    'debit',
    'feature',
    _reason
  );

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_credit(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_credit(uuid, integer, text) TO service_role;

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

  v_remaining := public.billing_canonical_monthly_credits(
    v_row.remaining_credits,
    v_row.credits_remaining,
    v_row.credits_balance
  );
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

  v_remaining := public.billing_canonical_monthly_credits(
    v_row.remaining_credits,
    v_row.credits_remaining,
    v_row.credits_balance
  );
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
    SET
      remaining_credits = v_remaining,
      credits_remaining = v_remaining,
      credits_balance   = v_remaining,
      credit_reset_date = now() + interval '1 month',
      updated_at        = now()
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
