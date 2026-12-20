-- ============================================================================
-- DRAFT. NOT APPLIED. DO NOT RUN `supabase db push` WITH THIS FILE IN
-- supabase/migrations UNTIL IT HAS BEEN REVIEWED AND APPROVED.
--
-- It lives in supabase/migration-drafts/ on purpose so it cannot be picked up
-- by a migration run by accident. When approved, move it to supabase/migrations/
-- (keep the timestamp ordering after 20261219120000) and apply to the Sandbox
-- project first. It must never be applied to Production without separate review.
--
-- Purpose: server-side, atomic, replay-safe credit reservation for paid AI
-- actions (proposal / CV generation) performed by the Vercel API routes.
--
-- Depends on (all in the 20261219* Sandbox billing migrations):
--   public.billing_lock_profile(uuid)
--   public.billing_canonical_monthly_credits(integer, integer, integer)
--   public.billing_request_is_end_user()
--   public.reset_monthly_credits_if_due(uuid)
--   public.billing_subscription_effective_lapsed(text, timestamptz)   (20261220080000_lapsed_subscription_policy.sql)
--   public.is_appsumo_lifetime_profile(profiles)
-- and on the existing profiles columns remaining_credits, credits_remaining,
-- credits_balance, single_pass_credits, free_proposals_left, free_cvs_left.
--
-- Design:
--   * No second balance. Spendable credits stay in the existing profile columns;
--     this file adds only an idempotency / audit ledger of reservations.
--   * ai_action_reserve locks the caller's profile row (FOR UPDATE through
--     billing_lock_profile), so concurrent requests for one account are
--     serialized and can never spend the same credits twice.
--   * (user_id, request_id) is unique: a repeated request id returns 'replay'
--     and charges nothing.
--   * Spend order matches the existing product rules: the one free proposal /
--     free CV first, then monthly credits (20), then one single-pass credit.
--   * ai_action_settle('commit') keeps the charge; ('refund') restores exactly
--     what the reservation took. Both are no-ops once settled.
--   * Both functions are executable by service_role only and re-check that the
--     caller is not an end user, so a signed-in user cannot call them directly
--     to spend, refund or replay credits.
--   * ai_action_refund_stale lets an operator refund reservations whose request
--     died before settling (for example a function timeout).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ai_action_ledger (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL,
  request_id  text NOT NULL CHECK (char_length(request_id) BETWEEN 8 AND 80),
  kind        text NOT NULL CHECK (kind IN ('proposal', 'cv', 'generic')),
  -- Units taken from `source`: 1 free allowance, N monthly credits, or 1 pass credit.
  source      text NOT NULL CHECK (source IN ('free', 'monthly', 'pass')),
  amount      integer NOT NULL CHECK (amount >= 1),
  status      text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'committed', 'refunded')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  settled_at  timestamptz,
  CONSTRAINT ai_action_ledger_user_request_key UNIQUE (user_id, request_id)
);

CREATE INDEX IF NOT EXISTS ai_action_ledger_user_created_idx
  ON public.ai_action_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_action_ledger_reserved_idx
  ON public.ai_action_ledger (created_at) WHERE status = 'reserved';

ALTER TABLE public.ai_action_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_action_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_action_ledger TO service_role;
-- No policies: end users cannot read or write the ledger through the API.

-- ── Reserve ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ai_action_reserve(
  user_id_input    uuid,
  request_id_input text,
  kind_input       text,
  amount_input     integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row       public.profiles%ROWTYPE;
  v_existing  public.ai_action_ledger%ROWTYPE;
  v_remaining integer;
  v_pass      integer;
  v_free      integer;
  v_lapsed    boolean;
BEGIN
  IF user_id_input IS NULL
     OR request_id_input IS NULL
     OR char_length(request_id_input) NOT BETWEEN 8 AND 80
     OR kind_input IS NULL OR kind_input NOT IN ('proposal', 'cv', 'generic')
     OR amount_input IS NULL OR amount_input < 1 OR amount_input > 100 THEN
    RAISE EXCEPTION 'INVALID_AI_RESERVATION' USING ERRCODE = '22023';
  END IF;

  -- Service role only. An end-user JWT must never reserve, spend or replay.
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  PERFORM public.reset_monthly_credits_if_due(user_id_input);

  -- Serializes every reservation for this account.
  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_profile');
  END IF;

  SELECT * INTO v_existing
  FROM public.ai_action_ledger
  WHERE user_id = user_id_input AND request_id = request_id_input;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'replay', 'ledger_status', v_existing.status);
  END IF;

  v_remaining := public.billing_canonical_monthly_credits(
    v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance
  );
  v_pass := COALESCE(v_row.single_pass_credits, 0);

  -- A lapsed subscription (canceled, unpaid, expired, or past_due beyond the 7-day grace; see billing_subscription_effective_lapsed) cannot spend
  -- monthly credits. The free allowance and single-pass credits are not subscription benefits and stay usable.
  -- Only registry-verified legacy AppSumo lifetime holders are exempt (is_appsumo_lifetime_profile, owned by 20261221010000).
  -- A paused account is refused earlier by the API gate.
  v_lapsed := public.billing_subscription_effective_lapsed(v_row.subscription_status, v_row.past_due_since)
              AND NOT public.is_appsumo_lifetime_profile(v_row);

  -- 1. Free allowance (proposal / cv only).
  IF kind_input = 'proposal' THEN
    v_free := COALESCE(v_row.free_proposals_left, 0);
    IF v_free > 0 THEN
      UPDATE public.profiles
      SET free_proposals_left = v_free - 1, updated_at = now()
      WHERE id = v_row.id;
      INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount)
      VALUES (user_id_input, request_id_input, kind_input, 'free', 1);
      RETURN jsonb_build_object('status', 'reserved', 'source', 'free', 'charged', 0,
                                'remaining', v_remaining, 'free_left', v_free - 1);
    END IF;
  ELSIF kind_input = 'cv' THEN
    v_free := COALESCE(v_row.free_cvs_left, 0);
    IF v_free > 0 THEN
      UPDATE public.profiles
      SET free_cvs_left = v_free - 1, updated_at = now()
      WHERE id = v_row.id;
      INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount)
      VALUES (user_id_input, request_id_input, kind_input, 'free', 1);
      RETURN jsonb_build_object('status', 'reserved', 'source', 'free', 'charged', 0,
                                'remaining', v_remaining, 'free_left', v_free - 1);
    END IF;
  END IF;

  -- 2. Monthly credits.
  IF NOT v_lapsed AND v_remaining >= amount_input THEN
    UPDATE public.profiles
    SET remaining_credits = v_remaining - amount_input,
        credits_remaining = v_remaining - amount_input,
        credits_balance   = v_remaining - amount_input,
        updated_at = now()
    WHERE id = v_row.id;
    INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount)
    VALUES (user_id_input, request_id_input, kind_input, 'monthly', amount_input);
    RETURN jsonb_build_object('status', 'reserved', 'source', 'monthly', 'charged', amount_input,
                              'remaining', v_remaining - amount_input);
  END IF;

  -- 3. One single-pass credit covers one whole action.
  IF v_pass >= 1 THEN
    UPDATE public.profiles
    SET single_pass_credits = v_pass - 1, updated_at = now()
    WHERE id = v_row.id;
    INSERT INTO public.ai_action_ledger (user_id, request_id, kind, source, amount)
    VALUES (user_id_input, request_id_input, kind_input, 'pass', 1);
    RETURN jsonb_build_object('status', 'reserved', 'source', 'pass', 'charged', 0,
                              'remaining', v_remaining);
  END IF;

  RETURN jsonb_build_object('status', 'insufficient', 'remaining', v_remaining, 'lapsed', v_lapsed);
END;
$$;

REVOKE ALL ON FUNCTION public.ai_action_reserve(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_action_reserve(uuid, text, text, integer) TO service_role;

-- ── Settle ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ai_action_settle(
  user_id_input    uuid,
  request_id_input text,
  outcome_input    text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row     public.profiles%ROWTYPE;
  v_ledger  public.ai_action_ledger%ROWTYPE;
  v_current integer;
BEGIN
  IF user_id_input IS NULL OR request_id_input IS NULL
     OR outcome_input IS NULL OR outcome_input NOT IN ('commit', 'refund') THEN
    RAISE EXCEPTION 'INVALID_AI_SETTLEMENT' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Same lock order as reserve (profile first), so the two cannot deadlock.
  v_row := public.billing_lock_profile(user_id_input);
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_profile');
  END IF;

  SELECT * INTO v_ledger
  FROM public.ai_action_ledger
  WHERE user_id = user_id_input AND request_id = request_id_input
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  IF v_ledger.status <> 'reserved' THEN
    RETURN jsonb_build_object('status', v_ledger.status, 'noop', true);
  END IF;

  IF outcome_input = 'commit' THEN
    UPDATE public.ai_action_ledger
    SET status = 'committed', settled_at = now()
    WHERE id = v_ledger.id;
    RETURN jsonb_build_object('status', 'committed');
  END IF;

  -- Refund exactly what the reservation took.
  IF v_ledger.source = 'free' THEN
    IF v_ledger.kind = 'proposal' THEN
      UPDATE public.profiles
      SET free_proposals_left = COALESCE(free_proposals_left, 0) + 1, updated_at = now()
      WHERE id = v_row.id;
    ELSIF v_ledger.kind = 'cv' THEN
      UPDATE public.profiles
      SET free_cvs_left = COALESCE(free_cvs_left, 0) + 1, updated_at = now()
      WHERE id = v_row.id;
    END IF;
  ELSIF v_ledger.source = 'monthly' THEN
    v_current := public.billing_canonical_monthly_credits(
      v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance
    );
    UPDATE public.profiles
    SET remaining_credits = v_current + v_ledger.amount,
        credits_remaining = v_current + v_ledger.amount,
        credits_balance   = v_current + v_ledger.amount,
        updated_at = now()
    WHERE id = v_row.id;
  ELSIF v_ledger.source = 'pass' THEN
    UPDATE public.profiles
    SET single_pass_credits = COALESCE(single_pass_credits, 0) + 1, updated_at = now()
    WHERE id = v_row.id;
  END IF;

  UPDATE public.ai_action_ledger
  SET status = 'refunded', settled_at = now()
  WHERE id = v_ledger.id;
  RETURN jsonb_build_object('status', 'refunded');
END;
$$;

REVOKE ALL ON FUNCTION public.ai_action_settle(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_action_settle(uuid, text, text) TO service_role;

-- ── Stale reservations (operator / scheduled job) ────────────────────────────
-- Refunds reservations that never settled because the request died (timeout,
-- crash). Not scheduled here; schedule it only after the migration is approved.
CREATE OR REPLACE FUNCTION public.ai_action_refund_stale(older_than_minutes integer DEFAULT 15)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF older_than_minutes IS NULL OR older_than_minutes < 5 THEN
    RAISE EXCEPTION 'INVALID_AGE' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT user_id, request_id
    FROM public.ai_action_ledger
    WHERE status = 'reserved'
      AND created_at < now() - make_interval(mins => older_than_minutes)
    ORDER BY created_at
    LIMIT 500
  LOOP
    PERFORM public.ai_action_settle(r.user_id, r.request_id, 'refund');
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_action_refund_stale(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_action_refund_stale(integer) TO service_role;
