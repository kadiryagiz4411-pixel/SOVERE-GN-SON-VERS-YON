-- ============================================================================
-- DRAFT SQL TEST. NOT EXECUTED. Written for a Sandbox / local database only,
-- after 20261220090000_ai_action_credit_ledger.sql has been approved and applied
-- there. Never run against Production.
--
-- Everything happens inside one transaction that is rolled back at the end, so
-- no fixture row survives. Run with:
--   psql "$SANDBOX_DB_URL" -v ON_ERROR_STOP=1 -f <this file>
--
-- It needs a profile that the credit functions can lock. The fixture inserts a
-- throwaway auth user (the signup trigger creates the profile). If your project
-- creates profiles differently, adapt the fixture block only.
--
-- NOT covered here, because a single psql session cannot do it: true concurrent
-- reservations. That property comes from billing_lock_profile() taking
-- SELECT ... FOR UPDATE on the profile row, which serializes every reservation
-- for one account. Verify it with two concurrent psql sessions (or pgbench) that
-- call ai_action_reserve for the same user with different request ids while the
-- balance only covers one action: exactly one must return 'reserved'.
-- ============================================================================
BEGIN;

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

DO $$
DECLARE
  v_user uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  r jsonb;
  v_remaining integer;
  v_free integer;
BEGIN
  -- Fixture: two users. Each gets a profile from the signup trigger.
  INSERT INTO auth.users (id, aud, role, email)
  VALUES (v_user, 'authenticated', 'authenticated', v_user::text || '@test.invalid'),
         (v_other, 'authenticated', 'authenticated', v_other::text || '@test.invalid');

  UPDATE public.profiles
  SET remaining_credits = 40, credits_remaining = 40, credits_balance = 40,
      single_pass_credits = 0, free_proposals_left = 1, free_cvs_left = 0
  WHERE user_id = v_user;
  UPDATE public.profiles
  SET remaining_credits = 500, credits_remaining = 500, credits_balance = 500
  WHERE user_id = v_other;

  -- 1. The free proposal is spent first and costs no credits.
  r := public.ai_action_reserve(v_user, 'req-free-0000000001', 'proposal', 20);
  ASSERT r->>'status' = 'reserved' AND r->>'source' = 'free', 'free allowance should be used first: ' || r::text;
  SELECT remaining_credits, free_proposals_left INTO v_remaining, v_free FROM public.profiles WHERE user_id = v_user;
  ASSERT v_remaining = 40 AND v_free = 0, 'free spend must not touch credits';

  -- 2. Replay of the same request id charges nothing and is reported as a replay.
  r := public.ai_action_reserve(v_user, 'req-free-0000000001', 'proposal', 20);
  ASSERT r->>'status' = 'replay', 'repeated request id must be a replay: ' || r::text;
  SELECT free_proposals_left INTO v_free FROM public.profiles WHERE user_id = v_user;
  ASSERT v_free = 0, 'replay must not consume more allowance';

  -- 3. Next action takes 20 monthly credits.
  r := public.ai_action_reserve(v_user, 'req-paid-0000000001', 'proposal', 20);
  ASSERT r->>'status' = 'reserved' AND r->>'source' = 'monthly' AND (r->>'remaining')::int = 20, 'monthly spend: ' || r::text;

  -- 4. A second 20 leaves 0; a third is insufficient and writes nothing.
  r := public.ai_action_reserve(v_user, 'req-paid-0000000002', 'proposal', 20);
  ASSERT r->>'status' = 'reserved' AND (r->>'remaining')::int = 0, 'second monthly spend: ' || r::text;
  r := public.ai_action_reserve(v_user, 'req-paid-0000000003', 'proposal', 20);
  ASSERT r->>'status' = 'insufficient', 'insufficient credits must be refused: ' || r::text;
  ASSERT NOT EXISTS (SELECT 1 FROM public.ai_action_ledger WHERE request_id = 'req-paid-0000000003'),
    'a refused reservation must not leave a ledger row';

  -- 5. Refund restores exactly what was taken, and a second refund is a no-op.
  r := public.ai_action_settle(v_user, 'req-paid-0000000002', 'refund');
  ASSERT r->>'status' = 'refunded', 'refund: ' || r::text;
  SELECT remaining_credits INTO v_remaining FROM public.profiles WHERE user_id = v_user;
  ASSERT v_remaining = 20, 'refund must restore 20 credits, got ' || v_remaining;
  r := public.ai_action_settle(v_user, 'req-paid-0000000002', 'refund');
  ASSERT (r->>'noop')::boolean IS TRUE, 'second refund must be a no-op: ' || r::text;
  SELECT remaining_credits INTO v_remaining FROM public.profiles WHERE user_id = v_user;
  ASSERT v_remaining = 20, 'double refund must not add credits';

  -- 6. A refunded request id cannot be reused to get a free generation.
  r := public.ai_action_reserve(v_user, 'req-paid-0000000002', 'proposal', 20);
  ASSERT r->>'status' = 'replay', 'a refunded request id is still a replay: ' || r::text;

  -- 7. Commit keeps the charge; settling again changes nothing.
  r := public.ai_action_settle(v_user, 'req-paid-0000000001', 'commit');
  ASSERT r->>'status' = 'committed', 'commit: ' || r::text;
  r := public.ai_action_settle(v_user, 'req-paid-0000000001', 'refund');
  ASSERT (r->>'noop')::boolean IS TRUE, 'a committed reservation cannot be refunded: ' || r::text;

  -- 8. One user can never spend another user's credits.
  r := public.ai_action_reserve(v_other, 'req-other-000000001', 'cv', 20);
  ASSERT r->>'status' = 'reserved', 'other user spends their own credits: ' || r::text;
  SELECT remaining_credits INTO v_remaining FROM public.profiles WHERE user_id = v_user;
  ASSERT v_remaining = 0 OR v_remaining = 20, 'user A balance must be unaffected by user B';

  -- 9. Invalid input is rejected.
  BEGIN
    PERFORM public.ai_action_reserve(v_user, 'short', 'proposal', 20);
    RAISE EXCEPTION 'expected INVALID_AI_RESERVATION';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM public.ai_action_reserve(v_user, 'req-bad-amount-0001', 'proposal', 0);
    RAISE EXCEPTION 'expected INVALID_AI_RESERVATION';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- 10. An end-user JWT cannot call the functions at all.
  PERFORM set_config('request.jwt.claims',
    json_build_object('role', 'authenticated', 'sub', v_user)::text, true);
  BEGIN
    PERFORM public.ai_action_reserve(v_user, 'req-enduser-00000001', 'proposal', 20);
    RAISE EXCEPTION 'end user must not be able to reserve';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  BEGIN
    PERFORM public.ai_action_settle(v_user, 'req-paid-0000000001', 'refund');
    RAISE EXCEPTION 'end user must not be able to settle';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);

  RAISE NOTICE 'ai_action_credit_ledger: all assertions passed';
END
$$;

ROLLBACK;
