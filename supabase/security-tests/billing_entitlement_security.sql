-- Access tests for 20261218070000_billing_entitlement_security.sql
--
-- Run only against a LOCAL database that has every migration applied, e.g.
--   supabase start
--   supabase db reset
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 \
--     -f supabase/security-tests/billing_entitlement_security.sql
--
-- Everything runs in one transaction and is rolled back. Requests are simulated
-- the way PostgREST does it: SET LOCAL ROLE + request.jwt.claims.
-- The final statement raises an exception if any check failed.

BEGIN;

CREATE SCHEMA sec_test;
CREATE TABLE sec_test.results (n serial, name text, ok boolean, detail text);
CREATE FUNCTION sec_test.check(p_name text, p_ok boolean, p_detail text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = sec_test AS $$
  INSERT INTO sec_test.results (name, ok, detail) VALUES (p_name, coalesce(p_ok, false), p_detail)
$$;
GRANT USAGE ON SCHEMA sec_test TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION sec_test.check(text, boolean, text) TO anon, authenticated, service_role;

-- ─── Fixtures (as postgres) ──────────────────────────────────────────────────
-- alice   a0..01  paying user, confirmed
-- bob     b0..02  another user, confirmed
-- admin   ad..03  admin role
-- mallory e0..04  UNCONFIRMED account registered with victim@example.test
-- carol   c0..05  auth user whose profile row is missing
-- dave    d0..06  signs up later with a pending guest pass

INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'alice@example.test',   now(), '{}', '{}'),
  ('b0000000-0000-4000-8000-000000000002', 'bob@example.test',     now(), '{}', '{}'),
  ('ad000000-0000-4000-8000-000000000003', 'admin@example.test',   now(), '{}', '{}'),
  ('e0000000-0000-4000-8000-000000000004', 'victim@example.test',  NULL,  '{}', '{}'),
  ('c0000000-0000-4000-8000-000000000005', 'carol@example.test',   now(), '{}', '{}');

DELETE FROM public.profiles WHERE user_id = 'c0000000-0000-4000-8000-000000000005';
INSERT INTO public.user_roles (user_id, role) VALUES ('ad000000-0000-4000-8000-000000000003', 'admin');

UPDATE public.profiles SET
  plan_type = 'pro', subscription_plan = 'pro', subscription_status = 'active',
  credits_balance = 100, remaining_credits = 50, credits_remaining = 50,
  single_pass_credits = 0, bonus_credits = 0, credit_reset_date = NULL,
  paddle_customer_id = 'ctm_alice', paddle_subscription_id = 'sub_alice',
  b2b_access = false, org_id = NULL, org_role = NULL, appsumo_tier = 0,
  is_trial_active = true, b2b_subscription_status = 'trialing', has_used_trial = true,
  full_name = 'Alice'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

UPDATE public.profiles SET
  plan_type = 'free', credits_balance = 40, remaining_credits = 40, credit_reset_date = NULL,
  single_pass_credits = 0, subscription_status = 'active'
WHERE user_id = 'b0000000-0000-4000-8000-000000000002';

INSERT INTO public.pending_pass_grants (email, event_id, provider) VALUES
  ('alice@example.test',  'txn_test_alice',  'paddle'),
  ('victim@example.test', 'txn_test_victim', 'paddle'),
  ('bob@example.test',    'txn_test_bob',    'paddle'),
  ('dave@example.test',   'txn_test_dave',   'paddle');

-- ─── Catalog: EXECUTE privileges ─────────────────────────────────────────────
SELECT sec_test.check('anon cannot execute grant_single_pass',
  NOT has_function_privilege('anon', 'public.grant_single_pass(uuid,text,text,text)', 'EXECUTE'));
SELECT sec_test.check('authenticated cannot execute grant_single_pass',
  NOT has_function_privilege('authenticated', 'public.grant_single_pass(uuid,text,text,text)', 'EXECUTE'));
SELECT sec_test.check('service_role can execute grant_single_pass',
  has_function_privilege('service_role', 'public.grant_single_pass(uuid,text,text,text)', 'EXECUTE'));
SELECT sec_test.check('anon cannot execute apply_credit_change',
  NOT has_function_privilege('anon', 'public.apply_credit_change(uuid,integer,text,text,text,text)', 'EXECUTE'));
SELECT sec_test.check('anon cannot execute claim_pending_pass_grants',
  NOT has_function_privilege('anon', 'public.claim_pending_pass_grants(uuid,text)', 'EXECUTE'));
SELECT sec_test.check('anon cannot execute deduct_monthly_credit',
  NOT has_function_privilege('anon', 'public.deduct_monthly_credit(uuid,integer)', 'EXECUTE'));
SELECT sec_test.check('authenticated can execute apply_credit_change / claim / deduct',
  has_function_privilege('authenticated', 'public.apply_credit_change(uuid,integer,text,text,text,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.claim_pending_pass_grants(uuid,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.deduct_monthly_credit(uuid,integer)', 'EXECUTE'));

-- ─── anon ────────────────────────────────────────────────────────────────────
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);

DO $$ BEGIN
  PERFORM public.grant_single_pass('a0000000-0000-4000-8000-000000000001', 'paddle', 'txn_anon', NULL);
  PERFORM sec_test.check('anon: grant_single_pass denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('anon: grant_single_pass denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.apply_credit_change('a0000000-0000-4000-8000-000000000001', 500, 'bonus');
  PERFORM sec_test.check('anon: apply_credit_change denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('anon: apply_credit_change denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.claim_pending_pass_grants('a0000000-0000-4000-8000-000000000001', 'victim@example.test');
  PERFORM sec_test.check('anon: claim_pending_pass_grants denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('anon: claim_pending_pass_grants denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.deduct_monthly_credit('a0000000-0000-4000-8000-000000000001', 1);
  PERFORM sec_test.check('anon: deduct_monthly_credit denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('anon: deduct_monthly_credit denied', true);
END $$;
DO $$
DECLARE n integer;
BEGIN
  UPDATE public.profiles SET plan_type = 'elite' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM sec_test.check('anon: cannot update profiles', n = 0, n || ' rows');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('anon: cannot update profiles', true);
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

-- ─── authenticated: profile writes (alice) ───────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

UPDATE public.profiles SET
  plan_type = 'elite', subscription_plan = 'elite', subscription_tier = 'elite',
  credits_balance = 999999, remaining_credits = 999999, credits_remaining = 999999,
  single_pass_credits = 50, bonus_credits = 500, monthly_credit_limit = 999999,
  paddle_customer_id = 'ctm_evil', paddle_subscription_id = 'sub_evil',
  b2b_access = true, b2b_features_enabled = true, apply_queue_access = true, byok_unlocked = true,
  org_id = 'f0000000-0000-4000-8000-0000000000aa', org_role = 'owner',
  appsumo_tier = 3, appsumo_plan = 'tier_3', is_appsumo = true,
  has_used_trial = false, trial_ends_at = now() + interval '10 years',
  subscription_expires_at = now() + interval '10 years',
  full_name = 'Alice Updated'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT sec_test.check('authenticated: protected profile fields unchanged',
  plan_type = 'pro' AND subscription_plan = 'pro' AND credits_balance = 100 AND remaining_credits = 50
  AND credits_remaining = 50 AND single_pass_credits = 0 AND bonus_credits = 0
  AND paddle_customer_id = 'ctm_alice' AND paddle_subscription_id = 'sub_alice'
  AND b2b_access = false AND coalesce(b2b_features_enabled, false) = false
  AND coalesce(apply_queue_access, false) = false AND coalesce(byok_unlocked, false) = false
  AND org_id IS NULL AND org_role IS NULL AND appsumo_tier = 0
  AND has_used_trial = true AND trial_ends_at IS NULL AND subscription_expires_at IS NULL,
  row_to_json(p)::text)
FROM public.profiles p WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
SELECT sec_test.check('authenticated: safe field in the same update is saved',
  full_name = 'Alice Updated', full_name)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

-- Self-service transitions the app performs directly.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
UPDATE public.profiles SET subscription_status = 'paused' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: can pause own account (active -> paused)', subscription_status = 'paused', subscription_status)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
UPDATE public.profiles SET subscription_status = 'active' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: can unpause own account (paused -> active)', subscription_status = 'active', subscription_status)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

UPDATE public.profiles SET subscription_status = 'canceled' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
UPDATE public.profiles SET subscription_status = 'active' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: cannot reactivate a canceled subscription', subscription_status = 'canceled', subscription_status)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET subscription_status = 'active' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
UPDATE public.profiles SET is_trial_active = false, b2b_subscription_status = 'canceled'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: can end own trial (B2B trial expiry)',
  is_trial_active = false AND b2b_subscription_status = 'canceled', b2b_subscription_status)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
UPDATE public.profiles SET is_trial_active = true, b2b_subscription_status = 'active'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: cannot restart trial or self-activate B2B',
  is_trial_active = false AND b2b_subscription_status = 'canceled', b2b_subscription_status)
FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
UPDATE public.profiles SET id = 'b0000000-0000-4000-8000-000000000002', user_id = 'b0000000-0000-4000-8000-000000000002'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT sec_test.check('authenticated: cannot change profile id / user_id',
  EXISTS (SELECT 1 FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = 'b0000000-0000-4000-8000-000000000002'));

SET LOCAL ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  UPDATE public.profiles SET full_name = 'hacked' WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM sec_test.check('authenticated: cannot update another user''s profile', n = 0, n || ' rows');
END $$;

-- Dashboard default-profile upsert hitting an existing row.
INSERT INTO public.profiles (user_id, full_name, subscription_plan, daily_proposals_used, bonus_credits, credits_balance, trial_claimed)
VALUES ('a0000000-0000-4000-8000-000000000001', 'alice', 'free', 0, 0, 0, false)
ON CONFLICT (user_id) DO UPDATE SET
  full_name = EXCLUDED.full_name, subscription_plan = EXCLUDED.subscription_plan,
  daily_proposals_used = EXCLUDED.daily_proposals_used, bonus_credits = EXCLUDED.bonus_credits,
  credits_balance = EXCLUDED.credits_balance, trial_claimed = EXCLUDED.trial_claimed;
RESET ROLE;
SELECT sec_test.check('authenticated: default-profile upsert keeps paid plan and credits',
  subscription_plan = 'pro' AND credits_balance = 100 AND full_name = 'alice', row_to_json(p)::text)
FROM public.profiles p WHERE user_id = 'a0000000-0000-4000-8000-000000000001';

-- carol has no profile row and inserts one with forged entitlements.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
INSERT INTO public.profiles (id, user_id, full_name, plan_type, credits_balance, single_pass_credits, b2b_access, org_role)
VALUES ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000005', 'Carol', 'elite', 999999, 9, true, 'owner');
RESET ROLE;
SELECT sec_test.check('authenticated: inserted profile gets default entitlements',
  full_name = 'Carol' AND id <> 'a0000000-0000-4000-8000-000000000001' AND plan_type <> 'elite'
  AND credits_balance <> 999999 AND single_pass_credits = 0 AND coalesce(b2b_access, false) = false
  AND org_role IS NULL,
  row_to_json(p)::text)
FROM public.profiles p WHERE user_id = 'c0000000-0000-4000-8000-000000000005';

-- ─── admin and service role keep full write access ───────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"ad000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
UPDATE public.profiles SET subscription_plan = 'elite' WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
RESET ROLE;
SELECT sec_test.check('admin: can change another user''s plan (Admin page)', subscription_plan = 'elite', subscription_plan)
FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
UPDATE public.profiles SET subscription_plan = 'free' WHERE user_id = 'b0000000-0000-4000-8000-000000000002';

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.profiles SET plan_type = 'elite', paddle_subscription_id = 'sub_new', subscription_status = 'canceled'
WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
RESET ROLE;
SELECT sec_test.check('service_role: webhook profile update applies',
  plan_type = 'elite' AND paddle_subscription_id = 'sub_new' AND subscription_status = 'canceled', row_to_json(p)::text)
FROM public.profiles p WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
UPDATE public.profiles SET plan_type = 'free', subscription_status = 'active', paddle_subscription_id = NULL
WHERE user_id = 'b0000000-0000-4000-8000-000000000002';

-- ─── grant_single_pass ───────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.grant_single_pass('a0000000-0000-4000-8000-000000000001', 'paddle', 'txn_self', NULL);
  PERFORM sec_test.check('authenticated: grant_single_pass denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: grant_single_pass denied', true);
END $$;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT sec_test.check('service_role: grant_single_pass grants one credit',
  public.grant_single_pass('b0000000-0000-4000-8000-000000000002', 'paddle', 'txn_service', 'bob@example.test') = 1);
RESET ROLE;
SELECT sec_test.check('service_role: grant_single_pass credit persisted', single_pass_credits = 1, single_pass_credits::text)
FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002';

-- ─── apply_credit_change ─────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT sec_test.check('authenticated: can deduct own credits',
  public.apply_credit_change('a0000000-0000-4000-8000-000000000001', -30, 'usage', 'scan_jobs') = 70);
DO $$ BEGIN
  PERFORM public.apply_credit_change('a0000000-0000-4000-8000-000000000001', 500, 'bonus');
  PERFORM sec_test.check('authenticated: cannot grant credits to self', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: cannot grant credits to self', true);
END $$;
DO $$ BEGIN
  PERFORM public.apply_credit_change('a0000000-0000-4000-8000-000000000001', 0, 'usage');
  PERFORM sec_test.check('authenticated: zero-amount change denied', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: zero-amount change denied', true);
END $$;
DO $$ BEGIN
  PERFORM public.apply_credit_change('b0000000-0000-4000-8000-000000000002', -5, 'usage');
  PERFORM sec_test.check('authenticated: cannot deduct another user''s credits', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: cannot deduct another user''s credits', true);
END $$;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT sec_test.check('service_role: can grant credits',
  public.apply_credit_change('b0000000-0000-4000-8000-000000000002', 50, 'purchase') = 90);
RESET ROLE;
SELECT sec_test.check('apply_credit_change: balances persisted',
  (SELECT credits_balance FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001') = 70
  AND (SELECT credits_balance FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002') = 90);

-- ─── claim_pending_pass_grants ───────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$ BEGIN
  PERFORM public.claim_pending_pass_grants('b0000000-0000-4000-8000-000000000002', 'bob@example.test');
  PERFORM sec_test.check('authenticated: cannot claim for another user', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: cannot claim for another user', true);
END $$;
SELECT sec_test.check('authenticated: claim ignores a foreign email argument',
  public.claim_pending_pass_grants('a0000000-0000-4000-8000-000000000001', 'victim@example.test') = 1);
RESET ROLE;
SELECT sec_test.check('claim: alice got her own pass, victim''s pass untouched',
  (SELECT single_pass_credits FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001') = 1
  AND (SELECT claimed_at FROM public.pending_pass_grants WHERE event_id = 'txn_test_alice') IS NOT NULL
  AND (SELECT claimed_at FROM public.pending_pass_grants WHERE event_id = 'txn_test_victim') IS NULL);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
SELECT sec_test.check('authenticated: unconfirmed email cannot claim',
  public.claim_pending_pass_grants('e0000000-0000-4000-8000-000000000004', 'victim@example.test') = 0);
RESET ROLE;
SELECT sec_test.check('claim: victim''s pass still unclaimed',
  (SELECT claimed_at FROM public.pending_pass_grants WHERE event_id = 'txn_test_victim') IS NULL
  AND (SELECT single_pass_credits FROM public.profiles WHERE user_id = 'e0000000-0000-4000-8000-000000000004') = 0);

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT sec_test.check('service_role: claim for a user uses that user''s email',
  public.claim_pending_pass_grants('b0000000-0000-4000-8000-000000000002', 'victim@example.test') = 1);
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT sec_test.check('claim: bob got his pass only',
  (SELECT claimed_by FROM public.pending_pass_grants WHERE event_id = 'txn_test_bob') = 'b0000000-0000-4000-8000-000000000002'
  AND (SELECT claimed_at FROM public.pending_pass_grants WHERE event_id = 'txn_test_victim') IS NULL);

-- Signup with a confirmed email still claims a guest pass automatically.
INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data)
VALUES ('d0000000-0000-4000-8000-000000000006', 'dave@example.test', now(), '{}', '{}');
SELECT sec_test.check('signup: confirmed new user receives pending guest pass',
  (SELECT single_pass_credits FROM public.profiles WHERE user_id = 'd0000000-0000-4000-8000-000000000006') = 1
  AND (SELECT claimed_by FROM public.pending_pass_grants WHERE event_id = 'txn_test_dave') = 'd0000000-0000-4000-8000-000000000006');

-- ─── deduct_monthly_credit ───────────────────────────────────────────────────
UPDATE public.profiles SET remaining_credits = 10, single_pass_credits = 0
WHERE user_id IN ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT sec_test.check('authenticated: can deduct own monthly credit',
  public.deduct_monthly_credit('a0000000-0000-4000-8000-000000000001', 2) = true);
DO $$ BEGIN
  PERFORM public.deduct_monthly_credit('b0000000-0000-4000-8000-000000000002', 5);
  PERFORM sec_test.check('authenticated: cannot deduct another user''s monthly credits', false, 'call succeeded');
EXCEPTION WHEN insufficient_privilege THEN PERFORM sec_test.check('authenticated: cannot deduct another user''s monthly credits', true);
END $$;
DO $$ BEGIN
  PERFORM public.deduct_monthly_credit('a0000000-0000-4000-8000-000000000001', -100);
  PERFORM sec_test.check('authenticated: negative deduction rejected', false, 'call succeeded');
EXCEPTION WHEN invalid_parameter_value THEN PERFORM sec_test.check('authenticated: negative deduction rejected', true);
END $$;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT sec_test.check('service_role: can deduct for any user',
  public.deduct_monthly_credit('b0000000-0000-4000-8000-000000000002', 3) = true);
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT sec_test.check('deduct_monthly_credit: balances persisted',
  (SELECT remaining_credits FROM public.profiles WHERE user_id = 'a0000000-0000-4000-8000-000000000001') = 8
  AND (SELECT remaining_credits FROM public.profiles WHERE user_id = 'b0000000-0000-4000-8000-000000000002') = 7);

-- ─── Summary ─────────────────────────────────────────────────────────────────
SELECT n, CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS result, name, detail
FROM sec_test.results ORDER BY n;

DO $$
DECLARE v_failed integer; v_total integer;
BEGIN
  SELECT count(*) FILTER (WHERE NOT ok), count(*) INTO v_failed, v_total FROM sec_test.results;
  IF v_failed > 0 THEN
    RAISE EXCEPTION '% of % billing security checks failed', v_failed, v_total;
  END IF;
  RAISE NOTICE 'All % billing security checks passed', v_total;
END $$;

ROLLBACK;
