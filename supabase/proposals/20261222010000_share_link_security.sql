-- PROPOSAL (NOT APPLIED to any database, and NOT part of the release bundle or its manifest).
-- Written by the B2B compliance remediation of 2026-12-22. Proven only on an isolated PostgreSQL 17 built from the production
-- bundle: supabase/migration-drafts/isolated-db/share-link-security-test.mjs.
-- Order if adopted: after S0-S14 and after 20261222000000_retire_legacy_candidate_decision_surface.sql (this file replaces
-- get_share_portal again and keeps that proposal's data minimisation). Deploy the frontend of this release with it.
--
-- Problems found in the share-link implementation (S11 + share_links):
--   1. share_links.passcode is stored and compared in plain text.
--   2. A wrong passcode can be retried without limit; share codes themselves can be probed without limit.
--   3. No expiry and no revocation timestamp (is_active exists, but nothing in the app uses it).
--   4. A locked link reveals its title; the portal returns share_id, batch_id, owner_user_id and candidate row ids.
--   5. Links created by the app have 48-bit codes (6 random bytes). The frontend of this release creates 128-bit codes.
--
-- What this changes:
--   * share_links gets passcode_hash, expires_at and revoked_at (additive columns).
--   * A BEFORE INSERT/UPDATE trigger hashes any passcode with bcrypt (pgcrypto crypt/gen_salt('bf', 10)), stores only the
--     hash and blanks the plain-text column. Clients cannot write passcode_hash or revoked_at directly through it.
--     To clear a passcode set passcode = '' (empty string).
--   * share_access_attempts records failed attempts keyed by SHA-256 digests of the code and of the client address (neither
--     the code nor the address is stored). RLS is on and no browser role can read or write it.
--   * share_portal_resolve becomes hash-aware (bcrypt) and still accepts a not-yet-migrated plain-text passcode, so existing
--     links keep working until the one-way backfill in section 6 is run.
--   * share_portal_check (service role only) applies expiry, revocation and throttling:
--       - 5 failed passcode attempts per code and client in 15 minutes,
--       - 20 failed attempts or unknown codes per client in 15 minutes,
--       - 50 failed attempts per code in 1 hour.
--     A throttled caller gets the same answer whether or not the passcode would have been right.
--   * get_share_portal answers: NULL for an unknown, closed, expired or revoked link; {locked:true} (no title) when a
--     passcode is required and missing or wrong; {locked:true, throttled:true} when throttled; otherwise the documents and
--     their evidence reports only (no share_id, batch_id, owner id or row ids; documents are numbered in upload order).
--
--   * share_portal_check serialises concurrent checks per code and per client with transaction advisory locks, so a parallel burst cannot\n--     exceed the limits (review R3). share_access_attempts_prune(interval) is a service-role-only retention function (review R4).\n--   * The portal payload no longer carries e-mail, photo, location, experience, education or work history: the share page renders none\n--     of them (review R5). Section 7 holds read-only post-apply checks (review R8, R1 monitoring).\n-- What this does NOT change: no row is deleted, no existing link is disabled, no table is dropped, billing is untouched.
-- Compatibility: links without a passcode keep working exactly as before. Links with a plain-text passcode keep working
-- (verified by comparison) until section 6 hashes them; after that the same passcode still opens them.
-- Owner decisions left open: a default expiry for new links (none here: NULL = does not expire) and a retention period for
-- share_access_attempts (here: rows older than 2 days are removed opportunistically).
--
-- Rollback (manual). WARNING: after the section 6 backfill a passcode exists only as a hash. Dropping passcode_hash would turn
-- every protected link into an OPEN link, so the first statement below closes those links; owners then create new ones.
-- Restore get_share_portal and share_portal_resolve from the retirement proposal / S11, then
--   UPDATE public.share_links SET is_active = false WHERE passcode_hash IS NOT NULL;
--   DROP TRIGGER IF EXISTS aa_share_links_hash_passcode ON public.share_links;
--   DROP FUNCTION IF EXISTS public.share_links_hash_passcode(), public.share_portal_check(text, text), public.share_access_attempts_prune(interval);
--   DROP TABLE IF EXISTS public.share_access_attempts;
--   ALTER TABLE public.share_links DROP COLUMN IF EXISTS passcode_hash, DROP COLUMN IF EXISTS expires_at, DROP COLUMN IF EXISTS revoked_at;
-- A passcode that was hashed cannot be turned back into plain text (that is the point): owners set a new one.

-- ── 1. Columns ────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.share_links
  ADD COLUMN IF NOT EXISTS passcode_hash text,
  ADD COLUMN IF NOT EXISTS expires_at    timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at    timestamptz;

-- ── 2. Hash passcodes on the way in ───────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.share_links_hash_passcode()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.revoked_at := NULL;
    IF NEW.passcode IS NOT NULL AND NEW.passcode <> '' THEN
      NEW.passcode_hash := extensions.crypt(NEW.passcode, extensions.gen_salt('bf', 10));
    ELSE
      NEW.passcode_hash := NULL;
    END IF;
  ELSE
    -- The hash and the revocation time are not client-writable except through the rules below.
    NEW.passcode_hash := OLD.passcode_hash;
    IF NEW.passcode IS NOT NULL AND NEW.passcode <> '' THEN
      NEW.passcode_hash := extensions.crypt(NEW.passcode, extensions.gen_salt('bf', 10));
    ELSIF NEW.passcode = '' THEN
      NEW.passcode_hash := NULL;
    END IF;
    -- Closing a link: is_active false stamps revoked_at; reopening clears it.
    IF NEW.is_active IS NOT TRUE AND OLD.is_active IS TRUE THEN
      NEW.revoked_at := now();
    ELSIF NEW.is_active IS TRUE THEN
      NEW.revoked_at := NULL;
    ELSE
      NEW.revoked_at := OLD.revoked_at;
    END IF;
  END IF;
  NEW.passcode := NULL;   -- plain text is never stored
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS aa_share_links_hash_passcode ON public.share_links;
CREATE TRIGGER aa_share_links_hash_passcode
  BEFORE INSERT OR UPDATE ON public.share_links
  FOR EACH ROW EXECUTE FUNCTION public.share_links_hash_passcode();

-- ── 3. Failed-attempt log (digests only) ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.share_access_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code_digest   text        NOT NULL,
  client_digest text        NOT NULL,
  attempted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_share_attempts_code   ON public.share_access_attempts (code_digest, attempted_at);
CREATE INDEX IF NOT EXISTS idx_share_attempts_client ON public.share_access_attempts (client_digest, attempted_at);
ALTER TABLE public.share_access_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.share_access_attempts FROM PUBLIC, anon, authenticated;

-- ── 4. Hash-aware resolve (internal) and the checked entry point (internal) ───────────────────────────────
CREATE OR REPLACE FUNCTION public.share_portal_resolve(p_code text, p_passcode text)
RETURNS TABLE (share_id uuid, batch_id uuid, title text, owner_user_id uuid, passcode_required boolean, passcode_ok boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, s.batch_id, s.title, s.user_id,
         (s.passcode_hash IS NOT NULL OR (s.passcode IS NOT NULL AND s.passcode <> '')) AS passcode_required,
         CASE
           WHEN s.passcode_hash IS NOT NULL THEN p_passcode IS NOT NULL AND extensions.crypt(p_passcode, s.passcode_hash) = s.passcode_hash
           WHEN s.passcode IS NOT NULL AND s.passcode <> '' THEN p_passcode IS NOT NULL AND s.passcode = p_passcode
           ELSE TRUE
         END AS passcode_ok
  FROM public.share_links s
  WHERE s.share_code = p_code
    AND s.is_active = TRUE
    AND s.revoked_at IS NULL
    AND (s.expires_at IS NULL OR s.expires_at > now())
    AND length(coalesce(p_code, '')) BETWEEN 6 AND 64
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.share_portal_resolve(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.share_portal_resolve(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.share_portal_check(p_code text, p_passcode text)
RETURNS TABLE (state text, share_id uuid, batch_id uuid, title text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client text;
  v_code_d text;
  v_client_d text;
  r record;
  v_pair int; v_client_n int; v_code_n int;
BEGIN
  v_client := coalesce(nullif(trim(split_part(coalesce(
                 nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ''), ',', 1)), ''), 'unknown');
  v_code_d   := encode(extensions.digest(coalesce(p_code, ''), 'sha256'), 'hex');
  v_client_d := encode(extensions.digest(v_client, 'sha256'), 'hex');

  -- Serialise concurrent checks for the same code, then for the same client (always in this order, so no deadlock). Without
  -- this, a parallel burst can all read "4 failures" and each add one, exceeding the limits by the size of the burst (review R3).
  -- The locks are transaction-scoped and released at the end of the request; the count below then sees every earlier insert.
  PERFORM pg_advisory_xact_lock(hashtextextended('share-code:' || v_code_d, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('share-client:' || v_client_d, 0));

  SELECT count(*) FILTER (WHERE code_digest = v_code_d AND client_digest = v_client_d AND attempted_at > now() - interval '15 minutes'),
         count(*) FILTER (WHERE client_digest = v_client_d AND attempted_at > now() - interval '15 minutes'),
         count(*) FILTER (WHERE code_digest = v_code_d AND attempted_at > now() - interval '1 hour')
    INTO v_pair, v_client_n, v_code_n
  FROM public.share_access_attempts
  WHERE attempted_at > now() - interval '1 hour';

  IF v_pair >= 5 OR v_client_n >= 20 OR v_code_n >= 50 THEN
    RETURN QUERY SELECT 'throttled'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO r FROM public.share_portal_resolve(p_code, p_passcode);
  IF NOT FOUND THEN
    -- Unknown, closed, revoked or expired: counts against the client so that code guessing is throttled.
    INSERT INTO public.share_access_attempts (code_digest, client_digest) VALUES (v_code_d, v_client_d);
    IF random() < 0.02 THEN
      DELETE FROM public.share_access_attempts WHERE attempted_at < now() - interval '2 days';
    END IF;
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  IF r.passcode_required AND NOT r.passcode_ok THEN
    -- Only a passcode that was actually supplied and was wrong counts; asking without one is the normal first request.
    IF p_passcode IS NOT NULL AND p_passcode <> '' THEN
      INSERT INTO public.share_access_attempts (code_digest, client_digest) VALUES (v_code_d, v_client_d);
    END IF;
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'ok'::text, r.share_id, r.batch_id, r.title;
END;
$$;
REVOKE ALL ON FUNCTION public.share_portal_check(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.share_portal_check(text, text) TO service_role;

-- ── 5. The public entry point ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_share_portal(p_code text, p_passcode text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c record;
  v_documents jsonb;
BEGIN
  SELECT * INTO c FROM public.share_portal_check(p_code, p_passcode);
  IF c.state = 'unavailable' THEN RETURN NULL; END IF;
  IF c.state = 'throttled' THEN RETURN jsonb_build_object('locked', true, 'throttled', true); END IF;
  IF c.state = 'locked' THEN RETURN jsonb_build_object('locked', true); END IF;

  -- Documents in upload order, numbered; the database ids are not sent. raw_data is reduced to the evidence report. E-mail, photo,
  -- location, experience, education and work history are NOT sent: the share page renders none of them (review R5).
  SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.n), '[]'::jsonb) INTO v_documents FROM (
    SELECT row_number() OVER (ORDER BY bc.created_at, bc.id)::text AS id, row_number() OVER (ORDER BY bc.created_at, bc.id) AS n,
           bc.full_name, bc.title, bc.summary, bc.skills,
           CASE WHEN bc.raw_data ? 'evidence_report'
                THEN jsonb_build_object('evidence_report', bc.raw_data -> 'evidence_report')
                ELSE '{}'::jsonb END AS raw_data
    FROM public.batch_candidates bc WHERE bc.batch_id = c.batch_id
  ) d;

  RETURN jsonb_build_object(
    'locked', false,
    'title', c.title,
    'candidates', v_documents,
    'evaluations', '[]'::jsonb,
    'decisions', '[]'::jsonb
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_share_portal(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_share_portal(text, text) TO anon, authenticated, service_role;

-- ── 5b. Retention of the attempt log (review R4) ──────────────────────────────────────────────────────────────
-- The throttle only needs the last hour. share_portal_check also removes rows older than 2 days opportunistically; this function
-- is for a scheduled job (pg_cron, owner decision) and returns the number of rows removed. service_role / owner only.
CREATE OR REPLACE FUNCTION public.share_access_attempts_prune(p_keep interval DEFAULT interval '2 days')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE n integer;
BEGIN
  IF p_keep IS NULL OR p_keep < interval '2 hours' THEN
    RAISE EXCEPTION 'INVALID_RETENTION' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.share_access_attempts WHERE attempted_at < now() - p_keep;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.share_access_attempts_prune(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.share_access_attempts_prune(interval) TO service_role;
-- ── 6. One-way backfill of existing plain-text passcodes (run only after the code above is live) ───────────
-- The trigger hashes the value and blanks the plain-text column. Idempotent: rows already blank are not selected.
UPDATE public.share_links SET passcode = passcode WHERE passcode IS NOT NULL AND passcode <> '';

-- ── 7. Post-apply checks (read-only; run after sections 1-6) ──────────────────────────────────────────────────
-- 7a. (review R8) get_share_portal must be the share-link version that sends no decisions or evaluations and has the throttle.
--     Expect one row: no_decisions_surface = true, throttled = true, minimised = true.
SELECT pg_get_functiondef(p.oid) LIKE '%''evaluations'', ''[]''::jsonb%' AS no_decisions_surface,
       pg_get_functiondef(p.oid) LIKE '%share_portal_check%'            AS throttled,
       pg_get_functiondef(p.oid) NOT LIKE '%bc.email%' AND pg_get_functiondef(p.oid) NOT LIKE '%photo_url%' AS minimised
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'get_share_portal';
-- 7b. (review R1) the client key comes from the first x-forwarded-for entry, which a caller can set. The per-code limit (50 failed
--     attempts per hour) holds regardless. After some real traffic, check that the client key is not collapsing (all callers sharing
--     one digest) or exploding (one digest per request): distinct client digests should be close to the number of real visitors.
SELECT count(*) AS attempts_last_day, count(DISTINCT client_digest) AS distinct_clients, count(DISTINCT code_digest) AS distinct_codes
FROM public.share_access_attempts WHERE attempted_at > now() - interval '1 day';
-- 7c. (review R4) size of the attempt log; expect it to stay small (the throttle needs only the last hour).
SELECT count(*) AS rows_total, min(attempted_at) AS oldest FROM public.share_access_attempts;
-- Optional retention job (owner decision; pg_cron must be enabled):
--   SELECT cron.schedule('share-access-attempts-prune', '17 * * * *', $$SELECT public.share_access_attempts_prune('2 days')$$);