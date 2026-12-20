-- DRAFT (NOT APPLIED). Apply to the Sandbox project only (wnhbcljjbsmdjyyrhljd), after 20261219120000
-- and BEFORE 20261220090000_ai_action_credit_ledger.sql (the ledger calls the helper defined here).
--
-- ONE subscription access rule for the database. It mirrors server/_lib/subscriptionPolicy.ts and
-- src/lib/subscriptionStatus.ts (the rule the browser paywall and the extension already apply):
--   lapsed = canceled | cancelled | past_due | unpaid | expired
-- A lapsed subscription is not refilled with monthly credits and its monthly credits are not
-- spendable (enforced in ai_action_reserve). Nothing is deleted: the balance, the free allowance,
-- and Single Pass credits are unaffected. (Verified AppSumo lifetime holders are exempt: see 20261221010000, which owns is_appsumo_lifetime_profile.)
--
-- OWNER DECISION (2026-12-20): past_due keeps access for a 7-day grace period, measured from the moment the
-- subscription first became past_due (profiles.past_due_since, maintained by a trigger below). After the grace
-- period, or for canceled / unpaid / expired at once, the subscription is lapsed.
--   * billing_subscription_is_lapsed(text)  stays the STRICT status list (past_due counts). It decides
--     whether the monthly refill runs: a failed renewal must never mint a new month of credits.
--   * billing_subscription_effective_lapsed(status, past_due_since, now) decides whether access
--     (spending the existing monthly credits, plan features) is lost: past_due is lapsed only once the grace is over.
-- The TypeScript copies (server, Edge, browser) implement the same rule; tests/subscription-policy.test.mjs and
-- tests/past-due-grace.test.mjs enforce that they match.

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

-- ─── 7-day past_due grace period ─────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS past_due_since timestamptz;
-- Owned by S12 (AppSumo registry); created here so the refill function below can read it on any schema it is applied to.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS legacy_lifetime_tier smallint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.billing_past_due_grace()
RETURNS interval
LANGUAGE sql
IMMUTABLE
AS $$ SELECT interval '7 days' $$;

-- Immediately lapsed: canceled / cancelled / unpaid / expired. past_due is lapsed once the grace is over
-- (the boundary instant itself is lapsed) or when its start is unknown (fails to the stricter side).
CREATE OR REPLACE FUNCTION public.billing_subscription_effective_lapsed(
  status_input text,
  past_due_since_input timestamptz,
  now_input timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN lower(btrim(COALESCE(status_input, ''))) IN ('canceled', 'cancelled', 'unpaid', 'expired') THEN true
    WHEN lower(btrim(COALESCE(status_input, ''))) = 'past_due' THEN
      past_due_since_input IS NULL OR now_input >= past_due_since_input + public.billing_past_due_grace()
    ELSE false
  END
$$;

REVOKE ALL ON FUNCTION public.billing_past_due_grace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_past_due_grace() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.billing_subscription_effective_lapsed(text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_subscription_effective_lapsed(text, timestamptz, timestamptz) TO authenticated, service_role;

-- past_due_since is maintained here, for every writer (webhook RPCs, repair scripts), never by a client:
--   becomes past_due (main or B2B status)  -> now(), once
--   stays past_due                         -> unchanged (a repeated event does not extend the grace)
--   leaves past_due (paid, canceled, ...)  -> NULL
-- An end user (browser role) can never change it.
CREATE OR REPLACE FUNCTION public.track_profile_past_due_since()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_now_past_due boolean;
  v_was_past_due boolean := false;
BEGIN
  v_now_past_due := lower(COALESCE(NEW.subscription_status, '')) = 'past_due'
                    OR lower(COALESCE(NEW.b2b_subscription_status, '')) = 'past_due';
  -- End user = the statement runs as a browser role (same test as guard_profile_entitlements). billing_request_is_end_user()
  -- is not callable by those roles, so a trigger running as the caller must not use it.
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.past_due_since := NULL;
    ELSE
      NEW.past_due_since := OLD.past_due_since;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_was_past_due := lower(COALESCE(OLD.subscription_status, '')) = 'past_due'
                      OR lower(COALESCE(OLD.b2b_subscription_status, '')) = 'past_due';
  END IF;

  IF NOT v_now_past_due THEN
    NEW.past_due_since := NULL;
  ELSIF TG_OP = 'UPDATE' AND v_was_past_due THEN
    NEW.past_due_since := COALESCE(OLD.past_due_since, NEW.past_due_since, now());
  ELSE
    NEW.past_due_since := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS yy_track_profile_past_due_since ON public.profiles;
CREATE TRIGGER yy_track_profile_past_due_since
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.track_profile_past_due_since();

-- Rows that are past_due today: start the clock at the last Paddle event we recorded for them (the honest
-- approximation of when the payment failed), else at their last update. Existing balances are untouched.
-- paddle_subscription_version only exists after S10, so it is read through to_jsonb (NULL when the column is absent).
UPDATE public.profiles
SET past_due_since = COALESCE(NULLIF(to_jsonb(profiles)->>'paddle_subscription_version', '')::timestamptz, updated_at, now())
WHERE past_due_since IS NULL
  AND (lower(COALESCE(subscription_status, '')) = 'past_due' OR lower(COALESCE(b2b_subscription_status, '')) = 'past_due');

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
      -- The registry tier (legacy_lifetime_tier, S12) is the trusted source; the legacy columns still count when higher.
      v_limit := GREATEST(public.appsumo_monthly_quota(v_row.appsumo_tier, v_row.appsumo_plan),
                          public.appsumo_monthly_quota(COALESCE(v_row.legacy_lifetime_tier, 0)::int, NULL));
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
