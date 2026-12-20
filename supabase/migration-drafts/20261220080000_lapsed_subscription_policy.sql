-- DRAFT (NOT APPLIED). Apply to the Sandbox project only (wnhbcljjbsmdjyyrhljd), after 20261219120000
-- and BEFORE 20261220090000_ai_action_credit_ledger.sql (the ledger calls the helper defined here).
--
-- ONE subscription access rule for the database. It mirrors server/_lib/subscriptionPolicy.ts and
-- src/lib/subscriptionStatus.ts (the rule the browser paywall and the extension already apply):
--   lapsed = canceled | cancelled | past_due | unpaid | expired
-- A lapsed subscription is not refilled with monthly credits and its monthly credits are not
-- spendable (enforced in ai_action_reserve). Nothing is deleted: the balance, the free allowance,
-- and Single Pass credits are unaffected. (AppSumo lifetime accounts get no exemption: see 20261220130000.)
--
-- NEEDS OWNER DECISION: past_due has no grace period. To add one, remove 'past_due' from this
-- function AND from the TypeScript copies; tests/subscription-policy.test.mjs enforces that they match.

CREATE OR REPLACE FUNCTION public.billing_subscription_is_lapsed(status_input text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT lower(btrim(COALESCE(status_input, ''))) IN ('canceled', 'cancelled', 'past_due', 'unpaid', 'expired')
$$;

REVOKE ALL ON FUNCTION public.billing_subscription_is_lapsed(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_subscription_is_lapsed(text) TO authenticated, service_role;

-- Redefines reset_monthly_credits_if_due exactly as in 20261219120000_sandbox_credit_alias_sync.sql
-- plus one branch.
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

  -- Lapsed subscriptions (canceled, past_due, unpaid, expired) are not refilled: the monthly allowance
  -- belongs to a subscription that is not active. The remaining balance is kept (nothing is revoked);
  -- only the automatic refill stops. Same rule as server/_lib/subscriptionPolicy.ts.
  IF public.billing_subscription_is_lapsed(v_status) THEN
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
