-- DRAFT (NOT APPLIED to any database). Rehearse on a Production clone first (supabase/production-release/README.md).
-- Order: after 20261221010000_appsumo_close_redemption_preserve_holders.sql (S12). Do not apply to Production without review.
--
-- S13: persist what Paddle says about a subscription's price and its scheduled change.
--
--   profiles.paddle_price_id                  Paddle price id of the subscription item (pri_...)
--   profiles.paddle_product_id                Paddle product id of that item (pro_...)
--   profiles.paddle_scheduled_change_action   'cancel' | 'pause' | 'resume' while Paddle has a change scheduled, else NULL
--   profiles.paddle_scheduled_change_at       when that change takes effect, else NULL
--
-- Existing conventions are followed: Paddle mirror columns already live on public.profiles (paddle_customer_id,
-- paddle_subscription_id, paddle_subscription_status, paddle_subscription_version), the write goes through a
-- service-role-only SECURITY DEFINER function that locks the profile row and honours the Paddle version, and browser
-- roles cannot write the columns (a trigger, the same pattern as yz_guard_legacy_lifetime_tier in S12).
--
-- These columns are INFORMATION ONLY. Access and credits are still decided by subscription_status, the plan columns and
-- the 7-day past_due rule. A scheduled cancellation or pause never revokes access by itself: Paddle keeps the status
-- 'active' until the change actually happens, and nothing here changes the status.
--
-- Additive only: no existing column, row, balance, subscription or AppSumo record is changed. Existing rows get NULL until
-- the next Paddle subscription event for that account refreshes them.
--
-- Rollback (manual, only if ever needed; nothing depends on these objects except the webhook, which skips a missing function):
--   DROP TRIGGER IF EXISTS yz_guard_paddle_subscription_details ON public.profiles;
--   DROP FUNCTION IF EXISTS public.guard_paddle_subscription_details();
--   DROP FUNCTION IF EXISTS public.record_paddle_subscription_details(uuid, text, timestamptz, text, text, text, timestamptz);
--   ALTER TABLE public.profiles DROP COLUMN IF EXISTS paddle_price_id, DROP COLUMN IF EXISTS paddle_product_id,
--     DROP COLUMN IF EXISTS paddle_scheduled_change_action, DROP COLUMN IF EXISTS paddle_scheduled_change_at;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS paddle_price_id                text,
  ADD COLUMN IF NOT EXISTS paddle_product_id              text,
  ADD COLUMN IF NOT EXISTS paddle_scheduled_change_action text,
  ADD COLUMN IF NOT EXISTS paddle_scheduled_change_at     timestamptz;

-- End users can never write these columns (INSERT starts them empty, UPDATE keeps the stored values).
CREATE OR REPLACE FUNCTION public.guard_paddle_subscription_details()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Same end-user test as guard_profile_entitlements and guard_legacy_lifetime_tier.
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.paddle_price_id := NULL;
      NEW.paddle_product_id := NULL;
      NEW.paddle_scheduled_change_action := NULL;
      NEW.paddle_scheduled_change_at := NULL;
    ELSE
      NEW.paddle_price_id := OLD.paddle_price_id;
      NEW.paddle_product_id := OLD.paddle_product_id;
      NEW.paddle_scheduled_change_action := OLD.paddle_scheduled_change_action;
      NEW.paddle_scheduled_change_at := OLD.paddle_scheduled_change_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_paddle_subscription_details() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS yz_guard_paddle_subscription_details ON public.profiles;
CREATE TRIGGER yz_guard_paddle_subscription_details
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_paddle_subscription_details();

-- Service-role only. Writes the four columns for the subscription the profile CURRENTLY runs on, and only if the Paddle
-- snapshot is not older than the stored one (same ordering rule as apply_subscription_entitlements / set_subscription_state).
-- Repeating the same call is harmless.
CREATE OR REPLACE FUNCTION public.record_paddle_subscription_details(
  user_id_input            uuid,
  subscription_id_input    text,
  version_input            timestamptz DEFAULT NULL,
  price_id_input           text DEFAULT NULL,
  product_id_input         text DEFAULT NULL,
  scheduled_action_input   text DEFAULT NULL,
  scheduled_at_input       timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row    public.profiles%ROWTYPE;
  v_action text := lower(btrim(COALESCE(scheduled_action_input, '')));
BEGIN
  IF user_id_input IS NULL OR COALESCE(subscription_id_input, '') = '' THEN
    RAISE EXCEPTION 'INVALID_ARGUMENTS' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  -- Only the subscription this profile runs on may write; a late event for a replaced subscription is ignored.
  IF v_row.paddle_subscription_id IS DISTINCT FROM subscription_id_input THEN
    RETURN jsonb_build_object('result', 'not_current_subscription');
  END IF;

  IF version_input IS NOT NULL
     AND v_row.paddle_subscription_version IS NOT NULL
     AND version_input < v_row.paddle_subscription_version THEN
    RETURN jsonb_build_object('result', 'stale');
  END IF;

  UPDATE public.profiles
  SET
    paddle_price_id                = NULLIF(btrim(COALESCE(price_id_input, '')), ''),
    paddle_product_id              = NULLIF(btrim(COALESCE(product_id_input, '')), ''),
    paddle_scheduled_change_action = NULLIF(v_action, ''),
    paddle_scheduled_change_at     = CASE WHEN v_action = '' THEN NULL ELSE scheduled_at_input END
  WHERE id = v_row.id;

  RETURN jsonb_build_object('result', 'recorded');
END;
$$;

REVOKE ALL ON FUNCTION public.record_paddle_subscription_details(uuid, text, timestamptz, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paddle_subscription_details(uuid, text, timestamptz, text, text, text, timestamptz) TO service_role;
