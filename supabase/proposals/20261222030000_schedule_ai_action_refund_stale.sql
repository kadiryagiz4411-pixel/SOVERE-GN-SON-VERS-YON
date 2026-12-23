-- ============================================================================
-- PROPOSAL ONLY (finding A2). NOT a migration. Do NOT run on Production or Sandbox without the owner's written approval.
-- ============================================================================
-- Purpose
--   Schedule public.ai_action_refund_stale(30) every 10 minutes so a credit reservation whose request died (function
--   timeout, crash, lost response) is refunded automatically instead of staying `reserved` forever.
--   Today the function exists (20261220090000_ai_action_credit_ledger.sql) but nothing calls it.
--
-- Evidence (local PostgreSQL 17, synthetic users only; supabase/migration-drafts/isolated-db/real-postgres/
--   stale-refund-concurrency-test.mjs, 69 checks incl. a before/after comparison of the original and the hardened function, all passed on 2026-12-23):
--   * a stale monthly / free / Single Pass reservation is refunded once, to the right counter, with one refund row;
--   * a fresh reservation (younger than the threshold) is never touched;
--   * 12 parallel sweeps refund each reservation exactly once (no double refund);
--   * a sweep racing a late genuine commit or refund of the same reservation ends in exactly one final state and a balance
--     that matches the history; a sweep racing new spends on the same account loses nothing;
--   * committed and refunded rows are never touched; a second sweep changes nothing;
--   * threshold < 5 minutes or NULL is rejected; anon / authenticated cannot execute; an end-user JWT is refused;
--     a superuser without request claims (how pg_cron runs a job) can execute it;
--   * the batch limit (500 per run) holds and repeated runs finish the work; an orphan row (profile gone) does not break the sweep;
--   * a sweep waits for a profile lock held by an in-flight request and does not deadlock.
--   NOT verified: pg_cron itself (the extension is not available in the local engine), anything on Production or Sandbox.
--
-- Idempotency
--   * cron.schedule(job_name, ...) with an existing job_name replaces that job (pg_cron >= 1.3), so running this twice leaves
--     one job. The function itself is idempotent: ai_action_settle refunds only a row still in `reserved`.
--
-- Locking
--   * Per reservation, ai_action_settle locks the profile row first (billing_lock_profile) and then the ledger row, the same
--     order as ai_action_reserve, so a sweep cannot deadlock with live traffic; it waits for an in-flight request's lock.
--   * The sweep reads candidates without a lock and processes at most 500 rows (oldest first) per run.
--
-- Privileges
--   * The job runs as the role that schedules it (postgres) with no request.jwt.claims, so billing_request_is_end_user() is false.
--   * EXECUTE on the function stays limited to service_role (and the owner / superuser). Nothing here grants anything.
--
-- Why 30 minutes
--   * Every AI route has a 60 s function limit and a 52 s handler deadline that refunds by itself (aiGate.ts). A reservation
--     older than 30 minutes cannot belong to a live request. If a response were somehow delivered after 30 minutes and tried to
--     commit, it would find the row already refunded (no-op); the customer would then have received one generation without a charge.
--
-- Prerequisite
--   * Apply 20261222025000_harden_ai_action_refund_stale.sql FIRST. The original function returns the number of rows it attempted, lets
--     orphan reservations (profile gone) use up the 500-row batch, and aborts the whole sweep when one row fails; the hardened function
--     returns the number refunded, ignores orphans and isolates a failing row. Step 0d below checks that it is in place.
-- Known limitations to accept before applying
--   * The sweep is global; it is not limited to one account.
--   * An orphan reservation (profile gone) is left alone by design; the monitoring query 2b reports it as stuck so the owner can decide.
-- ============================================================================

-- ── 0. Preflight (read-only) ────────────────────────────────────────────────
-- 0a. pg_cron must be enabled (Supabase: Database -> Extensions -> pg_cron). This proposal does not enable it.
SELECT extname, extversion FROM pg_extension WHERE extname = 'pg_cron';
-- 0b. The function must exist and be restricted.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'ai_action_refund_stale';
-- 0d. The hardened function must be in place (expect hardened = true).
SELECT pg_get_functiondef(p.oid) LIKE '%one reservation was skipped%' AS hardened
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'ai_action_refund_stale';
-- 0c. How many reservations are stuck right now (read-only; counts only).
SELECT count(*) AS stale_reserved, min(created_at) AS oldest
FROM public.ai_action_ledger
WHERE status = 'reserved' AND created_at < now() - interval '30 minutes';

-- ── 1. Schedule (the only write; owner approval required) ───────────────────
SELECT cron.schedule(
  'ai-action-refund-stale',
  '*/10 * * * *',
  $$SELECT public.ai_action_refund_stale(30)$$
);

-- ── 2. Monitoring (read-only) ───────────────────────────────────────────────
-- 2a. The job and its recent runs.
SELECT jobid, jobname, schedule, command, active FROM cron.job WHERE jobname = 'ai-action-refund-stale';
SELECT status, return_message, start_time, end_time
FROM cron.job_run_details
WHERE jobid = (SELECT jobid FROM cron.job WHERE jobname = 'ai-action-refund-stale')
ORDER BY start_time DESC LIMIT 20;
-- 2b. Reservations that stay stuck after the sweep (should be 0; > 0 for hours means an orphan or a failing job).
SELECT count(*) AS stuck, min(created_at) AS oldest
FROM public.ai_action_ledger
WHERE status = 'reserved' AND created_at < now() - interval '60 minutes';
-- 2c. Refunds the sweep made in the last day (settled long after creation), counts only.
SELECT count(*) AS swept_last_day
FROM public.ai_action_ledger
WHERE status = 'refunded' AND settled_at > now() - interval '1 day' AND settled_at - created_at > interval '30 minutes';
-- 2d. Ledger versus balances (existing function; counts only, no personal data selected).
SELECT count(*) AS inconsistent_accounts FROM public.credit_ledger_reconciliation(1000);

-- ── 3. Rollback ─────────────────────────────────────────────────────────────
-- SELECT cron.unschedule('ai-action-refund-stale');
-- Credits already refunded by the sweep stay refunded; unscheduling only stops future runs.
