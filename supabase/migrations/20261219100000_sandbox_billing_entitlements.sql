-- Sandbox billing entitlements, guest claim, and transaction idempotency.
-- Release plan: applied to the Paddle Sandbox project (wnhbcljjbsmdjyyrhljd) first. It is also a step in supabase/production-release/manifest.json and reaches Production ONLY through that bundle, after a rehearsal on a Production clone and explicit owner approval. Never `supabase db push` this file to Production directly.
-- Depends on 20261219090000_sandbox_billing_plan_compatibility.sql.
-- Create-only in this change set. Do not apply until explicitly requested.
--
-- Credit policy follows the live credit engine, not the marketing copy:
--   PLAN_CREDITS: standard 500, pro 2500, elite 5000, B2B_ENTERPRISE 10000.
--   Activation raises remaining to the plan quota and never lowers a higher balance.
--   Monthly unused credits expire. The monthly reset RPC writes remaining = quota.
--   Annual unused credits roll over through reset_monthly_credits_if_due, capped at 2x.
--   A Paddle annual renewal keeps the current remaining balance.
--   Duplicate grant keys never change remaining credits.

CREATE TABLE IF NOT EXISTS public.billing_fulfillment_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  grant_key text NOT NULL,
  user_id uuid,
  plan text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, grant_key)
);

ALTER TABLE public.billing_fulfillment_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_fulfillment_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.billing_fulfillment_keys TO service_role;

CREATE OR REPLACE FUNCTION public.billing_plan_credit_limit(plan_input text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE plan_input
    WHEN 'standard' THEN 500
    WHEN 'pro' THEN 2500
    WHEN 'elite' THEN 5000
    WHEN 'B2B_ENTERPRISE' THEN 10000
    ELSE 0
  END
$$;

CREATE OR REPLACE FUNCTION public.billing_is_paid_saas_plan(plan_input text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(plan_input, '') IN ('standard', 'pro', 'elite', 'B2B_ENTERPRISE', 'PRO_MONTHLY')
$$;

-- Sandbox profiles.id is the table PK and is not equal to profiles.user_id.
-- Prefer the Auth user_id, then fall back to id, and never pick an arbitrary OR match.
CREATE OR REPLACE FUNCTION public.billing_lock_profile(user_id_input uuid)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.profiles
  WHERE user_id = user_id_input
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT * INTO v_row
    FROM public.profiles
    WHERE id = user_id_input
    LIMIT 1
    FOR UPDATE;
  END IF;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_subscription_entitlements(
  user_id_input uuid,
  plan_input text,
  period_input text,
  status_input text,
  customer_id_input text DEFAULT NULL,
  subscription_id_input text DEFAULT NULL,
  grant_key_input text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_limit integer;
  v_remaining integer;
  v_reason text;
  v_inserted uuid;
  v_agency boolean;
  v_period text;
  v_status text;
  v_paused boolean;
BEGIN
  IF user_id_input IS NULL OR COALESCE(plan_input, '') = '' THEN
    RAISE EXCEPTION 'INVALID_SUBSCRIPTION_ENTITLEMENT' USING ERRCODE = '22023';
  END IF;

  v_limit := public.billing_plan_credit_limit(plan_input);
  IF v_limit <= 0 THEN
    RAISE EXCEPTION 'UNKNOWN_SUBSCRIPTION_PLAN' USING ERRCODE = '22023';
  END IF;

  v_period := CASE
    WHEN period_input IN ('yearly', 'annual', 'annually') THEN 'yearly'
    ELSE 'monthly'
  END;
  IF status_input IS NULL OR status_input NOT IN ('active', 'trialing') THEN
    RAISE EXCEPTION 'INVALID_SUBSCRIPTION_STATUS' USING ERRCODE = '22023';
  END IF;
  v_status := status_input;
  v_agency := plan_input = 'B2B_ENTERPRISE';

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance, 0);

  -- Local pause is an app freeze. An active/trialing Paddle re-read must not
  -- undo it, reset frozen credits, or consume the period grant key. After
  -- unpause, the same grant key must still be able to activate entitlements.
  -- Paddle past_due/paused/canceled writes happen outside this function.
  v_paused := COALESCE(v_row.subscription_status, '') = 'paused'
    OR COALESCE(v_row.is_account_paused, false);
  IF v_paused THEN
    v_status := 'paused';
  END IF;

  IF NOT v_paused AND COALESCE(grant_key_input, '') <> '' THEN
    INSERT INTO public.billing_fulfillment_keys (provider, grant_key, user_id, plan)
    VALUES ('paddle', grant_key_input, user_id_input, plan_input)
    ON CONFLICT (provider, grant_key) DO NOTHING
    RETURNING id INTO v_inserted;
  END IF;

  IF v_paused THEN
    v_reason := 'duplicate';
  ELSIF COALESCE(grant_key_input, '') <> '' AND v_inserted IS NULL THEN
    v_reason := 'duplicate';
  ELSIF NOT public.billing_is_paid_saas_plan(v_row.plan_type)
     AND NOT public.billing_is_paid_saas_plan(v_row.subscription_plan) THEN
    v_remaining := GREATEST(v_remaining, v_limit);
    v_reason := 'activation';
  ELSIF v_limit > COALESCE(v_row.monthly_credit_limit, 0) THEN
    v_remaining := GREATEST(v_remaining, v_limit);
    v_reason := 'upgrade';
  ELSIF v_limit < COALESCE(v_row.monthly_credit_limit, 0) THEN
    v_remaining := LEAST(v_remaining, v_limit);
    v_reason := 'downgrade';
  ELSIF v_period = 'yearly' THEN
    v_reason := 'annual_renewal';
  ELSE
    v_remaining := v_limit;
    v_reason := 'monthly_renewal';
  END IF;

  UPDATE public.profiles
  SET
    plan_type = plan_input,
    subscription_plan = plan_input,
    subscription_tier = CASE WHEN v_agency THEN 'enterprise' ELSE plan_input END,
    subscription_status = v_status,
    billing_period = v_period,
    monthly_credit_limit = v_limit,
    remaining_credits = v_remaining,
    credits_remaining = v_remaining,
    credits_balance = v_remaining,
    credit_reset_date = CASE
      WHEN v_reason IN ('activation', 'monthly_renewal', 'upgrade') THEN now() + interval '1 month'
      ELSE COALESCE(credit_reset_date, now() + interval '1 month')
    END,
    paddle_customer_id = COALESCE(NULLIF(customer_id_input, ''), paddle_customer_id),
    paddle_subscription_id = COALESCE(NULLIF(subscription_id_input, ''), paddle_subscription_id),
    subscription_paused_at = CASE WHEN v_status = 'paused' THEN subscription_paused_at ELSE NULL END,
    b2b_access = CASE WHEN v_agency THEN true ELSE b2b_access END,
    b2b_subscription_status = CASE WHEN v_agency THEN 'active' ELSE b2b_subscription_status END,
    is_trial_active = CASE WHEN v_agency THEN false ELSE is_trial_active END,
    updated_at = now()
  WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'reason', v_reason,
    'plan', plan_input,
    'monthly_credit_limit', v_limit,
    'remaining_credits', CASE
      WHEN v_reason = 'duplicate' THEN COALESCE(v_row.remaining_credits, v_remaining)
      ELSE v_remaining
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_single_pass(
  user_id_input uuid,
  provider_input text,
  event_id_input text,
  email_input text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_credits integer := 0;
  v_inserted uuid;
  v_provider text;
  v_key text;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;
  IF COALESCE(event_id_input, '') = '' THEN
    RAISE EXCEPTION 'SINGLE_PASS_EVENT_REQUIRED' USING ERRCODE = '22023';
  END IF;

  v_provider := COALESCE(NULLIF(provider_input, ''), 'paddle');
  v_key := 'single_pass:' || event_id_input;

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RETURN 0;
  END IF;
  v_credits := COALESCE(v_row.single_pass_credits, 0);

  INSERT INTO public.billing_fulfillment_keys (provider, grant_key, user_id, plan)
  VALUES (v_provider, v_key, user_id_input, 'single_pass')
  ON CONFLICT (provider, grant_key) DO NOTHING
  RETURNING id INTO v_inserted;

  IF v_inserted IS NULL THEN
    RETURN COALESCE(v_credits, 0);
  END IF;

  UPDATE public.profiles
  SET
    single_pass_credits = COALESCE(single_pass_credits, 0) + 1,
    plan_type = CASE
      WHEN lower(COALESCE(plan_type, 'free')) IN ('free', '', 'none', 'trial') THEN 'single_pass'
      ELSE plan_type
    END,
    subscription_plan = CASE
      WHEN lower(COALESCE(subscription_plan, 'free')) IN ('free', 'basic', '', 'none', 'trial') THEN 'single_pass'
      ELSE subscription_plan
    END,
    subscription_status = COALESCE(NULLIF(subscription_status, ''), 'active'),
    updated_at = now()
  WHERE id = v_row.id
  RETURNING single_pass_credits INTO v_credits;

  RETURN COALESCE(v_credits, 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_pending_billing(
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
  pending RECORD;
  claimed integer := 0;
  email_norm text;
  v_period text;
  v_grant text;
  v_status text;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  email_norm := lower(COALESCE(email_input, ''));
  IF email_norm = '' THEN
    SELECT lower(u.email) INTO email_norm
    FROM auth.users u
    WHERE u.id = user_id_input;
  END IF;
  IF email_norm IS NULL OR email_norm = '' THEN
    RETURN 0;
  END IF;

  IF (public.billing_lock_profile(user_id_input)).id IS NULL THEN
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
    WHERE id = rec.id AND claimed_at IS NULL;
    claimed := claimed + COALESCE(rec.credits, 1);
  END LOOP;

  FOR pending IN
    SELECT id, plan, sale_id, payment_data
    FROM public.pending_upgrades
    WHERE lower(email) = email_norm AND processed = false
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
  LOOP
    IF pending.plan = 'single_pass' THEN
      PERFORM public.grant_single_pass(
        user_id_input,
        'paddle',
        COALESCE(pending.sale_id, pending.id::text),
        email_norm
      );
      UPDATE public.pending_upgrades
      SET processed = true, processed_at = now()
      WHERE id = pending.id AND processed = false;
      claimed := claimed + 1;
    ELSIF pending.plan IN ('standard', 'pro', 'elite', 'B2B_ENTERPRISE') THEN
      v_status := COALESCE(NULLIF(pending.payment_data ->> 'status', ''), 'active');
      IF v_status NOT IN ('active', 'trialing') THEN
        UPDATE public.pending_upgrades
        SET processed = true, processed_at = now()
        WHERE id = pending.id AND processed = false;
        CONTINUE;
      END IF;
      v_period := COALESCE(pending.payment_data ->> 'period', 'monthly');
      v_grant := 'sub:' || COALESCE(pending.sale_id, pending.id::text)
        || ':' || COALESCE(NULLIF(pending.payment_data ->> 'periodStart', ''), 'current')
        || ':' || pending.plan
        || ':' || CASE WHEN v_period IN ('yearly', 'annual', 'annually') THEN 'yearly' ELSE 'monthly' END;
      PERFORM public.apply_subscription_entitlements(
        user_id_input,
        pending.plan,
        v_period,
        v_status,
        NULL,
        pending.sale_id,
        v_grant
      );
      UPDATE public.pending_upgrades
      SET processed = true, processed_at = now()
      WHERE id = pending.id AND processed = false;
      claimed := claimed + 1;
    END IF;
  END LOOP;

  RETURN claimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_pending_pass_grants(
  user_id_input uuid,
  email_input text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.claim_pending_billing(user_id_input, email_input);
END;
$$;

CREATE OR REPLACE FUNCTION public.check_pending_upgrades()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.claim_pending_billing(NEW.id, NEW.email);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.billing_plan_credit_limit(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.billing_is_paid_saas_plan(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.billing_lock_profile(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pending_billing(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grant_single_pass(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_pending_pass_grants(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_pending_upgrades() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_pending_billing(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.grant_single_pass(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_pending_pass_grants(uuid, text) TO authenticated, service_role;
