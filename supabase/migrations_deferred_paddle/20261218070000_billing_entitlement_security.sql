-- Billing entitlement security (required before Paddle production).
--
-- 1. Signed-in users can no longer change their own plan, credits, billing IDs,
--    trial, AppSumo, B2B or organization fields through the Data API.
-- 2. grant_single_pass: service role only.
-- 3. apply_credit_change: signed-in users may only deduct from their own account.
-- 4. claim_pending_pass_grants: only for the caller's own account and its
--    confirmed email; the email argument is ignored.
-- 5. deduct_monthly_credit: own account only, positive amounts only.
--
-- Additive: no tables, columns or data change. Service-role billing code,
-- SECURITY DEFINER functions, Edge Functions and admins are unaffected.
-- Rollback instructions are at the end of this file.

-- ─── Request identity ────────────────────────────────────────────────────────

-- True when the current Data API request carries an end-user JWT (anon or
-- authenticated). Service-role requests, auth triggers and direct database
-- sessions return false. Works inside SECURITY DEFINER functions, where
-- current_user is the function owner.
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

-- ─── 1. Profile entitlement guard ────────────────────────────────────────────

-- Runs as the statement's role (SECURITY INVOKER). Only statements issued as
-- anon/authenticated are filtered; billing RPCs run as their owner and the
-- webhook runs as service_role, so they pass through untouched.
-- UPDATE: protected columns keep their old value, except the self-service
--   transitions the app performs (pause/unpause, ending a trial).
-- INSERT: protected columns are reset to their column defaults.
CREATE OR REPLACE FUNCTION public.guard_profile_entitlements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  protected CONSTANT text[] := ARRAY[
    -- identity
    'id', 'user_id',
    -- plan and subscription
    'plan_type', 'plan_tier', 'tier', 'subscription_plan', 'subscription_tier',
    'subscription_status', 'subscription_expires_at', 'billing_period',
    'subscription_paused_at', 'subscription_pause_until', 'subscription_pause_reason',
    'is_account_paused',
    -- credits and allowances
    'credits', 'credits_balance', 'credits_limit', 'credits_remaining',
    'remaining_credits', 'monthly_credit_limit', 'credit_reset_date',
    'credits_reset_at', 'last_usage_reset', 'daily_proposals_used',
    'bonus_credits', 'single_pass_credits', 'free_credits_granted',
    'free_proposals_left', 'free_cvs_left',
    -- payment provider IDs
    'paddle_customer_id', 'paddle_subscription_id', 'paddle_transaction_id',
    'ls_customer_id', 'ls_subscription_id', 'polar_customer_id', 'polar_subscription_id',
    -- AppSumo
    'appsumo_plan', 'appsumo_tier', 'appsumo_codes_count', 'is_appsumo',
    -- feature access, B2B and organizations
    'b2b_access', 'b2b_features_enabled', 'b2b_subscription_status',
    'apply_queue_access', 'byok_unlocked', 'org_id', 'org_role',
    -- trials
    'is_trial_active', 'trial_started_at', 'trial_ends_at', 'trial_claimed', 'has_used_trial',
    -- referral rewards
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
    -- Account freeze toggle (Settings → Freeze / Pause account).
    CONTINUE WHEN v_col = 'subscription_status'
      AND (v_old ->> v_col, v_new ->> v_col) IN (('active', 'paused'), ('paused', 'active'));
    -- Ending a trial early (B2B trial expiry in useB2BTrial).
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

-- "zz_" so it fires after every other BEFORE trigger on profiles and also
-- reverts protected values those triggers derived from the user's input.
DROP TRIGGER IF EXISTS zz_guard_profile_entitlements ON public.profiles;
CREATE TRIGGER zz_guard_profile_entitlements
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_entitlements();

-- ─── 2. grant_single_pass: service role only ─────────────────────────────────

REVOKE ALL ON FUNCTION public.grant_single_pass(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_single_pass(uuid, text, text, text) TO service_role;

-- ─── 3. apply_credit_change: users deduct from themselves only ──────────────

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

  SELECT credits_balance INTO _current_balance
  FROM public.profiles
  WHERE user_id = _user_id
  FOR UPDATE;

  IF _current_balance IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  _new_balance := _current_balance + _amount;

  IF _new_balance < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_CREDITS';
  END IF;

  UPDATE public.profiles
  SET credits_balance = _new_balance,
      updated_at = now()
  WHERE user_id = _user_id;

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

-- ─── 4. claim_pending_pass_grants: own account, confirmed email ─────────────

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
  rec RECORD;
  claimed integer := 0;
  email_norm text;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM user_id_input THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- email_input is ignored: passes bind only to the account's own confirmed email.
  SELECT lower(u.email) INTO email_norm
  FROM auth.users u
  WHERE u.id = user_id_input
    AND u.email_confirmed_at IS NOT NULL;
  IF email_norm IS NULL OR email_norm = '' THEN
    RETURN 0;
  END IF;

  -- grant_single_pass silently skips a missing profile; keep the grant pending.
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE user_id = user_id_input OR id = user_id_input
  ) THEN
    RETURN 0;
  END IF;

  FOR rec IN
    SELECT id, event_id, provider, credits
    FROM public.pending_pass_grants
    WHERE lower(email) = email_norm AND claimed_at IS NULL
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.grant_single_pass(user_id_input, rec.provider, rec.event_id, email_norm);
    UPDATE public.pending_pass_grants
    SET claimed_at = now(), claimed_by = user_id_input
    WHERE id = rec.id;
    claimed := claimed + COALESCE(rec.credits, 1);
  END LOOP;

  UPDATE public.pending_upgrades
  SET processed = true, processed_at = now()
  WHERE lower(email) = email_norm
    AND processed = false
    AND plan = 'single_pass';

  RETURN claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_pass_grants(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pending_pass_grants(uuid, text) TO authenticated, service_role;

-- ─── 5. deduct_monthly_credit: own account, positive amounts ────────────────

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

  SELECT COALESCE(remaining_credits, 0), COALESCE(single_pass_credits, 0)
  INTO v_remaining, v_pass
  FROM public.profiles
  WHERE user_id = user_id_input OR id = user_id_input
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_remaining >= amount_input THEN
    UPDATE public.profiles
    SET remaining_credits = remaining_credits - amount_input,
        updated_at = now()
    WHERE user_id = user_id_input OR id = user_id_input;
    RETURN TRUE;
  END IF;

  IF v_pass >= 1 THEN
    UPDATE public.profiles
    SET single_pass_credits = GREATEST(COALESCE(single_pass_credits, 0) - 1, 0),
        updated_at = now()
    WHERE user_id = user_id_input OR id = user_id_input;
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_monthly_credit(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_monthly_credit(uuid, integer) TO authenticated, service_role;

-- ─── Rollback ────────────────────────────────────────────────────────────────
-- Run as a new migration (never edit this one). Restores the previous behavior,
-- including the vulnerabilities above.
--
--   DROP TRIGGER IF EXISTS zz_guard_profile_entitlements ON public.profiles;
--   DROP FUNCTION IF EXISTS public.guard_profile_entitlements();
--
--   GRANT EXECUTE ON FUNCTION public.grant_single_pass(uuid, text, text, text) TO PUBLIC;
--   GRANT EXECUTE ON FUNCTION public.apply_credit_change(uuid, integer, text, text, text, text) TO PUBLIC, anon;
--   GRANT EXECUTE ON FUNCTION public.claim_pending_pass_grants(uuid, text) TO PUBLIC, anon;
--   GRANT EXECUTE ON FUNCTION public.deduct_monthly_credit(uuid, integer) TO PUBLIC, anon;
--
--   Then re-run the previous bodies verbatim:
--     apply_credit_change        from 20260401221257_150aa29f-360f-49a6-ad21-7062360ff5fe.sql
--     claim_pending_pass_grants  from 202611140001_single_pass_billing.sql
--     deduct_monthly_credit      from 202611140001_single_pass_billing.sql
--
--   DROP FUNCTION IF EXISTS public.billing_request_is_end_user();
--   (only after the three bodies above are restored, since they call it)
