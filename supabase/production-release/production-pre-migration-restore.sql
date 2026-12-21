-- RECOVERY SCRIPT for the Sovereign Production release (S0-S14).
-- Generated from the read-only catalog extract taken from Production BEFORE the migration (2026-12-21). No data is read or written.
-- It restores the ORIGINAL function bodies, function privileges and row-level-security policies.
-- Objects the release ADDED (tables, columns, new functions, triggers) are additive and are intentionally left in place: they hold no customer data change.
-- Use only after a failed or unwanted release, together with redeploying the previous Vercel deployment. Review before running; run in the Production SQL Editor.
-- Note: restoring the original privileges re-opens the original (insecure) credit RPC grants. That is the pre-release state.
BEGIN;
SET LOCAL check_function_bodies = off;
-- function add_b2b_credits(_org_id uuid, _amount integer, _type text, _reference text, _description text)
CREATE OR REPLACE FUNCTION public.add_b2b_credits(_org_id uuid, _amount integer, _type text DEFAULT 'purchase'::text, _reference text DEFAULT NULL::text, _description text DEFAULT 'Credit purchase'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_new_balance INTEGER;
BEGIN
  INSERT INTO public.b2b_credit_ledger (organization_id, credits_balance, credits_lifetime)
    VALUES (_org_id, _amount, _amount)
    ON CONFLICT (organization_id) DO UPDATE
      SET credits_balance  = b2b_credit_ledger.credits_balance + _amount,
          credits_lifetime = b2b_credit_ledger.credits_lifetime + _amount
    RETURNING credits_balance INTO v_new_balance;
  INSERT INTO public.b2b_credit_transactions (organization_id, amount, balance_after, transaction_type, reference_id, description)
  VALUES (_org_id, _amount, v_new_balance, _type, _reference, _description);
  RETURN v_new_balance;
END;
$function$;
REVOKE ALL ON FUNCTION public."add_b2b_credits"(_org_id uuid, _amount integer, _type text, _reference text, _description text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."add_b2b_credits"(_org_id uuid, _amount integer, _type text, _reference text, _description text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."add_b2b_credits"(_org_id uuid, _amount integer, _type text, _reference text, _description text) TO anon;
GRANT EXECUTE ON FUNCTION public."add_b2b_credits"(_org_id uuid, _amount integer, _type text, _reference text, _description text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."add_b2b_credits"(_org_id uuid, _amount integer, _type text, _reference text, _description text) TO service_role;
-- function apply_credit_change(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text)
CREATE OR REPLACE FUNCTION public.apply_credit_change(_user_id uuid, _amount integer, _transaction_type text, _reference_type text DEFAULT NULL::text, _reference_id text DEFAULT NULL::text, _description text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _current_balance integer;
  _new_balance     integer;
BEGIN
  SELECT credits_balance INTO _current_balance FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF _current_balance IS NULL THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND'; END IF;
  _new_balance := _current_balance + _amount;
  IF _new_balance < 0 THEN RAISE EXCEPTION 'INSUFFICIENT_CREDITS'; END IF;
  UPDATE public.profiles SET credits_balance = _new_balance, updated_at = now() WHERE user_id = _user_id;
  INSERT INTO public.credit_transactions (user_id, amount, balance_after, transaction_type, reference_type, reference_id, description)
  VALUES (_user_id, _amount, _new_balance, _transaction_type, _reference_type, _reference_id, _description);
  RETURN _new_balance;
END;
$function$;
REVOKE ALL ON FUNCTION public."apply_credit_change"(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."apply_credit_change"(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."apply_credit_change"(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text) TO anon;
GRANT EXECUTE ON FUNCTION public."apply_credit_change"(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."apply_credit_change"(_user_id uuid, _amount integer, _transaction_type text, _reference_type text, _reference_id text, _description text) TO service_role;
-- function appsumo_monthly_quota(p_tier integer, p_plan text)
CREATE OR REPLACE FUNCTION public.appsumo_monthly_quota(p_tier integer, p_plan text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_plan text := lower(coalesce(p_plan, ''));
BEGIN
  IF coalesce(p_tier, 0) >= 3
     OR v_plan IN ('tier_3', 'tier3', 'appsumo_tier3', 'appsumo_b2b', 'b2b_tier') THEN
    RETURN 1000;
  END IF;
  IF coalesce(p_tier, 0) >= 2
     OR v_plan IN ('tier_2', 'tier2', 'appsumo_tier2') THEN
    RETURN 200;
  END IF;
  IF coalesce(p_tier, 0) >= 1
     OR v_plan IN ('tier_1', 'tier1', 'appsumo_tier1') THEN
    RETURN 50;
  END IF;
  RETURN 0;
END;
$function$;
REVOKE ALL ON FUNCTION public."appsumo_monthly_quota"(p_tier integer, p_plan text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."appsumo_monthly_quota"(p_tier integer, p_plan text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."appsumo_monthly_quota"(p_tier integer, p_plan text) TO anon;
GRANT EXECUTE ON FUNCTION public."appsumo_monthly_quota"(p_tier integer, p_plan text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."appsumo_monthly_quota"(p_tier integer, p_plan text) TO service_role;
-- function can_claim_trial(_user_id uuid)
CREATE OR REPLACE FUNCTION public.can_claim_trial(_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.trial_claims WHERE user_id = _user_id
  ) AND (SELECT COUNT(*) FROM public.trial_claims) < 100;
$function$;
REVOKE ALL ON FUNCTION public."can_claim_trial"(_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."can_claim_trial"(_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."can_claim_trial"(_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."can_claim_trial"(_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."can_claim_trial"(_user_id uuid) TO service_role;
-- function check_pending_upgrades()
CREATE OR REPLACE FUNCTION public.check_pending_upgrades()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  pending_record RECORD;
BEGIN
  SELECT * INTO pending_record
  FROM public.pending_upgrades
  WHERE email = LOWER(NEW.email) AND processed = false
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.profiles
      SET subscription_plan = pending_record.plan,
          plan_type = pending_record.plan,
          updated_at = now()
      WHERE user_id = NEW.id OR id = NEW.id;
    UPDATE public.pending_upgrades
      SET processed = true, processed_at = now()
      WHERE id = pending_record.id;
  END IF;

  PERFORM public.claim_pending_pass_grants(NEW.id, NEW.email);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."check_pending_upgrades"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."check_pending_upgrades"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."check_pending_upgrades"() TO anon;
GRANT EXECUTE ON FUNCTION public."check_pending_upgrades"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."check_pending_upgrades"() TO service_role;
-- function claim_pending_pass_grants(user_id_input uuid, email_input text)
CREATE OR REPLACE FUNCTION public.claim_pending_pass_grants(user_id_input uuid, email_input text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  rec RECORD;
  claimed integer := 0;
  email_norm text;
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
$function$;
REVOKE ALL ON FUNCTION public."claim_pending_pass_grants"(user_id_input uuid, email_input text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."claim_pending_pass_grants"(user_id_input uuid, email_input text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."claim_pending_pass_grants"(user_id_input uuid, email_input text) TO anon;
GRANT EXECUTE ON FUNCTION public."claim_pending_pass_grants"(user_id_input uuid, email_input text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."claim_pending_pass_grants"(user_id_input uuid, email_input text) TO service_role;
-- function consume_b2b_credit(_org_id uuid, _amount integer, _reference_id text, _description text)
CREATE OR REPLACE FUNCTION public.consume_b2b_credit(_org_id uuid, _amount integer DEFAULT 10, _reference_id text DEFAULT NULL::text, _description text DEFAULT 'CV Evaluation'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_balance INTEGER;
BEGIN
  SELECT credits_balance INTO v_balance FROM public.b2b_credit_ledger WHERE organization_id = _org_id FOR UPDATE;
  IF v_balance IS NULL OR v_balance < _amount THEN RETURN FALSE; END IF;
  UPDATE public.b2b_credit_ledger SET credits_balance = credits_balance - _amount WHERE organization_id = _org_id;
  INSERT INTO public.b2b_credit_transactions (organization_id, amount, balance_after, transaction_type, reference_id, description)
  VALUES (_org_id, -_amount, v_balance - _amount, 'evaluation', _reference_id, _description);
  RETURN TRUE;
END;
$function$;
REVOKE ALL ON FUNCTION public."consume_b2b_credit"(_org_id uuid, _amount integer, _reference_id text, _description text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."consume_b2b_credit"(_org_id uuid, _amount integer, _reference_id text, _description text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."consume_b2b_credit"(_org_id uuid, _amount integer, _reference_id text, _description text) TO anon;
GRANT EXECUTE ON FUNCTION public."consume_b2b_credit"(_org_id uuid, _amount integer, _reference_id text, _description text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."consume_b2b_credit"(_org_id uuid, _amount integer, _reference_id text, _description text) TO service_role;
-- function consume_credit(_user_id uuid, _amount integer, _reason text)
CREATE OR REPLACE FUNCTION public.consume_credit(_user_id uuid, _amount integer DEFAULT 1, _reason text DEFAULT 'cv_optimization'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_balance INTEGER;
BEGIN
  SELECT credits_balance INTO v_balance FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF v_balance IS NULL OR v_balance < _amount THEN RETURN FALSE; END IF;
  UPDATE public.profiles SET credits_balance = credits_balance - _amount WHERE user_id = _user_id;
  INSERT INTO public.credit_transactions (user_id, amount, balance_after, transaction_type, reference_type, description)
  VALUES (_user_id, -_amount, v_balance - _amount, 'debit', 'feature', _reason);
  RETURN TRUE;
END;
$function$;
REVOKE ALL ON FUNCTION public."consume_credit"(_user_id uuid, _amount integer, _reason text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."consume_credit"(_user_id uuid, _amount integer, _reason text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."consume_credit"(_user_id uuid, _amount integer, _reason text) TO anon;
GRANT EXECUTE ON FUNCTION public."consume_credit"(_user_id uuid, _amount integer, _reason text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."consume_credit"(_user_id uuid, _amount integer, _reason text) TO service_role;
-- function consume_free_allowance(p_kind text)
CREATE OR REPLACE FUNCTION public.consume_free_allowance(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_left integer;
BEGIN
  IF v_uid IS NULL OR p_kind NOT IN ('proposal', 'cv') THEN
    RETURN NULL;
  END IF;

  IF p_kind = 'proposal' THEN
    UPDATE public.profiles
       SET free_proposals_left = free_proposals_left - 1
     WHERE ctid = (
       SELECT ctid FROM public.profiles
       WHERE (user_id = v_uid OR id = v_uid) AND free_proposals_left > 0
       LIMIT 1
     )
    RETURNING free_proposals_left INTO v_left;
  ELSE
    UPDATE public.profiles
       SET free_cvs_left = free_cvs_left - 1
     WHERE ctid = (
       SELECT ctid FROM public.profiles
       WHERE (user_id = v_uid OR id = v_uid) AND free_cvs_left > 0
       LIMIT 1
     )
    RETURNING free_cvs_left INTO v_left;
  END IF;

  RETURN v_left;
END;
$function$;
REVOKE ALL ON FUNCTION public."consume_free_allowance"(p_kind text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."consume_free_allowance"(p_kind text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."consume_free_allowance"(p_kind text) TO service_role;
-- function consume_free_allowance_for_user(p_user_id uuid, p_kind text)
CREATE OR REPLACE FUNCTION public.consume_free_allowance_for_user(p_user_id uuid, p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_left integer;
BEGIN
  IF p_user_id IS NULL OR p_kind NOT IN ('proposal', 'cv') THEN
    RETURN NULL;
  END IF;

  IF p_kind = 'proposal' THEN
    UPDATE public.profiles
       SET free_proposals_left = free_proposals_left - 1
     WHERE ctid = (
       SELECT ctid FROM public.profiles
       WHERE (user_id = p_user_id OR id = p_user_id) AND free_proposals_left > 0
       LIMIT 1
     )
    RETURNING free_proposals_left INTO v_left;
  ELSE
    UPDATE public.profiles
       SET free_cvs_left = free_cvs_left - 1
     WHERE ctid = (
       SELECT ctid FROM public.profiles
       WHERE (user_id = p_user_id OR id = p_user_id) AND free_cvs_left > 0
       LIMIT 1
     )
    RETURNING free_cvs_left INTO v_left;
  END IF;

  RETURN v_left;
END;
$function$;
REVOKE ALL ON FUNCTION public."consume_free_allowance_for_user"(p_user_id uuid, p_kind text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."consume_free_allowance_for_user"(p_user_id uuid, p_kind text) TO service_role;
-- function deduct_monthly_credit(user_id_input uuid, amount_input integer)
CREATE OR REPLACE FUNCTION public.deduct_monthly_credit(user_id_input uuid, amount_input integer DEFAULT 1)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_remaining integer := 0;
  v_pass integer := 0;
BEGIN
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
$function$;
REVOKE ALL ON FUNCTION public."deduct_monthly_credit"(user_id_input uuid, amount_input integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."deduct_monthly_credit"(user_id_input uuid, amount_input integer) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."deduct_monthly_credit"(user_id_input uuid, amount_input integer) TO anon;
GRANT EXECUTE ON FUNCTION public."deduct_monthly_credit"(user_id_input uuid, amount_input integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public."deduct_monthly_credit"(user_id_input uuid, amount_input integer) TO service_role;
-- function expire_stale_b2b_trials()
CREATE OR REPLACE FUNCTION public.expire_stale_b2b_trials()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.profiles
  SET
    is_trial_active = false,
    b2b_subscription_status = CASE
      WHEN b2b_subscription_status = 'active' THEN 'active'
      WHEN b2b_subscription_status = 'past_due' THEN 'past_due'
      ELSE 'canceled'
    END,
    updated_at = now()
  WHERE is_trial_active = true
    AND trial_ends_at IS NOT NULL
    AND trial_ends_at < now()
    AND COALESCE(b2b_subscription_status, 'none') <> 'active';
END;
$function$;
REVOKE ALL ON FUNCTION public."expire_stale_b2b_trials"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."expire_stale_b2b_trials"() TO anon;
GRANT EXECUTE ON FUNCTION public."expire_stale_b2b_trials"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."expire_stale_b2b_trials"() TO service_role;
-- function generate_appsumo_codes(p_count integer, p_tier_level integer)
CREATE OR REPLACE FUNCTION public.generate_appsumo_codes(p_count integer, p_tier_level integer)
 RETURNS TABLE(code text, tier_level integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  i integer;
  v_code text;
  v_tier text;
BEGIN
  IF p_count IS NULL OR p_count < 1 OR p_count > 500 THEN
    RAISE EXCEPTION 'count must be between 1 and 500';
  END IF;
  IF p_tier_level NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'tier_level must be 1, 2, or 3';
  END IF;

  v_tier := CASE p_tier_level WHEN 3 THEN 'tier_3' WHEN 2 THEN 'tier_2' ELSE 'tier_1' END;

  FOR i IN 1..p_count LOOP
    LOOP
      v_code := 'APPSM-'
        || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
        || '-'
        || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.appsumo_codes AS existing WHERE upper(existing.code) = v_code
      );
    END LOOP;

    INSERT INTO public.appsumo_codes (code, tier, tier_level, is_redeemed)
    VALUES (v_code, v_tier, p_tier_level, false);

    code := v_code;
    tier_level := p_tier_level;
    RETURN NEXT;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."generate_appsumo_codes"(p_count integer, p_tier_level integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."generate_appsumo_codes"(p_count integer, p_tier_level integer) TO service_role;
-- function generate_referral_code()
CREATE OR REPLACE FUNCTION public.generate_referral_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.referral_code IS NULL THEN
    NEW.referral_code := LOWER(SUBSTRING(MD5(NEW.user_id::text), 1, 8));
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."generate_referral_code"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."generate_referral_code"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."generate_referral_code"() TO anon;
GRANT EXECUTE ON FUNCTION public."generate_referral_code"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."generate_referral_code"() TO service_role;
-- function get_candidates_ranked(_job_posting_id uuid, _caller_user_id uuid)
CREATE OR REPLACE FUNCTION public.get_candidates_ranked(_job_posting_id uuid, _caller_user_id uuid)
 RETURNS TABLE(id uuid, candidate_name text, candidate_email text, match_score_percentage numeric, confidence_score numeric, statistical_metrics jsonb, ai_analysis jsonb, processing_status text, created_at timestamp with time zone, percentile_rank double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org_id UUID;
BEGIN
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = _caller_user_id;
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Not a member of any organization'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.job_postings jp WHERE jp.id = _job_posting_id AND jp.organization_id = v_org_id) THEN
    RAISE EXCEPTION 'Job posting not found or access denied';
  END IF;
  RETURN QUERY
  SELECT ce.id, ce.candidate_name, ce.candidate_email, ce.match_score_percentage,
         ce.confidence_score, ce.statistical_metrics, ce.ai_analysis, ce.processing_status,
         ce.created_at, PERCENT_RANK() OVER (ORDER BY ce.match_score_percentage) AS percentile_rank
  FROM public.candidate_evaluations ce
  WHERE ce.job_posting_id = _job_posting_id AND ce.organization_id = v_org_id
  ORDER BY ce.match_score_percentage DESC NULLS LAST;
END;
$function$;
REVOKE ALL ON FUNCTION public."get_candidates_ranked"(_job_posting_id uuid, _caller_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."get_candidates_ranked"(_job_posting_id uuid, _caller_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."get_candidates_ranked"(_job_posting_id uuid, _caller_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."get_candidates_ranked"(_job_posting_id uuid, _caller_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."get_candidates_ranked"(_job_posting_id uuid, _caller_user_id uuid) TO service_role;
-- function get_org_members(_admin_user_id uuid)
CREATE OR REPLACE FUNCTION public.get_org_members(_admin_user_id uuid)
 RETURNS TABLE(user_id uuid, full_name text, email text, org_role text, credits_balance integer, subscription_plan text, optimizations bigint, interviews bigint, latest_score integer, joined_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org_id UUID;
BEGIN
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = _admin_user_id AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN RAISE EXCEPTION 'Not authorized as org admin'; END IF;
  RETURN QUERY
  SELECT p.user_id, p.full_name, u.email, p.org_role, p.credits_balance, p.subscription_plan,
    COALESCE((SELECT COUNT(*) FROM public.application_outcomes ao WHERE ao.user_id = p.user_id), 0),
    COALESCE((SELECT COUNT(*) FROM public.application_outcomes ao WHERE ao.user_id = p.user_id AND ao.interview_invited = TRUE), 0),
    COALESCE((SELECT MAX(ao.ats_score_at_apply) FROM public.application_outcomes ao WHERE ao.user_id = p.user_id), 0),
    p.created_at
  FROM public.profiles p JOIN auth.users u ON u.id = p.user_id
  WHERE p.org_id = v_org_id ORDER BY p.created_at;
END;
$function$;
REVOKE ALL ON FUNCTION public."get_org_members"(_admin_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."get_org_members"(_admin_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."get_org_members"(_admin_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."get_org_members"(_admin_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."get_org_members"(_admin_user_id uuid) TO service_role;
-- function get_trial_claims_count()
CREATE OR REPLACE FUNCTION public.get_trial_claims_count()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COUNT(*)::integer FROM public.trial_claims;
$function$;
REVOKE ALL ON FUNCTION public."get_trial_claims_count"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."get_trial_claims_count"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."get_trial_claims_count"() TO anon;
GRANT EXECUTE ON FUNCTION public."get_trial_claims_count"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."get_trial_claims_count"() TO service_role;
-- function grant_org_admin(_user_id uuid, _org_id uuid)
CREATE OR REPLACE FUNCTION public.grant_org_admin(_user_id uuid, _org_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.profiles SET org_role = 'org_admin', org_id = _org_id WHERE user_id = _user_id;
END;
$function$;
REVOKE ALL ON FUNCTION public."grant_org_admin"(_user_id uuid, _org_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."grant_org_admin"(_user_id uuid, _org_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."grant_org_admin"(_user_id uuid, _org_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."grant_org_admin"(_user_id uuid, _org_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."grant_org_admin"(_user_id uuid, _org_id uuid) TO service_role;
-- function grant_single_pass(user_id_input uuid, provider_input text, event_id_input text, email_input text)
CREATE OR REPLACE FUNCTION public.grant_single_pass(user_id_input uuid, provider_input text, event_id_input text, email_input text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_credits integer := 0;
BEGIN
  IF user_id_input IS NULL THEN
    RETURN 0;
  END IF;

  SELECT COALESCE(single_pass_credits, 0) INTO v_credits
  FROM public.profiles
  WHERE user_id = user_id_input OR id = user_id_input
  LIMIT 1
  FOR UPDATE;

  UPDATE public.profiles
  SET
    single_pass_credits = COALESCE(single_pass_credits, 0) + 1,
    plan_type = CASE
      WHEN COALESCE(plan_type, 'free') IN ('free', '', 'none', 'trial') THEN 'single_pass'
      ELSE plan_type
    END,
    subscription_plan = CASE
      WHEN COALESCE(subscription_plan, 'free') IN ('free', '', 'none', 'trial') THEN 'single_pass'
      ELSE subscription_plan
    END,
    subscription_status = COALESCE(NULLIF(subscription_status, ''), 'active'),
    updated_at = now()
  WHERE user_id = user_id_input OR id = user_id_input
  RETURNING single_pass_credits INTO v_credits;

  RETURN COALESCE(v_credits, 1);
END;
$function$;
REVOKE ALL ON FUNCTION public."grant_single_pass"(user_id_input uuid, provider_input text, event_id_input text, email_input text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."grant_single_pass"(user_id_input uuid, provider_input text, event_id_input text, email_input text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."grant_single_pass"(user_id_input uuid, provider_input text, event_id_input text, email_input text) TO anon;
GRANT EXECUTE ON FUNCTION public."grant_single_pass"(user_id_input uuid, provider_input text, event_id_input text, email_input text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."grant_single_pass"(user_id_input uuid, provider_input text, event_id_input text, email_input text) TO service_role;
-- function handle_new_user()
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ref TEXT;
  v_name TEXT;
  v_provider TEXT;
BEGIN
  v_ref := new.raw_user_meta_data ->> 'referred_by';
  v_name := COALESCE(
    NULLIF(new.raw_user_meta_data ->> 'full_name', ''),
    NULLIF(new.raw_user_meta_data ->> 'name', ''),
    NULLIF(new.raw_user_meta_data ->> 'given_name', ''),
    split_part(COALESCE(new.email, ''), '@', 1)
  );
  v_provider := COALESCE(new.raw_app_meta_data ->> 'provider', 'email');

  INSERT INTO public.profiles (
    user_id,
    full_name,
    credits_balance,
    free_credits_granted,
    plan_type,
    referred_by,
    free_proposals_left,
    free_cvs_left,
    auth_provider
  )
  VALUES (
    new.id,
    v_name,
    100,
    TRUE,
    'FREE',
    v_ref,
    1,
    1,
    v_provider
  )
  ON CONFLICT (user_id) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1
    FROM public.credit_transactions
    WHERE user_id = new.id
      AND transaction_type = 'signup_bonus'
  ) THEN
    INSERT INTO public.credit_transactions (
      user_id, amount, balance_after, transaction_type, reference_type, description
    )
    VALUES (
      new.id, 100, 100, 'signup_bonus', 'system', 'Welcome bonus – 100 credits'
    );
  END IF;

  IF v_ref IS NOT NULL THEN
    UPDATE public.affiliate_codes
    SET total_referrals = total_referrals + 1
    WHERE code = UPPER(v_ref) AND is_active = TRUE;
  END IF;

  BEGIN
    PERFORM public.claim_pending_pass_grants(new.id, new.email);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN new;
END;
$function$;
REVOKE ALL ON FUNCTION public."handle_new_user"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO anon;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO service_role;
-- function has_role(_user_id uuid, _role app_role)
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$function$;
REVOKE ALL ON FUNCTION public."has_role"(_user_id uuid, _role app_role) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."has_role"(_user_id uuid, _role app_role) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."has_role"(_user_id uuid, _role app_role) TO anon;
GRANT EXECUTE ON FUNCTION public."has_role"(_user_id uuid, _role app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public."has_role"(_user_id uuid, _role app_role) TO service_role;
-- function is_appsumo_lifetime_profile(p_row profiles)
CREATE OR REPLACE FUNCTION public.is_appsumo_lifetime_profile(p_row profiles)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
BEGIN
  IF COALESCE(p_row.appsumo_tier, 0) >= 1 THEN RETURN true; END IF;
  IF COALESCE(p_row.appsumo_codes_count, 0) >= 1 THEN RETURN true; END IF;
  IF lower(COALESCE(p_row.appsumo_plan, '')) ~ '(tier_?[123]|appsumo)' THEN RETURN true; END IF;
  IF lower(COALESCE(p_row.subscription_tier, '')) LIKE 'appsumo%' THEN RETURN true; END IF;
  IF lower(COALESCE(p_row.plan_type, '')) LIKE 'appsumo%' THEN RETURN true; END IF;
  RETURN false;
END;
$function$;
REVOKE ALL ON FUNCTION public."is_appsumo_lifetime_profile"(p_row profiles) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."is_appsumo_lifetime_profile"(p_row profiles) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."is_appsumo_lifetime_profile"(p_row profiles) TO anon;
GRANT EXECUTE ON FUNCTION public."is_appsumo_lifetime_profile"(p_row profiles) TO authenticated;
GRANT EXECUTE ON FUNCTION public."is_appsumo_lifetime_profile"(p_row profiles) TO service_role;
-- function notify_new_user_signup()
CREATE OR REPLACE FUNCTION public.notify_new_user_signup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE supabase_url text; service_key text;
BEGIN
  SELECT decrypted_secret INTO supabase_url FROM vault.decrypted_secrets WHERE name = 'SUPABASE_URL' LIMIT 1;
  SELECT decrypted_secret INTO service_key  FROM vault.decrypted_secrets WHERE name = 'SUPABASE_SERVICE_ROLE_KEY' LIMIT 1;
  IF supabase_url IS NOT NULL AND service_key IS NOT NULL THEN
    PERFORM extensions.http_post(
      url     := supabase_url || '/functions/v1/notify-new-user',
      body    := json_build_object('email', NEW.email, 'full_name', COALESCE(NEW.raw_user_meta_data->>'full_name', ''))::text,
      headers := json_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || service_key)::jsonb
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."notify_new_user_signup"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."notify_new_user_signup"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."notify_new_user_signup"() TO anon;
GRANT EXECUTE ON FUNCTION public."notify_new_user_signup"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."notify_new_user_signup"() TO service_role;
-- function redeem_appsumo_code(code_input text)
CREATE OR REPLACE FUNCTION public.redeem_appsumo_code(code_input text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_code public.appsumo_codes%ROWTYPE;
  v_raw text;
  v_rank integer;
  v_effective integer;
  v_limit integer;
  v_plan_tier text;
  v_plan_type text;
  v_appsumo_plan text;
  v_label text;
  v_count integer;
  v_updated integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'sign_in', 'message', 'Sign in to redeem your code.');
  END IF;

  IF trim(coalesce(code_input, '')) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_code', 'message', 'This code is not valid. Check it and try again.');
  END IF;

  SELECT * INTO v_code
  FROM public.appsumo_codes
  WHERE upper(trim(code)) = upper(trim(code_input))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_code', 'message', 'This code is not valid. Check it and try again.');
  END IF;

  IF coalesce(v_code.is_redeemed, false) OR v_code.redeemed_by IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'already_redeemed', 'message', 'This code has already been used.');
  END IF;

  IF v_code.expires_at IS NOT NULL AND v_code.expires_at <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'expired', 'message', 'This code has expired.');
  END IF;

  IF v_code.tier_level IN (1, 2, 3) THEN
    v_rank := v_code.tier_level;
  ELSE
    v_raw := lower(replace(trim(coalesce(v_code.tier, '')), '-', '_'));
    IF v_raw IN ('tier3', 'tier_3', 'appsumo_tier3', 'appsumo_b2b', 'b2b_tier', 'agency', 'b2b', 'enterprise') THEN
      v_rank := 3;
    ELSIF v_raw IN ('tier2', 'tier_2', 'appsumo_tier2', 'pro') THEN
      v_rank := 2;
    ELSE
      v_rank := 1;
    END IF;
  END IF;

  SELECT GREATEST(coalesce(appsumo_tier, 0), v_rank)
  INTO v_effective
  FROM public.profiles
  WHERE user_id = v_uid OR id = v_uid
  ORDER BY CASE WHEN user_id = v_uid THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_effective IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'profile_missing', 'message', 'Your profile is not ready yet. Wait a moment and try again.');
  END IF;

  UPDATE public.appsumo_codes
  SET is_redeemed = true, redeemed_by = v_uid, redeemed_at = now()
  WHERE id = v_code.id
    AND coalesce(is_redeemed, false) = false
    AND redeemed_by IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'already_redeemed', 'message', 'This code has already been used.');
  END IF;

  v_limit := CASE WHEN v_effective >= 3 THEN 1000 WHEN v_effective = 2 THEN 200 ELSE 50 END;
  v_plan_tier := CASE WHEN v_effective >= 3 THEN 'agency' WHEN v_effective = 2 THEN 'pro' ELSE 'starter' END;
  v_plan_type := CASE WHEN v_effective >= 3 THEN 'appsumo_b2b' WHEN v_effective = 2 THEN 'appsumo_tier2' ELSE 'appsumo_tier1' END;
  v_appsumo_plan := CASE WHEN v_effective >= 3 THEN 'tier_3' WHEN v_effective = 2 THEN 'tier_2' ELSE 'tier_1' END;
  v_label := CASE v_plan_tier WHEN 'agency' THEN 'AppSumo Agency' WHEN 'pro' THEN 'AppSumo Pro' ELSE 'AppSumo Starter' END;

  SELECT count(*) INTO v_count
  FROM public.appsumo_codes
  WHERE coalesce(is_redeemed, false) = true AND redeemed_by = v_uid;

  UPDATE public.profiles
  SET
    is_appsumo = true,
    plan_tier = v_plan_tier,
    tier = v_plan_tier,
    appsumo_tier = v_effective,
    appsumo_plan = v_appsumo_plan,
    appsumo_codes_count = GREATEST(coalesce(appsumo_codes_count, 0), coalesce(v_count, v_effective)),
    plan_type = v_plan_type,
    subscription_tier = v_plan_type,
    subscription_plan = v_plan_type,
    credits_limit = v_limit,
    monthly_credit_limit = v_limit,
    remaining_credits = v_limit,
    credits_remaining = v_limit,
    credits_balance = v_limit,
    credits = v_limit,
    b2b_access = (v_effective >= 3),
    apply_queue_access = (v_effective >= 2),
    credit_reset_date = coalesce(credit_reset_date, now()) + interval '1 month',
    credits_reset_at = coalesce(credits_reset_at, now()) + interval '1 month',
    updated_at = now()
  WHERE user_id = v_uid OR id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'error', null,
    'tier', v_appsumo_plan,
    'tier_level', v_effective,
    'plan_tier', v_plan_tier,
    'tier_label', v_label,
    'monthly_limit', v_limit,
    'credits_limit', v_limit,
    'b2b_access', (v_effective >= 3),
    'apply_queue_access', (v_effective >= 2),
    'message', format('%s is now active.', v_label)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."redeem_appsumo_code"(code_input text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."redeem_appsumo_code"(code_input text) TO anon;
GRANT EXECUTE ON FUNCTION public."redeem_appsumo_code"(code_input text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."redeem_appsumo_code"(code_input text) TO service_role;
-- function redeem_org_license(_user_id uuid, _key text)
CREATE OR REPLACE FUNCTION public.redeem_org_license(_user_id uuid, _key text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org public.organizations%ROWTYPE; v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = _user_id;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;
  IF v_profile.org_id IS NOT NULL THEN RETURN 'already_member'; END IF;
  SELECT * INTO v_org FROM public.organizations WHERE license_key = _key AND is_active = TRUE;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;
  IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN RETURN 'expired'; END IF;
  IF v_org.used_seats >= v_org.max_seats THEN RETURN 'no_seats'; END IF;
  UPDATE public.profiles SET org_id = v_org.id, plan_type = 'B2B_ENTERPRISE', subscription_plan = 'elite' WHERE user_id = _user_id;
  UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id = v_org.id;
  RETURN 'ok';
END;
$function$;
REVOKE ALL ON FUNCTION public."redeem_org_license"(_user_id uuid, _key text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."redeem_org_license"(_user_id uuid, _key text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."redeem_org_license"(_user_id uuid, _key text) TO anon;
GRANT EXECUTE ON FUNCTION public."redeem_org_license"(_user_id uuid, _key text) TO authenticated;
GRANT EXECUTE ON FUNCTION public."redeem_org_license"(_user_id uuid, _key text) TO service_role;
-- function refresh_appsumo_monthly_credits()
CREATE OR REPLACE FUNCTION public.refresh_appsumo_monthly_credits()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer := 0;
BEGIN
  UPDATE public.profiles p
  SET
    remaining_credits = GREATEST(COALESCE(p.monthly_credit_limit, 0), public.appsumo_monthly_quota(p.appsumo_tier, p.appsumo_plan)),
    credits_remaining = GREATEST(COALESCE(p.monthly_credit_limit, 0), public.appsumo_monthly_quota(p.appsumo_tier, p.appsumo_plan)),
    credits_balance = GREATEST(COALESCE(p.monthly_credit_limit, 0), public.appsumo_monthly_quota(p.appsumo_tier, p.appsumo_plan)),
    monthly_credit_limit = GREATEST(COALESCE(p.monthly_credit_limit, 0), public.appsumo_monthly_quota(p.appsumo_tier, p.appsumo_plan)),
    credit_reset_date = now() + interval '1 month',
    updated_at = now()
  WHERE public.is_appsumo_lifetime_profile(p)
    AND p.credit_reset_date IS NOT NULL
    AND p.credit_reset_date <= now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."refresh_appsumo_monthly_credits"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."refresh_appsumo_monthly_credits"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."refresh_appsumo_monthly_credits"() TO anon;
GRANT EXECUTE ON FUNCTION public."refresh_appsumo_monthly_credits"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."refresh_appsumo_monthly_credits"() TO service_role;
-- function remove_org_member(_admin_user_id uuid, _member_user_id uuid)
CREATE OR REPLACE FUNCTION public.remove_org_member(_admin_user_id uuid, _member_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_org_id UUID;
BEGIN
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = _admin_user_id AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN RETURN FALSE; END IF;
  UPDATE public.profiles SET org_id = NULL, plan_type = 'FREE', subscription_plan = 'free', org_role = 'user'
    WHERE user_id = _member_user_id AND org_id = v_org_id;
  UPDATE public.organizations SET used_seats = GREATEST(0, used_seats - 1) WHERE id = v_org_id;
  RETURN TRUE;
END;
$function$;
REVOKE ALL ON FUNCTION public."remove_org_member"(_admin_user_id uuid, _member_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."remove_org_member"(_admin_user_id uuid, _member_user_id uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."remove_org_member"(_admin_user_id uuid, _member_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."remove_org_member"(_admin_user_id uuid, _member_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."remove_org_member"(_admin_user_id uuid, _member_user_id uuid) TO service_role;
-- function reset_daily_usage()
CREATE OR REPLACE FUNCTION public.reset_daily_usage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.last_usage_reset::date < CURRENT_DATE THEN
    NEW.daily_proposals_used := 0;
    NEW.last_usage_reset := now();
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."reset_daily_usage"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."reset_daily_usage"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."reset_daily_usage"() TO anon;
GRANT EXECUTE ON FUNCTION public."reset_daily_usage"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."reset_daily_usage"() TO service_role;
-- function reset_monthly_credits_if_due(user_id_input uuid)
CREATE OR REPLACE FUNCTION public.reset_monthly_credits_if_due(user_id_input uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row         public.profiles%ROWTYPE;
  v_limit       integer;
  v_remaining   integer;
  v_new_balance integer;
  v_period      text;
  v_status      text;
  v_appsumo     boolean;
BEGIN
  SELECT * INTO v_row
  FROM public.profiles
  WHERE user_id = user_id_input OR id = user_id_input
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  v_remaining := COALESCE(v_row.remaining_credits, v_row.credits_balance, 0);
  v_limit     := COALESCE(v_row.monthly_credit_limit, 0);
  v_period    := COALESCE(v_row.billing_period, 'monthly');
  v_status    := COALESCE(v_row.subscription_status, 'active');
  v_appsumo   := public.is_appsumo_lifetime_profile(v_row);

  IF v_appsumo THEN
    IF v_limit <= 0 THEN
      v_limit := public.appsumo_monthly_quota(v_row.appsumo_tier, v_row.appsumo_plan);
    END IF;
    IF v_row.credit_reset_date IS NULL OR v_row.credit_reset_date > now() THEN
      RETURN v_remaining;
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

  IF v_row.credit_reset_date IS NULL OR v_row.credit_reset_date > now() THEN
    RETURN v_remaining;
  END IF;

  IF v_status = 'paused' THEN
    UPDATE public.profiles
    SET credit_reset_date = now() + interval '1 month', updated_at = now()
    WHERE id = v_row.id;
    RETURN v_remaining;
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
$function$;
REVOKE ALL ON FUNCTION public."reset_monthly_credits_if_due"(user_id_input uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."reset_monthly_credits_if_due"(user_id_input uuid) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."reset_monthly_credits_if_due"(user_id_input uuid) TO anon;
GRANT EXECUTE ON FUNCTION public."reset_monthly_credits_if_due"(user_id_input uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public."reset_monthly_credits_if_due"(user_id_input uuid) TO service_role;
-- function reward_referral_signup()
CREATE OR REPLACE FUNCTION public.reward_referral_signup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := lower(btrim(coalesce(NEW.referred_by, '')));
  v_referrer uuid;
  v_rewarded timestamptz;
  v_count integer;
BEGIN
  IF v_code = '' OR length(v_code) < 4 OR length(v_code) > 32 OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT user_id, referral_reward_at
    INTO v_referrer, v_rewarded
  FROM public.profiles
  WHERE lower(referral_code) = v_code
    AND user_id IS DISTINCT FROM NEW.user_id
  LIMIT 1;

  IF v_referrer IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.referrals (referrer_user_id, referred_user_id, credits_awarded)
  VALUES (v_referrer, NEW.user_id, 0)
  ON CONFLICT (referred_user_id) DO NOTHING;

  SELECT count(*)::integer INTO v_count
  FROM public.referrals
  WHERE referrer_user_id = v_referrer;

  IF v_count >= 5 AND v_rewarded IS NULL THEN
    UPDATE public.profiles
    SET bonus_credits = coalesce(bonus_credits, 0) + 50,
        credits_remaining = coalesce(credits_remaining, 0) + 50,
        remaining_credits = coalesce(remaining_credits, 0) + 50,
        referral_reward_at = now()
    WHERE user_id = v_referrer
      AND referral_reward_at IS NULL;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."reward_referral_signup"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."reward_referral_signup"() TO service_role;
-- function rls_auto_enable()
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION public."rls_auto_enable"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO anon;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."rls_auto_enable"() TO service_role;
-- function search_talent_pool(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[])
CREATE OR REPLACE FUNCTION public.search_talent_pool(_org_id uuid, _query_embedding vector, _match_threshold double precision DEFAULT 0.65, _match_count integer DEFAULT 20, _min_score double precision DEFAULT 0, _verdict_filter text[] DEFAULT NULL::text[])
 RETURNS TABLE(id uuid, candidate_name text, candidate_email text, job_posting_id uuid, match_score_percentage numeric, confidence_score numeric, statistical_metrics jsonb, ai_analysis jsonb, processing_status text, created_at timestamp with time zone, similarity double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  RETURN QUERY
  SELECT ce.id, ce.candidate_name, ce.candidate_email, ce.job_posting_id,
         ce.match_score_percentage, ce.confidence_score, ce.statistical_metrics,
         ce.ai_analysis, ce.processing_status, ce.created_at,
         1 - (ce.embedding <=> _query_embedding) AS similarity
  FROM public.candidate_evaluations ce
  WHERE ce.organization_id = _org_id
    AND ce.processing_status = 'completed'
    AND ce.embedding IS NOT NULL
    AND (ce.match_score_percentage IS NULL OR ce.match_score_percentage >= _min_score)
    AND (_verdict_filter IS NULL OR (ce.ai_analysis->>'hiring_verdict') = ANY(_verdict_filter))
    AND 1 - (ce.embedding <=> _query_embedding) >= _match_threshold
  ORDER BY ce.embedding <=> _query_embedding
  LIMIT _match_count;
END;
$function$;
REVOKE ALL ON FUNCTION public."search_talent_pool"(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."search_talent_pool"(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[]) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."search_talent_pool"(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[]) TO anon;
GRANT EXECUTE ON FUNCTION public."search_talent_pool"(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public."search_talent_pool"(_org_id uuid, _query_embedding vector, _match_threshold double precision, _match_count integer, _min_score double precision, _verdict_filter text[]) TO service_role;
-- function start_b2b_cardless_trial()
CREATE OR REPLACE FUNCTION public.start_b2b_cardless_trial()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  rec public.profiles%ROWTYPE;
  ends timestamptz;
BEGIN
  IF uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT * INTO rec
  FROM public.profiles
  WHERE user_id = uid OR id = uid
  LIMIT 1;

  IF rec.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'profile_not_found');
  END IF;

  IF COALESCE(rec.b2b_subscription_status, 'none') = 'active' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_active');
  END IF;

  IF COALESCE(rec.has_used_trial, false) OR COALESCE(rec.trial_claimed, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'trial_already_used');
  END IF;

  ends := now() + interval '14 days';

  UPDATE public.profiles
  SET
    trial_started_at = now(),
    trial_ends_at = ends,
    is_trial_active = true,
    has_used_trial = true,
    trial_claimed = true,
    b2b_subscription_status = 'trialing',
    updated_at = now()
  WHERE id = rec.id;

  RETURN jsonb_build_object(
    'ok', true,
    'trial_started_at', now(),
    'trial_ends_at', ends,
    'b2b_subscription_status', 'trialing'
  );
END;
$function$;
REVOKE ALL ON FUNCTION public."start_b2b_cardless_trial"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."start_b2b_cardless_trial"() TO anon;
GRANT EXECUTE ON FUNCTION public."start_b2b_cardless_trial"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."start_b2b_cardless_trial"() TO service_role;
-- function sync_appsumo_code_tier()
CREATE OR REPLACE FUNCTION public.sync_appsumo_code_tier()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.tier_level IS NULL THEN
    IF lower(replace(coalesce(NEW.tier, ''), '-', '_')) IN ('tier3', 'tier_3', 'appsumo_tier3', 'appsumo_b2b', 'b2b_tier', 'agency', 'b2b', 'enterprise') THEN
      NEW.tier_level := 3;
    ELSIF lower(replace(coalesce(NEW.tier, ''), '-', '_')) IN ('tier2', 'tier_2', 'appsumo_tier2', 'pro') THEN
      NEW.tier_level := 2;
    ELSE
      NEW.tier_level := 1;
    END IF;
  END IF;

  IF NEW.tier IS NULL OR btrim(NEW.tier) = '' THEN
    NEW.tier := CASE NEW.tier_level WHEN 3 THEN 'tier_3' WHEN 2 THEN 'tier_2' ELSE 'tier_1' END;
  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."sync_appsumo_code_tier"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_code_tier"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_code_tier"() TO anon;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_code_tier"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_code_tier"() TO service_role;
-- function sync_appsumo_plan_from_tier()
CREATE OR REPLACE FUNCTION public.sync_appsumo_plan_from_tier()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.appsumo_plan := CASE
    WHEN COALESCE(NEW.appsumo_tier, 0) >= 3 THEN 'tier_3'
    WHEN COALESCE(NEW.appsumo_tier, 0) >= 2 THEN 'tier_2'
    WHEN COALESCE(NEW.appsumo_tier, 0) >= 1 THEN 'tier_1'
    ELSE COALESCE(NEW.appsumo_plan, 'none')
  END;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."sync_appsumo_plan_from_tier"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_plan_from_tier"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_plan_from_tier"() TO anon;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_plan_from_tier"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."sync_appsumo_plan_from_tier"() TO service_role;
-- function update_updated_at_column()
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public."update_updated_at_column"() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public."update_updated_at_column"() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public."update_updated_at_column"() TO anon;
GRANT EXECUTE ON FUNCTION public."update_updated_at_column"() TO authenticated;
GRANT EXECUTE ON FUNCTION public."update_updated_at_column"() TO service_role;
DROP POLICY IF EXISTS "Service role manages affiliate clicks" ON "public"."affiliate_clicks";
CREATE POLICY "Service role manages affiliate clicks" ON "public"."affiliate_clicks" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'service_role'::text)) WITH CHECK ((auth.role() = 'service_role'::text));
DROP POLICY IF EXISTS "Service role can manage affiliate_codes" ON "public"."affiliate_codes";
CREATE POLICY "Service role can manage affiliate_codes" ON "public"."affiliate_codes" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'service_role'::text));
DROP POLICY IF EXISTS "Partners read own commissions" ON "public"."affiliate_commissions";
CREATE POLICY "Partners read own commissions" ON "public"."affiliate_commissions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((partner_id IN ( SELECT affiliate_partners.id
   FROM affiliate_partners
  WHERE (affiliate_partners.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Partners insert own row" ON "public"."affiliate_partners";
CREATE POLICY "Partners insert own row" ON "public"."affiliate_partners" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Partners read own row" ON "public"."affiliate_partners";
CREATE POLICY "Partners read own row" ON "public"."affiliate_partners" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Partners update own row" ON "public"."affiliate_partners";
CREATE POLICY "Partners update own row" ON "public"."affiliate_partners" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can manage their own knowledge base" ON "public"."agency_knowledge_base";
CREATE POLICY "Users can manage their own knowledge base" ON "public"."agency_knowledge_base" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users manage own agency knowledge base" ON "public"."agency_knowledge_base";
CREATE POLICY "Users manage own agency knowledge base" ON "public"."agency_knowledge_base" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Org admins can view member outcomes" ON "public"."application_outcomes";
CREATE POLICY "Org admins can view member outcomes" ON "public"."application_outcomes" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM (profiles p
     JOIN profiles admin_p ON ((admin_p.org_id = p.org_id)))
  WHERE ((p.user_id = application_outcomes.user_id) AND (admin_p.user_id = auth.uid()) AND (admin_p.org_role = 'org_admin'::text)))));
DROP POLICY IF EXISTS "Users can manage own outcomes" ON "public"."application_outcomes";
CREATE POLICY "Users can manage own outcomes" ON "public"."application_outcomes" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can delete own applications" ON "public"."applications";
CREATE POLICY "Users can delete own applications" ON "public"."applications" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can insert own applications" ON "public"."applications";
CREATE POLICY "Users can insert own applications" ON "public"."applications" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can update own applications" ON "public"."applications";
CREATE POLICY "Users can update own applications" ON "public"."applications" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view own applications" ON "public"."applications";
CREATE POLICY "Users can view own applications" ON "public"."applications" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can delete own queue" ON "public"."apply_queue";
CREATE POLICY "Users can delete own queue" ON "public"."apply_queue" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can insert own queue" ON "public"."apply_queue";
CREATE POLICY "Users can insert own queue" ON "public"."apply_queue" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can update own queue" ON "public"."apply_queue";
CREATE POLICY "Users can update own queue" ON "public"."apply_queue" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view own queue" ON "public"."apply_queue";
CREATE POLICY "Users can view own queue" ON "public"."apply_queue" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Org members can view credit balance" ON "public"."b2b_credit_ledger";
CREATE POLICY "Org members can view credit balance" ON "public"."b2b_credit_ledger" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Anyone can view credit packages" ON "public"."b2b_credit_packages";
CREATE POLICY "Anyone can view credit packages" ON "public"."b2b_credit_packages" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_active = true));
DROP POLICY IF EXISTS "Org members can view credit transactions" ON "public"."b2b_credit_transactions";
CREATE POLICY "Org members can view credit transactions" ON "public"."b2b_credit_transactions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Users access own memory" ON "public"."b2b_memory_bank";
CREATE POLICY "Users access own memory" ON "public"."b2b_memory_bank" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "HR managers can delete evaluations" ON "public"."candidate_evaluations";
CREATE POLICY "HR managers can delete evaluations" ON "public"."candidate_evaluations" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = candidate_evaluations.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text]))))));
DROP POLICY IF EXISTS "Org members can insert evaluations" ON "public"."candidate_evaluations";
CREATE POLICY "Org members can insert evaluations" ON "public"."candidate_evaluations" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Org members can update evaluations" ON "public"."candidate_evaluations";
CREATE POLICY "Org members can update evaluations" ON "public"."candidate_evaluations" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid())))) WITH CHECK ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Org members can view evaluations" ON "public"."candidate_evaluations";
CREATE POLICY "Org members can view evaluations" ON "public"."candidate_evaluations" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Users access own activities" ON "public"."command_center_activities";
CREATE POLICY "Users access own activities" ON "public"."command_center_activities" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Org members can read audit logs" ON "public"."compliance_audit_logs";
CREATE POLICY "Org members can read audit logs" ON "public"."compliance_audit_logs" AS PERMISSIVE FOR SELECT TO PUBLIC USING (((user_id = auth.uid()) OR (organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) OR (p.id = auth.uid()))))));
DROP POLICY IF EXISTS "Users can insert own audit logs" ON "public"."compliance_audit_logs";
CREATE POLICY "Users can insert own audit logs" ON "public"."compliance_audit_logs" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (((user_id = auth.uid()) OR (user_id IS NULL)));
DROP POLICY IF EXISTS "Admins can manage credit packages" ON "public"."credit_packages";
CREATE POLICY "Admins can manage credit packages" ON "public"."credit_packages" AS PERMISSIVE FOR ALL TO "authenticated" USING (has_role(auth.uid(), 'admin'::app_role)) WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Anyone can view active credit packages" ON "public"."credit_packages";
CREATE POLICY "Anyone can view active credit packages" ON "public"."credit_packages" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_active = true));
DROP POLICY IF EXISTS "Credit transactions owner or admin can read" ON "public"."credit_transactions";
CREATE POLICY "Credit transactions owner or admin can read" ON "public"."credit_transactions" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role)));
DROP POLICY IF EXISTS "No direct credit transaction inserts" ON "public"."credit_transactions";
CREATE POLICY "No direct credit transaction inserts" ON "public"."credit_transactions" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK (false);
DROP POLICY IF EXISTS "HR managers and owners can manage job postings" ON "public"."job_postings";
CREATE POLICY "HR managers and owners can manage job postings" ON "public"."job_postings" AS PERMISSIVE FOR ALL TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = job_postings.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text])))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = job_postings.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text]))))));
DROP POLICY IF EXISTS "Org members can view job postings" ON "public"."job_postings";
CREATE POLICY "Org members can view job postings" ON "public"."job_postings" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Admins can delete leads" ON "public"."leads";
CREATE POLICY "Admins can delete leads" ON "public"."leads" AS PERMISSIVE FOR DELETE TO "authenticated" USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins can update leads" ON "public"."leads";
CREATE POLICY "Admins can update leads" ON "public"."leads" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Admins can view all leads" ON "public"."leads";
CREATE POLICY "Admins can view all leads" ON "public"."leads" AS PERMISSIVE FOR SELECT TO "authenticated" USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Anyone can insert leads" ON "public"."leads";
CREATE POLICY "Anyone can insert leads" ON "public"."leads" AS PERMISSIVE FOR INSERT TO "anon", "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Users read own ls subscriptions" ON "public"."lemonsqueezy_subscriptions";
CREATE POLICY "Users read own ls subscriptions" ON "public"."lemonsqueezy_subscriptions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Org members can view invites" ON "public"."organization_invites";
CREATE POLICY "Org members can view invites" ON "public"."organization_invites" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) OR (p.id = auth.uid())))));
DROP POLICY IF EXISTS "Owners can manage invites" ON "public"."organization_invites";
CREATE POLICY "Owners can manage invites" ON "public"."organization_invites" AS PERMISSIVE FOR ALL TO PUBLIC USING (((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = organization_invites.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text]))))) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE (((p.user_id = auth.uid()) OR (p.id = auth.uid())) AND (p.org_id = organization_invites.organization_id) AND (p.org_role = ANY (ARRAY['org_admin'::text, 'owner'::text]))))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = organization_invites.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text]))))) OR (EXISTS ( SELECT 1
   FROM profiles p
  WHERE (((p.user_id = auth.uid()) OR (p.id = auth.uid())) AND (p.org_id = organization_invites.organization_id) AND (p.org_role = ANY (ARRAY['org_admin'::text, 'owner'::text]))))) OR (organization_id IS NULL)));
DROP POLICY IF EXISTS "Members can view their org's member list" ON "public"."organization_members";
CREATE POLICY "Members can view their org's member list" ON "public"."organization_members" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((organization_id IN ( SELECT p.org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid()))));
DROP POLICY IF EXISTS "Owners and HR managers can insert members" ON "public"."organization_members";
CREATE POLICY "Owners and HR managers can insert members" ON "public"."organization_members" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = organization_members.organization_id) AND (om.user_id = auth.uid()) AND (om.role = ANY (ARRAY['owner'::text, 'hr_manager'::text]))))));
DROP POLICY IF EXISTS "Owners can delete members" ON "public"."organization_members";
CREATE POLICY "Owners can delete members" ON "public"."organization_members" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM organization_members om
  WHERE ((om.organization_id = organization_members.organization_id) AND (om.user_id = auth.uid()) AND (om.role = 'owner'::text)))));
DROP POLICY IF EXISTS "Members can read own org" ON "public"."organizations";
CREATE POLICY "Members can read own org" ON "public"."organizations" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.user_id = auth.uid()) AND (p.org_id = organizations.id)))));
DROP POLICY IF EXISTS "Service role manages organizations" ON "public"."organizations";
CREATE POLICY "Service role manages organizations" ON "public"."organizations" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'service_role'::text));
DROP POLICY IF EXISTS "Users can insert own outcomes" ON "public"."outcome_tracking";
CREATE POLICY "Users can insert own outcomes" ON "public"."outcome_tracking" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can update own outcomes" ON "public"."outcome_tracking";
CREATE POLICY "Users can update own outcomes" ON "public"."outcome_tracking" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view own outcomes" ON "public"."outcome_tracking";
CREATE POLICY "Users can view own outcomes" ON "public"."outcome_tracking" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Only admins can delete pending_upgrades" ON "public"."pending_upgrades";
CREATE POLICY "Only admins can delete pending_upgrades" ON "public"."pending_upgrades" AS PERMISSIVE FOR DELETE TO PUBLIC USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Only admins can insert pending_upgrades" ON "public"."pending_upgrades";
CREATE POLICY "Only admins can insert pending_upgrades" ON "public"."pending_upgrades" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Only admins can update pending_upgrades" ON "public"."pending_upgrades";
CREATE POLICY "Only admins can update pending_upgrades" ON "public"."pending_upgrades" AS PERMISSIVE FOR UPDATE TO PUBLIC USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Only admins can view pending_upgrades" ON "public"."pending_upgrades";
CREATE POLICY "Only admins can view pending_upgrades" ON "public"."pending_upgrades" AS PERMISSIVE FOR SELECT TO PUBLIC USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Profiles owner or admin can insert" ON "public"."profiles";
CREATE POLICY "Profiles owner or admin can insert" ON "public"."profiles" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role)));
DROP POLICY IF EXISTS "Profiles owner or admin can read" ON "public"."profiles";
CREATE POLICY "Profiles owner or admin can read" ON "public"."profiles" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role)));
DROP POLICY IF EXISTS "Profiles owner or admin can update" ON "public"."profiles";
CREATE POLICY "Profiles owner or admin can update" ON "public"."profiles" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role))) WITH CHECK (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role)));
DROP POLICY IF EXISTS "Anyone can view shared proposals by token" ON "public"."proposals";
CREATE POLICY "Anyone can view shared proposals by token" ON "public"."proposals" AS PERMISSIVE FOR SELECT TO "anon", "authenticated" USING ((share_token IS NOT NULL));
DROP POLICY IF EXISTS "Users can delete their own proposals" ON "public"."proposals";
CREATE POLICY "Users can delete their own proposals" ON "public"."proposals" AS PERMISSIVE FOR DELETE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can insert their own proposals" ON "public"."proposals";
CREATE POLICY "Users can insert their own proposals" ON "public"."proposals" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can update their own proposals" ON "public"."proposals";
CREATE POLICY "Users can update their own proposals" ON "public"."proposals" AS PERMISSIVE FOR UPDATE TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view their own proposals" ON "public"."proposals";
CREATE POLICY "Users can view their own proposals" ON "public"."proposals" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can insert referrals" ON "public"."referrals";
CREATE POLICY "Users can insert referrals" ON "public"."referrals" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = referrer_user_id));
DROP POLICY IF EXISTS "Users can view their own referrals" ON "public"."referrals";
CREATE POLICY "Users can view their own referrals" ON "public"."referrals" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = referrer_user_id));
DROP POLICY IF EXISTS "Admins can manage all reviews" ON "public"."reviews";
CREATE POLICY "Admins can manage all reviews" ON "public"."reviews" AS PERMISSIVE FOR ALL TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM user_roles
  WHERE ((user_roles.user_id = auth.uid()) AND (user_roles.role = 'admin'::app_role)))));
DROP POLICY IF EXISTS "Anyone can view approved reviews" ON "public"."reviews";
CREATE POLICY "Anyone can view approved reviews" ON "public"."reviews" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((is_approved = true));
DROP POLICY IF EXISTS "Authenticated users can create reviews" ON "public"."reviews";
CREATE POLICY "Authenticated users can create reviews" ON "public"."reviews" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can delete their own reviews" ON "public"."reviews";
CREATE POLICY "Users can delete their own reviews" ON "public"."reviews" AS PERMISSIVE FOR DELETE TO "authenticated" USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can update their own reviews" ON "public"."reviews";
CREATE POLICY "Users can update their own reviews" ON "public"."reviews" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view their own reviews" ON "public"."reviews";
CREATE POLICY "Users can view their own reviews" ON "public"."reviews" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users view own subscription" ON "public"."subscriptions";
CREATE POLICY "Users view own subscription" ON "public"."subscriptions" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can insert their own trial claim" ON "public"."trial_claims";
CREATE POLICY "Users can insert their own trial claim" ON "public"."trial_claims" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users can view their own trial claims" ON "public"."trial_claims";
CREATE POLICY "Users can view their own trial claims" ON "public"."trial_claims" AS PERMISSIVE FOR SELECT TO PUBLIC USING ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Only admins can delete roles" ON "public"."user_roles";
CREATE POLICY "Only admins can delete roles" ON "public"."user_roles" AS PERMISSIVE FOR DELETE TO "authenticated" USING (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Only admins can insert roles" ON "public"."user_roles";
CREATE POLICY "Only admins can insert roles" ON "public"."user_roles" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
DROP POLICY IF EXISTS "Roles owner or admin can read" ON "public"."user_roles";
CREATE POLICY "Roles owner or admin can read" ON "public"."user_roles" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((auth.uid() = user_id) OR has_role(auth.uid(), 'admin'::app_role)));
DROP POLICY IF EXISTS "Org members can delete CVs" ON "storage"."objects";
CREATE POLICY "Org members can delete CVs" ON "storage"."objects" AS PERMISSIVE FOR DELETE TO "authenticated" USING (((bucket_id = 'organization-cvs'::text) AND ((storage.foldername(name))[1] IN ( SELECT (p.org_id)::text AS org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid())))));
DROP POLICY IF EXISTS "Org members can read CVs" ON "storage"."objects";
CREATE POLICY "Org members can read CVs" ON "storage"."objects" AS PERMISSIVE FOR SELECT TO "authenticated" USING (((bucket_id = 'organization-cvs'::text) AND ((storage.foldername(name))[1] IN ( SELECT (p.org_id)::text AS org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid())))));
DROP POLICY IF EXISTS "Org members can upload CVs" ON "storage"."objects";
CREATE POLICY "Org members can upload CVs" ON "storage"."objects" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (((bucket_id = 'organization-cvs'::text) AND ((storage.foldername(name))[1] IN ( SELECT (p.org_id)::text AS org_id
   FROM profiles p
  WHERE (p.user_id = auth.uid())))));
COMMIT;
