-- PROPOSAL (NOT APPLIED to any database, and NOT part of the release bundle or its manifest).
-- Written by the Paddle compliance audit of 2026-12-22. It is kept outside supabase/migration-drafts on purpose: adding it to
-- the release means an owner decision, a Production-clone rehearsal (supabase/production-release/README.md) and a manifest entry.
-- Proven so far only on an isolated PostgreSQL 17 built from the production bundle:
--   supabase/migration-drafts/isolated-db/legacy-surface-retirement-test.mjs (30 checks).
-- Order if adopted: after the whole S0-S14 bundle (it replaces get_share_portal from S11 and revokes S9 grants).
--
-- Retire the database-side surface of the earlier candidate-ranking product.
--
-- Why this exists. The application no longer ranks, scores, shortlists or approves / rejects people (Agency produces
-- document evidence reports only), and nothing in the app calls the functions below. They are still defined in the
-- database and still callable through the Supabase REST API by whoever holds the right session, which means the old
-- behavior is reachable even though no screen offers it:
--
--   get_candidates_ranked(job, caller)   returns stored match scores, a percentile and "ORDER BY score DESC" per job
--   search_talent_pool(org, vector, ...)  similarity search over stored candidate vectors, filter by stored hiring_verdict
--   submit_client_decision(code, ...)     lets ANYONE holding a share link record APPROVED / REJECTED for a candidate (anon)
--   get_share_portal(code, passcode)      returns, next to the documents, stored overall_score / rank_position /
--                                         recommendation ('Top Pick' ... 'Not Recommended') and recorded decisions, and
--                                         the whole raw_data of each candidate row (including stored source text)
--   get_share_decisions(code, passcode)   returns recorded approve / reject decisions
--
-- What this changes (functions only):
--   * get_candidates_ranked and search_talent_pool: EXECUTE is revoked from `authenticated` (service_role keeps it, so a
--     maintenance session can still read old rows). No browser session can call them any more.
--   * submit_client_decision: now refuses every call (SQLSTATE 0A000) and is revoked from anon / authenticated.
--   * get_share_portal: same signature and same candidate list, but `evaluations` and `decisions` are always empty
--     arrays, and each candidate's raw_data is reduced to its `evidence_report` (the only key the app reads). Stored
--     source text and stored legacy fields are no longer sent to share-link visitors.
--   * get_share_decisions: always returns an empty array.
--
-- What this does NOT change: no table, column, row, policy, index, grant on any table, billing object or credit. Rows in
-- candidate_evaluations, batch_evaluations and client_decisions stay exactly as they are (kept as historical records;
-- the app does not read them as findings). Deleting or anonymizing those rows is a separate owner / legal decision.
--
-- Rollback (manual): re-run the definitions of these functions from supabase/production-release/production-bundle.sql
-- (S9 for get_candidates_ranked / search_talent_pool, S11 for the share functions) and re-grant EXECUTE as listed there.

-- ── 0. Order guard (security review R8) ─────────────────────────────────────────────────────────────────────────
-- This file redefines get_share_portal to the version WITHOUT the share-link throttle, passcode hashing and field minimisation. Run
-- after the share-link security proposal it would silently undo them, so it refuses to run once that proposal is in place.
DO $$
BEGIN
  IF to_regclass('public.share_access_attempts') IS NOT NULL THEN
    RAISE EXCEPTION 'ORDER: 20261222010000_share_link_security.sql is already applied; run this retirement proposal BEFORE it (see its header), or roll the share-link proposal back first.'
      USING ERRCODE = 'P0001';
  END IF;
END
$$;
-- ── 1. Ranked leaderboard and similarity search: no browser role ─────────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.get_candidates_ranked(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.get_candidates_ranked(uuid, uuid) TO service_role;

DO $$
DECLARE
  f record;
BEGIN
  -- search_talent_pool takes a vector argument; resolve it by name so this works whether or not pgvector is installed.
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'search_talent_pool'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;

-- ── 2. Share link: documents and their evidence reports only ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_share_portal(p_code text, p_passcode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_candidates jsonb;
BEGIN
  SELECT * INTO r FROM public.share_portal_resolve(p_code, p_passcode);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF r.passcode_required AND NOT r.passcode_ok THEN
    RETURN jsonb_build_object('locked', true, 'title', r.title);
  END IF;

  -- Documents in upload order. raw_data is reduced to the evidence report: stored source text and fields written by
  -- earlier versions of the product are not sent to the visitor.
  SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.created_at, c.id), '[]'::jsonb) INTO v_candidates FROM (
    SELECT id, full_name, title, email, location, experience_years, photo_url, summary, skills, education,
           work_history,
           CASE WHEN raw_data ? 'evidence_report'
                THEN jsonb_build_object('evidence_report', raw_data -> 'evidence_report')
                ELSE '{}'::jsonb END AS raw_data,
           created_at
    FROM public.batch_candidates WHERE batch_id = r.batch_id
  ) c;

  RETURN jsonb_build_object(
    'locked', false,
    'share_id', r.share_id,
    'batch_id', r.batch_id,
    'title', r.title,
    'owner_user_id', r.owner_user_id,
    'candidates', v_candidates,
    'evaluations', '[]'::jsonb,
    'decisions', '[]'::jsonb
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_share_decisions(p_code text, p_passcode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT '[]'::jsonb
$$;

CREATE OR REPLACE FUNCTION public.submit_client_decision(
  p_code text, p_passcode text, p_candidate_id uuid, p_status text, p_feedback text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'DECISIONS_RETIRED: Sovereign does not record approve / reject decisions about people.'
    USING ERRCODE = '0A000';
END;
$$;

-- The portal is still public (share link + optional passcode); the decision functions are no longer callable by browsers.
REVOKE ALL ON FUNCTION public.get_share_portal(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_share_portal(text, text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_share_decisions(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_share_decisions(text, text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_client_decision(text, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_client_decision(text, text, uuid, text, text) TO service_role;
