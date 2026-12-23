-- PROPOSAL (NOT APPLIED to any database, and NOT part of the release bundle or its manifest). Finding A2.
-- Proven on a real PostgreSQL 17: supabase/migration-drafts/isolated-db/real-postgres/stale-refund-concurrency-test.mjs
-- (the test applies this file on top of the production bundle). Apply BEFORE 20261222030000_schedule_ai_action_refund_stale.sql.
--
-- What the original public.ai_action_refund_stale (20261220090000_ai_action_credit_ledger.sql) gets wrong for a scheduled job:
--   1. It returns the number of rows it ATTEMPTED, not the number it refunded (a no-op still counts).
--   2. A reservation whose profile no longer exists can never be refunded, but it is selected again on every run and uses one of
--      the 500 slots of each run, so enough orphans would starve real work.
--   3. One failing row (an exception in the settle) rolls back the whole sweep, so a single bad row blocks every other refund.
-- Change: same name, same signature, same privileges, same arguments and same 5-minute floor.
--   * returns the number of reservations actually refunded by this run;
--   * only considers reservations whose profile exists (orphans are left alone and reported by the monitoring query);
--   * each row is settled inside its own sub-transaction: a failing row is skipped with a WARNING (SQLSTATE only, no identifiers)
--     and the others are still refunded.
-- Unchanged: ai_action_settle does the refunding (profile lock first, then the ledger row, refunds only a row still `reserved`),
-- so double refunds, racing commits and lock order behave as before.
-- Rollback: re-run the definition from 20261220090000_ai_action_credit_ledger.sql (lines 271-303).

CREATE OR REPLACE FUNCTION public.ai_action_refund_stale(older_than_minutes integer DEFAULT 15)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_result jsonb;
  n integer := 0;
BEGIN
  IF older_than_minutes IS NULL OR older_than_minutes < 5 THEN
    RAISE EXCEPTION 'INVALID_AGE' USING ERRCODE = '22023';
  END IF;
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT l.user_id, l.request_id
    FROM public.ai_action_ledger l
    WHERE l.status = 'reserved'
      AND l.created_at < now() - make_interval(mins => older_than_minutes)
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = l.user_id)
    ORDER BY l.created_at
    LIMIT 500
  LOOP
    BEGIN
      v_result := public.ai_action_settle(r.user_id, r.request_id, 'refund');
      IF v_result ->> 'status' = 'refunded' AND NOT COALESCE((v_result ->> 'noop')::boolean, false) THEN
        n := n + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'ai_action_refund_stale: one reservation was skipped (SQLSTATE %)', SQLSTATE;
    END;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_action_refund_stale(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_action_refund_stale(integer) TO service_role;
