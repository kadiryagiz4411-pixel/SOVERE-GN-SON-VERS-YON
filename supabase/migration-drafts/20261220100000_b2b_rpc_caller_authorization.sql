-- ============================================================================
-- DRAFT. NOT APPLIED. Lives in supabase/migration-drafts/ on purpose so a
-- `supabase db push` cannot pick it up by accident. It was exercised only
-- against an isolated, in-memory PostgreSQL (PGlite) replay of the repo
-- migrations. Review it, then apply to the Sandbox project first. Production
-- needs a separate review and approval.
--
-- Purpose: close caller-authorization holes in B2B / organization
-- SECURITY DEFINER functions. Every function below ran with the table owner's
-- rights, was executable by `anon` and `authenticated`, and trusted a user id
-- or organization id that the caller supplied. Findings (Phase 1.1 audit B5
-- plus the wider B2B sweep done in the final pre-push pass):
--
--   add_b2b_credits(org, amount)        any caller could mint credits for any org
--   consume_b2b_credit(org, amount)     any caller could drain any org; a negative
--                                       amount minted credits
--   grant_org_admin(user, org)          any caller could make any user admin of any org
--   get_org_members(admin_id)           spoofable admin id: member emails / plan / usage
--   remove_org_member(admin_id, ...)    spoofable admin id: remove any member
--   get_candidates_ranked(job, caller)  spoofable caller id: candidate PII of any org
--   search_talent_pool(org, ...)        no membership check: candidate PII of any org
--   redeem_org_license(user, key)       spoofable user id (put anyone in an org + elite plan)
--   can_claim_trial(user)               probes any user's trial state; anon executable
--   purge_expired_job_cache()           maintenance function exposed to every caller
--   redeem_appsumo_code(code, user)     legacy 2-argument overload still live for anon
--
-- Rule applied everywhere: when the request comes from an end user
-- (billing_request_is_end_user()), the identity is auth.uid(). A client supplied
-- user id is only accepted when it equals auth.uid(). Money and role changing
-- functions are executable by service_role only.
--
-- Signatures, return types and column lists are unchanged, so existing callers
-- keep working. Entitlements, plans and prices are not changed.
-- ============================================================================

-- ── Membership helper ────────────────────────────────────────────────────────
-- True for trusted (non end-user) callers, or when the signed-in user belongs to
-- the organization through the same profiles.org_id link that the table RLS uses.
CREATE OR REPLACE FUNCTION public.b2b_caller_in_org(_org_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF _org_id IS NULL THEN
    RETURN false;
  END IF;
  IF NOT public.billing_request_is_end_user() THEN
    RETURN true;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid() AND p.org_id = _org_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.b2b_caller_in_org(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.b2b_caller_in_org(uuid) TO service_role;

-- ── Org credits: service role only ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.add_b2b_credits(
  _org_id      UUID,
  _amount      INTEGER,
  _type        TEXT    DEFAULT 'purchase',
  _reference   TEXT    DEFAULT NULL,
  _description TEXT    DEFAULT 'Credit purchase'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance INTEGER;
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _org_id IS NULL OR _amount IS NULL OR _amount = 0 THEN
    RAISE EXCEPTION 'INVALID_B2B_CREDIT_CHANGE' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.b2b_credit_ledger (organization_id, credits_balance, credits_lifetime)
    VALUES (_org_id, _amount, GREATEST(_amount, 0))
    ON CONFLICT (organization_id) DO UPDATE
      SET credits_balance  = b2b_credit_ledger.credits_balance + _amount,
          credits_lifetime = b2b_credit_ledger.credits_lifetime + GREATEST(_amount, 0)
    RETURNING credits_balance INTO v_new_balance;

  INSERT INTO public.b2b_credit_transactions
    (organization_id, amount, balance_after, transaction_type, reference_id, description)
  VALUES
    (_org_id, _amount, v_new_balance, _type, _reference, _description);

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.add_b2b_credits(uuid, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_b2b_credits(uuid, integer, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.consume_b2b_credit(
  _org_id       UUID,
  _amount       INTEGER DEFAULT 10,
  _reference_id TEXT    DEFAULT NULL,
  _description  TEXT    DEFAULT 'CV Evaluation'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance INTEGER;
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  -- A zero or negative amount would otherwise credit the organization.
  IF _org_id IS NULL OR _amount IS NULL OR _amount < 1 THEN
    RAISE EXCEPTION 'INVALID_B2B_CREDIT_CHANGE' USING ERRCODE = '22023';
  END IF;

  SELECT credits_balance INTO v_balance
    FROM public.b2b_credit_ledger
    WHERE organization_id = _org_id
    FOR UPDATE;

  IF v_balance IS NULL OR v_balance < _amount THEN
    RETURN FALSE;
  END IF;

  UPDATE public.b2b_credit_ledger
    SET credits_balance = credits_balance - _amount
    WHERE organization_id = _org_id;

  INSERT INTO public.b2b_credit_transactions
    (organization_id, amount, balance_after, transaction_type, reference_id, description)
  VALUES
    (_org_id, -_amount, v_balance - _amount, 'evaluation', _reference_id, _description);

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_b2b_credit(uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_b2b_credit(uuid, integer, text, text) TO service_role;

-- ── Organization role changes: service role only ─────────────────────────────
CREATE OR REPLACE FUNCTION public.grant_org_admin(_user_id uuid, _org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  UPDATE public.profiles
    SET org_role = 'org_admin', org_id = _org_id
    WHERE user_id = _user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_org_admin(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_org_admin(uuid, uuid) TO service_role;

-- ── Member management: the caller is auth.uid(), never a client supplied id ──
CREATE OR REPLACE FUNCTION public.get_org_members(_admin_user_id uuid)
RETURNS TABLE(
  user_id uuid, full_name text, email text, org_role text, credits_balance integer,
  subscription_plan text, optimizations bigint, interviews bigint, latest_score integer,
  joined_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _admin_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT org_id INTO v_org_id
    FROM public.profiles
    WHERE profiles.user_id = _admin_user_id AND profiles.org_role = 'org_admin';

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized as org admin';
  END IF;

  RETURN QUERY
  SELECT
    p.user_id,
    p.full_name,
    u.email,
    p.org_role,
    p.credits_balance,
    p.subscription_plan,
    COALESCE((
      SELECT COUNT(*) FROM public.application_outcomes ao
      WHERE ao.user_id = p.user_id
    ), 0) AS optimizations,
    COALESCE((
      SELECT COUNT(*) FROM public.application_outcomes ao
      WHERE ao.user_id = p.user_id AND ao.interview_invited = TRUE
    ), 0) AS interviews,
    COALESCE((
      SELECT MAX(ao.ats_score_at_apply) FROM public.application_outcomes ao
      WHERE ao.user_id = p.user_id
    ), 0) AS latest_score,
    p.created_at AS joined_at
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.user_id
  WHERE p.org_id = v_org_id
  ORDER BY p.created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.get_org_members(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_org_members(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.remove_org_member(_admin_user_id uuid, _member_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id  UUID;
  v_removed integer;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _admin_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT org_id INTO v_org_id
    FROM public.profiles
    WHERE user_id = _admin_user_id AND org_role = 'org_admin';

  IF v_org_id IS NULL THEN RETURN FALSE; END IF;

  UPDATE public.profiles
    SET org_id = NULL, plan_type = 'FREE', subscription_plan = 'free', org_role = 'user'
    WHERE user_id = _member_user_id AND org_id = v_org_id;
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  -- Only release a seat when a member was actually removed.
  IF v_removed > 0 THEN
    UPDATE public.organizations SET used_seats = GREATEST(0, used_seats - v_removed)
      WHERE id = v_org_id;
  END IF;

  RETURN v_removed > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_org_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_org_member(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.redeem_org_license(_user_id uuid, _key text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org       public.organizations%ROWTYPE;
  v_profile   public.profiles%ROWTYPE;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;

  IF v_profile.org_id IS NOT NULL THEN RETURN 'already_member'; END IF;

  -- Lock the organization row so two redemptions cannot both take the last seat.
  SELECT * INTO v_org FROM public.organizations
    WHERE license_key = btrim(_key) AND is_active = TRUE
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;

  IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN RETURN 'expired'; END IF;
  IF v_org.used_seats >= v_org.max_seats THEN RETURN 'no_seats'; END IF;

  UPDATE public.profiles
    SET org_id = v_org.id,
        plan_type = 'B2B_ENTERPRISE',
        subscription_plan = 'elite'
    WHERE user_id = _user_id;

  UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id = v_org.id;

  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_org_license(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_org_license(uuid, text) TO authenticated, service_role;

-- ── Candidate data: caller must belong to the organization ───────────────────
CREATE OR REPLACE FUNCTION public.get_candidates_ranked(_job_posting_id uuid, _caller_user_id uuid)
RETURNS TABLE(
  id uuid, candidate_name text, candidate_email text, match_score_percentage numeric,
  confidence_score numeric, statistical_metrics jsonb, ai_analysis jsonb,
  processing_status text, created_at timestamp with time zone, percentile_rank double precision
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _caller_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = _caller_user_id;
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Not a member of any organization'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.job_postings jp
    WHERE jp.id = _job_posting_id AND jp.organization_id = v_org_id
  ) THEN
    RAISE EXCEPTION 'Job posting not found or access denied';
  END IF;

  RETURN QUERY
  SELECT
    ce.id,
    ce.candidate_name,
    ce.candidate_email,
    ce.match_score_percentage,
    ce.confidence_score,
    ce.statistical_metrics,
    ce.ai_analysis,
    ce.processing_status,
    ce.created_at,
    PERCENT_RANK() OVER (ORDER BY ce.match_score_percentage) AS percentile_rank
  FROM public.candidate_evaluations ce
  WHERE ce.job_posting_id = _job_posting_id
    AND ce.organization_id = v_org_id
  ORDER BY ce.match_score_percentage DESC NULLS LAST;
END;
$$;

REVOKE ALL ON FUNCTION public.get_candidates_ranked(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_candidates_ranked(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.search_talent_pool(
  _org_id           UUID,
  _query_embedding  vector(1536),
  _match_threshold  FLOAT    DEFAULT 0.65,
  _match_count      INTEGER  DEFAULT 20,
  _min_score        FLOAT    DEFAULT 0,
  _verdict_filter   TEXT[]   DEFAULT NULL
)
RETURNS TABLE (
  id                      UUID,
  candidate_name          TEXT,
  candidate_email         TEXT,
  job_posting_id          UUID,
  match_score_percentage  NUMERIC,
  confidence_score        NUMERIC,
  statistical_metrics     JSONB,
  ai_analysis             JSONB,
  processing_status       TEXT,
  created_at              TIMESTAMPTZ,
  similarity              FLOAT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.b2b_caller_in_org(_org_id) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    ce.id,
    ce.candidate_name,
    ce.candidate_email,
    ce.job_posting_id,
    ce.match_score_percentage,
    ce.confidence_score,
    ce.statistical_metrics,
    ce.ai_analysis,
    ce.processing_status,
    ce.created_at,
    1 - (ce.embedding <=> _query_embedding) AS similarity
  FROM public.candidate_evaluations ce
  WHERE
    ce.organization_id = _org_id
    AND ce.processing_status = 'completed'
    AND ce.embedding IS NOT NULL
    AND (ce.match_score_percentage IS NULL OR ce.match_score_percentage >= _min_score)
    AND (
      _verdict_filter IS NULL
      OR (ce.ai_analysis->>'hiring_verdict') = ANY(_verdict_filter)
    )
    AND 1 - (ce.embedding <=> _query_embedding) >= _match_threshold
  ORDER BY ce.embedding <=> _query_embedding
  LIMIT LEAST(GREATEST(COALESCE(_match_count, 20), 1), 50);
END;
$$;

REVOKE ALL ON FUNCTION public.search_talent_pool(uuid, vector, double precision, integer, double precision, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_talent_pool(uuid, vector, double precision, integer, double precision, text[]) TO authenticated, service_role;

-- ── Trial probe and maintenance functions ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_claim_trial(_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _user_id THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public.trial_claims WHERE user_id = _user_id)
         AND (SELECT COUNT(*) FROM public.trial_claims) < 100;
END;
$$;

REVOKE ALL ON FUNCTION public.can_claim_trial(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_claim_trial(uuid) TO authenticated, service_role;

-- Only flips trials that already expired, so signed-in callers may keep running it.
REVOKE ALL ON FUNCTION public.expire_stale_b2b_trials() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expire_stale_b2b_trials() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.purge_expired_job_cache() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_job_cache() TO service_role;

-- Legacy AppSumo overload that takes a caller supplied user id. AppSumo redemption
-- is discontinued (see 20261218080000); nothing in the app calls this overload.
-- Production never had this overload (found by the Production-replica rehearsal): close it only where it exists.
DO $legacy_redeem$
BEGIN
  IF to_regprocedure('public.redeem_appsumo_code(text, uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.redeem_appsumo_code(text, uuid) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.redeem_appsumo_code(text, uuid) TO service_role;
  END IF;
END
$legacy_redeem$;
