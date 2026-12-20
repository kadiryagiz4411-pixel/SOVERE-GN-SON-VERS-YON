-- ============================================================================
-- RELEASE MIGRATION (security hardening). Apply AFTER 20261220120000, to Sandbox first, then Production,
-- following supabase/production-release/README.md. Idempotent and additive: it drops no table, column or row.
--
-- Closes (see the Production readiness audit):
--   C2  Candidate PII, share passcodes and client decisions were readable / writable by anyone (anon) for every
--       active share link (20261010_sovereign_core.sql). The shared portal now goes through SECURITY DEFINER
--       RPCs that check the share code and the passcode on the server and return only that share's data.
--   H2  Every shared proposal was listable by anon ("USING (share_token IS NOT NULL)"). A shared proposal is now
--       fetched by its token through get_shared_proposal(token).
--   H5  profiles.role / profiles.is_admin are trusted by server code (server/_lib/ownerIdentity.ts) but no migration
--       creates or protects them. A guard rejects writes to them by end users when the columns exist.
--   M7  The avatars bucket and its policies were never in a migration. Created here (SVG excluded, 2 MB cap,
--       users can only write inside their own folder).
--   M   appsumo_stacking_summary view ran with its owner's rights.
--
-- Client changes that go with this file: src/lib/sharing/shareLinks.ts, src/pages/SharePortal.tsx,
-- src/pages/ProposalView.tsx (they call the RPCs below). Deploy the application BEFORE or together with this
-- migration; the old client reads that this migration removes will otherwise show "unavailable" for shared links.
-- ============================================================================

-- ── 1. Shared candidate portal: remove the anonymous reads and writes ───────────────────────────────────────
DROP POLICY IF EXISTS "Public read active share links"        ON public.share_links;
DROP POLICY IF EXISTS "Public write client decisions"         ON public.client_decisions;
DROP POLICY IF EXISTS "Public update client decisions"        ON public.client_decisions;
DROP POLICY IF EXISTS "Public read shared batch candidates"   ON public.batch_candidates;
DROP POLICY IF EXISTS "Public read shared batch evaluations"  ON public.batch_evaluations;

-- Owners keep reading decisions on their own links. The old policy also allowed anyone to read decisions of any
-- active link; it is replaced by an owners-only one.
DROP POLICY IF EXISTS "Owners read client decisions" ON public.client_decisions;
CREATE POLICY "Owners read client decisions"
    ON public.client_decisions FOR SELECT
    USING (share_id IN (SELECT id FROM public.share_links WHERE user_id = auth.uid()));

-- Internal: resolves an active share and checks its passcode. Never exposed to clients.
CREATE OR REPLACE FUNCTION public.share_portal_resolve(p_code text, p_passcode text)
RETURNS TABLE (share_id uuid, batch_id uuid, title text, owner_user_id uuid, passcode_required boolean, passcode_ok boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, s.batch_id, s.title, s.user_id,
         (s.passcode IS NOT NULL AND s.passcode <> '') AS passcode_required,
         (s.passcode IS NULL OR s.passcode = '' OR s.passcode IS NOT DISTINCT FROM p_passcode) AS passcode_ok
  FROM public.share_links s
  WHERE s.share_code = p_code
    AND s.is_active = TRUE
    AND length(coalesce(p_code, '')) BETWEEN 6 AND 64
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.share_portal_resolve(text, text) FROM PUBLIC, anon, authenticated;

-- The shortlist a client sees. Without the right passcode only the title and "passcode required" come back.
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
  v_evaluations jsonb;
  v_decisions jsonb;
BEGIN
  SELECT * INTO r FROM public.share_portal_resolve(p_code, p_passcode);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF r.passcode_required AND NOT r.passcode_ok THEN
    RETURN jsonb_build_object('locked', true, 'title', r.title);
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_candidates FROM (
    SELECT id, full_name, title, email, location, experience_years, photo_url, summary, skills, education,
           work_history, raw_data
    FROM public.batch_candidates WHERE batch_id = r.batch_id
  ) c;

  SELECT COALESCE(jsonb_agg(to_jsonb(e)), '[]'::jsonb) INTO v_evaluations FROM (
    SELECT candidate_id, overall_score, rank_position, why_this_candidate, key_strengths, missing_skills, recommendation
    FROM public.batch_evaluations WHERE batch_id = r.batch_id
  ) e;

  SELECT COALESCE(jsonb_agg(to_jsonb(d)), '[]'::jsonb) INTO v_decisions FROM (
    SELECT candidate_id, status FROM public.client_decisions WHERE share_id = r.share_id
  ) d;

  RETURN jsonb_build_object(
    'locked', false,
    'share_id', r.share_id,
    'batch_id', r.batch_id,
    'title', r.title,
    'owner_user_id', r.owner_user_id,
    'candidates', v_candidates,
    'evaluations', v_evaluations,
    'decisions', v_decisions
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_share_decisions(p_code text, p_passcode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
BEGIN
  SELECT * INTO r FROM public.share_portal_resolve(p_code, p_passcode);
  IF NOT FOUND OR (r.passcode_required AND NOT r.passcode_ok) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('candidate_id', d.candidate_id, 'status', d.status))
                   FROM public.client_decisions d WHERE d.share_id = r.share_id), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_client_decision(
  p_code text, p_passcode text, p_candidate_id uuid, p_status text, p_feedback text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('APPROVED', 'REJECTED', 'PENDING') THEN
    RAISE EXCEPTION 'INVALID_STATUS' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.share_portal_resolve(p_code, p_passcode);
  IF NOT FOUND OR (r.passcode_required AND NOT r.passcode_ok) THEN
    RAISE EXCEPTION 'SHARE_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;
  -- The candidate must belong to the batch behind THIS share.
  IF NOT EXISTS (SELECT 1 FROM public.batch_candidates WHERE id = p_candidate_id AND batch_id = r.batch_id) THEN
    RAISE EXCEPTION 'CANDIDATE_NOT_IN_SHARE' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.client_decisions (share_id, candidate_id, status, feedback)
  VALUES (r.share_id, p_candidate_id, p_status, left(p_feedback, 2000))
  ON CONFLICT (share_id, candidate_id)
  DO UPDATE SET status = EXCLUDED.status, feedback = EXCLUDED.feedback, updated_at = NOW();
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.get_share_portal(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_share_decisions(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_client_decision(text, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_share_portal(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_share_decisions(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_client_decision(text, text, uuid, text, text) TO anon, authenticated, service_role;

-- ── 2. Shared proposals: fetch by token only ────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Anyone can view shared proposals"          ON public.proposals;
DROP POLICY IF EXISTS "Anyone can view shared proposals by token" ON public.proposals;
DROP POLICY IF EXISTS "Anyone can view proposals by share_token"  ON public.proposals;

CREATE OR REPLACE FUNCTION public.get_shared_proposal(p_token text)
RETURNS TABLE (generated_proposal text, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.generated_proposal, p.created_at
  FROM public.proposals p
  WHERE p.share_token = p_token
    AND p_token IS NOT NULL
    AND length(p_token) >= 12
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.get_shared_proposal(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_proposal(text) TO anon, authenticated, service_role;

-- ── 3. Admin columns: end users may never write profiles.role / profiles.is_admin ───────────────────────────
-- Works whether or not the columns exist (to_jsonb(NEW) only contains real columns), so it stays correct if a
-- later migration adds them. service_role and database admins are not restricted.
CREATE OR REPLACE FUNCTION public.guard_profile_admin_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb;
  v_claim_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );
BEGIN
  -- Only requests made as an end user (anon / authenticated) are restricted. service_role, migrations and the
  -- SQL editor carry no end-user role claim.
  IF v_claim_role NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF coalesce(v_new ->> 'role', '') NOT IN ('', 'user', 'free') OR coalesce(v_new ->> 'is_admin', 'false') NOT IN ('false', 'f', '') THEN
      RAISE EXCEPTION 'PROFILE_ADMIN_COLUMNS_PROTECTED' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  v_old := to_jsonb(OLD);
  IF (v_new -> 'role') IS DISTINCT FROM (v_old -> 'role') OR (v_new -> 'is_admin') IS DISTINCT FROM (v_old -> 'is_admin') THEN
    RAISE EXCEPTION 'PROFILE_ADMIN_COLUMNS_PROTECTED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_profile_admin_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_guard_profile_admin_columns ON public.profiles;
CREATE TRIGGER zz_guard_profile_admin_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_admin_columns();

-- ── 4. Avatars bucket (profile photos) ──────────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE
  SET file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "sovereign_avatars_insert_own" ON storage.objects;
CREATE POLICY "sovereign_avatars_insert_own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "sovereign_avatars_update_own" ON storage.objects;
CREATE POLICY "sovereign_avatars_update_own" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "sovereign_avatars_delete_own" ON storage.objects;
CREATE POLICY "sovereign_avatars_delete_own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

-- ── 5. View that ran with its owner's rights ────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.appsumo_stacking_summary') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.appsumo_stacking_summary SET (security_invoker = true)';
  END IF;
END;
$$;
