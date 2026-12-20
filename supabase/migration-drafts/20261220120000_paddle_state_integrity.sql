-- ============================================================================
-- DRAFT (NOT APPLIED). Apply to the Sandbox project only (wnhbcljjbsmdjyyrhljd).
-- Order: 20261219090000 .. 20261219120000, then 20261220080000_lapsed_subscription_policy.sql,
-- 20261220090000_ai_action_credit_ledger.sql, 20261220100000_b2b_rpc_caller_authorization.sql,
-- then this file. Never apply to Production without a separate review.
--
-- Paddle fulfillment integrity. No new tables: two columns on profiles, the existing
-- billing_fulfillment_keys / pending_upgrades / pending_pass_grants tables, and RPCs that do the
-- check and the write in ONE transaction under the profile row lock.
--
--   1. Stale-state protection. Paddle's subscription `updated_at` is stored as
--      profiles.paddle_subscription_version. An older state can never overwrite a newer one,
--      even when two webhook deliveries run at the same time (the loser waits on the row lock,
--      then sees the newer version and does nothing).
--   2. Paddle pause vs app pause. profiles.paddle_subscription_status remembers the last state
--      Paddle reported. A pause that Paddle caused is lifted by a Paddle resume. A pause the user
--      chose in the app (is_account_paused, or status 'paused' without a Paddle pause) is kept.
--   3. Refunds and chargebacks. A refunded or charged-back billing period gets a marker row
--      ('refund:' || grant key) in billing_fulfillment_keys. That period grants no benefits and, if it
--      is the current period, the subscription is moved to 'canceled'. Later paid periods activate
--      normally. Credits are never clawed back: a lapsed subscription simply cannot spend monthly
--      credits (see billing_subscription_is_lapsed). A refunded Single Pass takes back one pass credit
--      only if one is left; a pass that was already used is not recovered.
--   4. Guest purchases. The Paddle customer id is kept in the queued purchase and written to the
--      profile when the purchase is claimed. A purchase can only be claimed by the account whose
--      CONFIRMED Auth email matches; the caller can no longer influence which email is used.
--   5. Integrity. Unique indexes on Paddle customer / subscription ids (the migration stops with a
--      clear error, printing counts only, if duplicates already exist).
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS paddle_subscription_status  text,
  ADD COLUMN IF NOT EXISTS paddle_subscription_version timestamptz,
  ADD COLUMN IF NOT EXISTS app_paused                  boolean NOT NULL DEFAULT false;

-- Accounts that are paused today cannot be told apart (Paddle vs app), so they are treated as app pauses:
-- the conservative choice, never auto-resumed. NOTE: the 20261219120000 alias trigger keeps
-- is_account_paused and subscription_status='paused' in lock-step, so is_account_paused cannot carry
-- the app-pause intent; app_paused does.
UPDATE public.profiles SET app_paused = true
 WHERE app_paused = false AND (COALESCE(is_account_paused, false) OR subscription_status = 'paused');

DO $$
DECLARE
  v_sub_dupes bigint;
  v_cust_dupes bigint;
BEGIN
  SELECT count(*) INTO v_sub_dupes FROM (
    SELECT paddle_subscription_id FROM public.profiles
    WHERE paddle_subscription_id IS NOT NULL AND paddle_subscription_id <> ''
    GROUP BY paddle_subscription_id HAVING count(*) > 1) d;
  SELECT count(*) INTO v_cust_dupes FROM (
    SELECT paddle_customer_id FROM public.profiles
    WHERE paddle_customer_id IS NOT NULL AND paddle_customer_id <> ''
    GROUP BY paddle_customer_id HAVING count(*) > 1) d;
  IF v_sub_dupes > 0 OR v_cust_dupes > 0 THEN
    RAISE EXCEPTION 'DUPLICATE_PADDLE_IDS: % duplicated subscription ids, % duplicated customer ids. Resolve them before applying this migration.',
      v_sub_dupes, v_cust_dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_paddle_subscription_id_uidx
  ON public.profiles (paddle_subscription_id)
  WHERE paddle_subscription_id IS NOT NULL AND paddle_subscription_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS profiles_paddle_customer_id_uidx
  ON public.profiles (paddle_customer_id)
  WHERE paddle_customer_id IS NOT NULL AND paddle_customer_id <> '';

-- ─── apply_subscription_entitlements: version guard, refund marker, Paddle resume ──────────────
-- Same behaviour as 20261219100000 plus the three additions; one new optional argument.
DROP FUNCTION IF EXISTS public.apply_subscription_entitlements(uuid, text, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.apply_subscription_entitlements(
  user_id_input uuid,
  plan_input text,
  period_input text,
  status_input text,
  customer_id_input text DEFAULT NULL,
  subscription_id_input text DEFAULT NULL,
  grant_key_input text DEFAULT NULL,
  version_input timestamptz DEFAULT NULL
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
  v_paddle_paused boolean;
  v_same_sub boolean;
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

  v_same_sub := COALESCE(subscription_id_input, '') <> ''
    AND v_row.paddle_subscription_id = subscription_id_input;

  -- 1. Stale state: this snapshot of the subscription is older than the one already applied.
  IF version_input IS NOT NULL
     AND v_same_sub
     AND v_row.paddle_subscription_version IS NOT NULL
     AND version_input < v_row.paddle_subscription_version THEN
    RETURN jsonb_build_object('reason', 'stale', 'applied', false);
  END IF;

  -- 2. This billing period was refunded or charged back: it grants nothing.
  IF COALESCE(grant_key_input, '') <> '' AND EXISTS (
    SELECT 1 FROM public.billing_fulfillment_keys
    WHERE provider = 'paddle' AND grant_key = 'refund:' || grant_key_input
  ) THEN
    RETURN jsonb_build_object('reason', 'refunded', 'applied', false);
  END IF;

  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance, 0);

  -- 3. Pause handling. A pause that Paddle reported is lifted by this active/trialing event.
  --    A pause the user chose in the app (flag, or a 'paused' status Paddle did not cause) is kept:
  --    it must not be undone, reset frozen credits, or consume the period grant key.
  v_paddle_paused := COALESCE(v_row.paddle_subscription_status, '') = 'paused';
  v_paused := COALESCE(v_row.app_paused, false)
    OR (COALESCE(v_row.subscription_status, '') = 'paused' AND NOT v_paddle_paused);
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
    -- Never take an id another account already holds (unique indexes); keep the existing value instead.
    paddle_customer_id = CASE
      WHEN COALESCE(customer_id_input, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM public.profiles o WHERE o.paddle_customer_id = customer_id_input AND o.id <> v_row.id)
      THEN customer_id_input ELSE paddle_customer_id END,
    paddle_subscription_id = CASE
      WHEN COALESCE(subscription_id_input, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM public.profiles o WHERE o.paddle_subscription_id = subscription_id_input AND o.id <> v_row.id)
      THEN subscription_id_input ELSE paddle_subscription_id END,
    paddle_subscription_status = status_input,
    paddle_subscription_version = COALESCE(version_input, paddle_subscription_version),
    is_account_paused = v_paused,
    app_paused = v_paused,
    subscription_paused_at = CASE WHEN v_status = 'paused' THEN subscription_paused_at ELSE NULL END,
    b2b_access = CASE WHEN v_agency THEN true ELSE b2b_access END,
    b2b_subscription_status = CASE WHEN v_agency THEN 'active' ELSE b2b_subscription_status END,
    is_trial_active = CASE WHEN v_agency THEN false ELSE is_trial_active END,
    updated_at = now()
  WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'reason', v_reason,
    'applied', true,
    'paused', v_paused,
    'plan', plan_input,
    'monthly_credit_limit', v_limit,
    'remaining_credits', CASE
      WHEN v_reason = 'duplicate' THEN COALESCE(v_row.remaining_credits, v_remaining)
      ELSE v_remaining
    END
  );
END;
$$;

-- ─── set_subscription_state: past_due / paused / canceled, guarded ──────────────────────────────
CREATE OR REPLACE FUNCTION public.set_subscription_state(
  user_id_input uuid,
  status_input text,
  subscription_id_input text DEFAULT NULL,
  version_input timestamptz DEFAULT NULL,
  agency_input boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_paddle_paused boolean;
BEGIN
  IF user_id_input IS NULL OR status_input IS NULL OR status_input NOT IN ('past_due', 'paused', 'canceled') THEN
    RAISE EXCEPTION 'INVALID_SUBSCRIPTION_STATUS' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Legacy AppSumo lifetime accounts: is_appsumo_lifetime_profile() answers from the registry (20261221010000), so this
  -- branch is dead once that migration is applied. It is kept so this file stays valid on its own.
  IF public.is_appsumo_lifetime_profile(v_row) THEN
    RETURN jsonb_build_object('result', 'appsumo_skipped');
  END IF;

  -- Only the subscription this profile currently runs on may change its state. A late event for an
  -- older or different subscription (for example the one replaced by a new purchase) is ignored, and so
  -- is a state for a subscription that never granted anything here.
  IF COALESCE(subscription_id_input, '') = '' THEN
    RETURN jsonb_build_object('result', 'not_current_subscription');
  END IF;
  IF v_row.paddle_subscription_id IS NULL THEN
    -- A paid profile that never stored its subscription id (older fulfillment) adopts it here, so a
    -- cancellation is never silently dropped for it. A profile that is not on a paid plan ignores it.
    IF NOT (public.billing_is_paid_saas_plan(v_row.plan_type) OR public.billing_is_paid_saas_plan(v_row.subscription_plan)) THEN
      RETURN jsonb_build_object('result', 'not_current_subscription');
    END IF;
  ELSIF v_row.paddle_subscription_id <> subscription_id_input THEN
    RETURN jsonb_build_object('result', 'not_current_subscription');
  END IF;

  IF version_input IS NOT NULL
     AND v_row.paddle_subscription_version IS NOT NULL
     AND version_input < v_row.paddle_subscription_version THEN
    RETURN jsonb_build_object('result', 'stale');
  END IF;

  v_paddle_paused := COALESCE(v_row.paddle_subscription_status, '') = 'paused';

  UPDATE public.profiles
  SET
    subscription_status = status_input,
    paddle_subscription_status = status_input,
    paddle_subscription_version = COALESCE(version_input, paddle_subscription_version),
    paddle_subscription_id = CASE
      WHEN v_row.paddle_subscription_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.profiles o WHERE o.paddle_subscription_id = subscription_id_input AND o.id <> v_row.id)
      THEN subscription_id_input ELSE paddle_subscription_id END,
    -- Remember an app pause that was already in place, so a later Paddle resume does not lift it.
    -- The alias trigger forces status 'paused' whenever is_account_paused is true, so it is only true here
    -- for a real pause; app_paused remembers an app pause (cleared when the subscription is canceled).
    is_account_paused = (status_input = 'paused'),
    app_paused = CASE
      WHEN status_input = 'canceled' THEN false
      ELSE COALESCE(app_paused, false)
           OR (COALESCE(v_row.subscription_status, '') = 'paused' AND NOT v_paddle_paused)
    END,
    b2b_access = CASE WHEN agency_input THEN false ELSE b2b_access END,
    -- b2b_subscription_status only allows none / trialing / active / past_due / canceled.
    b2b_subscription_status = CASE
      WHEN agency_input AND status_input IN ('past_due', 'canceled') THEN status_input
      ELSE b2b_subscription_status END,
    updated_at = now()
  WHERE id = v_row.id;

  RETURN jsonb_build_object('result', 'updated');
END;
$$;

-- ─── revoke_paddle_purchase: refund / chargeback ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.revoke_paddle_purchase(
  kind_input text,
  transaction_id_input text,
  subscription_id_input text DEFAULT NULL,
  grant_key_input text DEFAULT NULL,
  current_period_input boolean DEFAULT false,
  agency_input boolean DEFAULT false,
  user_id_input uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_user uuid;
  v_inserted uuid;
  v_block uuid;
  v_result text := 'recorded';
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF kind_input IS NULL OR kind_input NOT IN ('subscription', 'single_pass') OR COALESCE(transaction_id_input, '') = '' THEN
    RAISE EXCEPTION 'INVALID_REVOCATION' USING ERRCODE = '22023';
  END IF;

  IF kind_input = 'subscription' THEN
    IF COALESCE(grant_key_input, '') = '' THEN
      RAISE EXCEPTION 'INVALID_REVOCATION' USING ERRCODE = '22023';
    END IF;
    SELECT user_id INTO v_user FROM public.billing_fulfillment_keys
    WHERE provider = 'paddle' AND grant_key = grant_key_input;
    v_user := COALESCE(v_user, user_id_input);

    INSERT INTO public.billing_fulfillment_keys (provider, grant_key, user_id, plan)
    VALUES ('paddle', 'refund:' || grant_key_input, v_user, 'refund')
    ON CONFLICT (provider, grant_key) DO NOTHING
    RETURNING id INTO v_inserted;

    -- Only the delivery that records the marker changes access: a stale or repeated delivery (for example a
    -- late refund after a won chargeback was restored) is not re-applied on top of newer state by a replay.
    IF current_period_input AND v_inserted IS NOT NULL THEN
      -- A guest purchase that is still waiting to be claimed must not become claimable.
      IF COALESCE(subscription_id_input, '') <> '' THEN
        UPDATE public.pending_upgrades
        SET processed = true, processed_at = now()
        WHERE sale_id = subscription_id_input AND processed = false;
      END IF;

      IF v_user IS NOT NULL THEN
        v_row := public.billing_lock_profile(v_user);
        IF v_row.id IS NOT NULL
           AND COALESCE(subscription_id_input, '') <> ''
           AND v_row.paddle_subscription_id = subscription_id_input
           AND NOT public.is_appsumo_lifetime_profile(v_row) THEN
          UPDATE public.profiles
          SET
            subscription_status = 'canceled',
            paddle_subscription_status = 'refunded',
            is_account_paused = false,
            app_paused = false,
            b2b_access = CASE WHEN agency_input THEN false ELSE b2b_access END,
            b2b_subscription_status = CASE WHEN agency_input THEN 'canceled' ELSE b2b_subscription_status END,
            updated_at = now()
          WHERE id = v_row.id;
          v_result := 'revoked';
        END IF;
      END IF;
    END IF;

    -- A repeat delivery re-applies the (idempotent) state above but is reported as already recorded.
    IF v_inserted IS NULL THEN
      v_result := 'already_recorded';
    END IF;
    RETURN jsonb_build_object('result', v_result);
  END IF;

  -- Single Pass: one credit per transaction.
  INSERT INTO public.billing_fulfillment_keys (provider, grant_key, user_id, plan)
  VALUES ('paddle', 'refund:single_pass:' || transaction_id_input, user_id_input, 'refund')
  ON CONFLICT (provider, grant_key) DO NOTHING
  RETURNING id INTO v_inserted;
  IF v_inserted IS NULL THEN
    RETURN jsonb_build_object('result', 'already_recorded');
  END IF;

  -- If the pass was never granted, take the grant key so it can never be granted afterwards.
  INSERT INTO public.billing_fulfillment_keys (provider, grant_key, user_id, plan)
  VALUES ('paddle', 'single_pass:' || transaction_id_input, user_id_input, 'single_pass')
  ON CONFLICT (provider, grant_key) DO NOTHING
  RETURNING id INTO v_block;
  IF v_block IS NOT NULL THEN
    UPDATE public.pending_pass_grants
    SET claimed_at = COALESCE(claimed_at, now())
    WHERE provider = 'paddle' AND event_id = transaction_id_input;
    UPDATE public.pending_upgrades
    SET processed = true, processed_at = now()
    WHERE sale_id = transaction_id_input AND plan = 'single_pass' AND processed = false;
    RETURN jsonb_build_object('result', 'blocked_before_grant');
  END IF;

  SELECT user_id INTO v_user FROM public.billing_fulfillment_keys
  WHERE provider = 'paddle' AND grant_key = 'single_pass:' || transaction_id_input;
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('result', 'granted_user_unknown');
  END IF;
  v_row := public.billing_lock_profile(v_user);
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('result', 'profile_missing');
  END IF;
  IF COALESCE(v_row.single_pass_credits, 0) > 0 THEN
    UPDATE public.profiles
    SET single_pass_credits = single_pass_credits - 1, updated_at = now()
    WHERE id = v_row.id;
    RETURN jsonb_build_object('result', 'revoked');
  END IF;
  -- The pass was already used. It is not recovered and no other credits are touched.
  RETURN jsonb_build_object('result', 'already_used');
END;
$$;

-- A chargeback that Paddle wins (chargeback_reverse) lifts the marker; the webhook then re-syncs the subscription.
CREATE OR REPLACE FUNCTION public.restore_paddle_purchase(grant_key_input text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(grant_key_input, '') = '' THEN
    RETURN false;
  END IF;
  DELETE FROM public.billing_fulfillment_keys
  WHERE provider = 'paddle' AND grant_key = 'refund:' || grant_key_input;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted > 0;
END;
$$;

-- ─── claim_pending_billing: confirmed email only, keeps the Paddle customer id ─────────────────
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
  auth_email text;
  v_period text;
  v_grant text;
  v_status text;
  v_customer text;
  v_version timestamptz;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  -- Only the verified owner of an address can claim a purchase made with it. The address comes from
  -- Auth and must be confirmed; an address supplied by the caller is only accepted if it is the same.
  -- This stops someone from signing up with another person's address and taking their purchase.
  SELECT lower(u.email) INTO auth_email
  FROM auth.users u
  WHERE u.id = user_id_input AND u.email_confirmed_at IS NOT NULL;
  IF auth_email IS NULL OR auth_email = '' THEN
    RETURN 0;
  END IF;
  email_norm := lower(COALESCE(email_input, ''));
  IF email_norm <> '' AND email_norm <> auth_email THEN
    RETURN 0;
  END IF;
  email_norm := auth_email;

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
    v_customer := NULLIF(pending.payment_data ->> 'customerId', '');
    IF pending.plan = 'single_pass' THEN
      PERFORM public.grant_single_pass(
        user_id_input,
        'paddle',
        COALESCE(pending.sale_id, pending.id::text),
        email_norm
      );
      -- Keep the Paddle customer id so the billing portal works right after signup.
      IF v_customer IS NOT NULL THEN
        UPDATE public.profiles
        SET paddle_customer_id = v_customer, updated_at = now()
        WHERE user_id = user_id_input
          AND paddle_customer_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM public.profiles o WHERE o.paddle_customer_id = v_customer);
      END IF;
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
      v_version := NULL;
      BEGIN
        v_version := NULLIF(pending.payment_data ->> 'version', '')::timestamptz;
      EXCEPTION WHEN others THEN
        v_version := NULL;
      END;
      PERFORM public.apply_subscription_entitlements(
        user_id_input,
        pending.plan,
        v_period,
        v_status,
        v_customer,
        pending.sale_id,
        v_grant,
        v_version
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

-- ─── guard_profile_entitlements: protect the new columns, no end-user unpause of a Paddle hold ──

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
    'is_account_paused', 'app_paused',
    'credits', 'credits_balance', 'credits_limit', 'credits_remaining',
    'remaining_credits', 'monthly_credit_limit', 'credit_reset_date',
    'credits_reset_at', 'last_usage_reset', 'daily_proposals_used',
    'bonus_credits', 'single_pass_credits', 'free_credits_granted',
    'free_proposals_left', 'free_cvs_left',
    'paddle_customer_id', 'paddle_subscription_id', 'paddle_transaction_id',
    'paddle_subscription_status', 'paddle_subscription_version',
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
    -- An end user may pause and unpause the app account. They may not unpause a subscription that Paddle
    -- itself holds paused / past_due / canceled / refunded: only a Paddle event can lift that.
    CONTINUE WHEN v_col = 'subscription_status'
      AND (
        (v_old ->> v_col = 'active' AND v_new ->> v_col = 'paused')
        OR (
          v_old ->> v_col = 'paused' AND v_new ->> v_col = 'active'
          AND COALESCE(v_old ->> 'paddle_subscription_status', '') NOT IN ('paused', 'past_due', 'canceled', 'refunded')
        )
      );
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

-- ─── Grants (service role only) ────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_entitlements(uuid, text, text, text, text, text, text, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.set_subscription_state(uuid, text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_subscription_state(uuid, text, text, timestamptz, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.revoke_paddle_purchase(text, text, text, text, boolean, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_paddle_purchase(text, text, text, text, boolean, boolean, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.restore_paddle_purchase(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_paddle_purchase(text) TO service_role;
REVOKE ALL ON FUNCTION public.claim_pending_billing(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_billing(uuid, text) TO service_role;