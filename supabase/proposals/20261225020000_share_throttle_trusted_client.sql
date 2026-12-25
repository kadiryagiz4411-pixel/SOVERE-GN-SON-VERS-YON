-- Share-link throttle identity.
-- Applied after 20261222010000_share_link_security.sql.
--
-- Production request headers observed on 2026-12-25:
--   * a caller can set the first x-forwarded-for hop, and the share throttle previously keyed on that hop;
--   * cf-connecting-ip and sb-forwarded-for are present, match each other, and are not replaced by a caller-supplied
--     x-forwarded-for or sb-forwarded-for;
--   * a caller-supplied cf-connecting-ip is rejected before the request reaches Postgres.
--
-- This replacement keys the client digest on cf-connecting-ip, then sb-forwarded-for. It does not read x-forwarded-for.
-- If neither trusted header is present, the client key is the constant 'unknown', so rotating a forwarded header cannot
-- create a fresh client identity. Per-code limits are unchanged. No table, credit, subscription or payment row is written.

CREATE OR REPLACE FUNCTION public.share_portal_check(p_code text, p_passcode text)
RETURNS TABLE (state text, share_id uuid, batch_id uuid, title text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers jsonb;
  v_client text;
  v_code_d text;
  v_client_d text;
  r record;
  v_pair int; v_client_n int; v_code_n int;
BEGIN
  v_headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_client := coalesce(
    nullif(trim(v_headers ->> 'cf-connecting-ip'), ''),
    nullif(trim(split_part(coalesce(v_headers ->> 'sb-forwarded-for', ''), ',', 1)), ''),
    'unknown'
  );
  v_code_d   := encode(extensions.digest(coalesce(p_code, ''), 'sha256'), 'hex');
  v_client_d := encode(extensions.digest(v_client, 'sha256'), 'hex');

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
    INSERT INTO public.share_access_attempts (code_digest, client_digest) VALUES (v_code_d, v_client_d);
    IF random() < 0.02 THEN
      DELETE FROM public.share_access_attempts WHERE attempted_at < now() - interval '2 days';
    END IF;
    RETURN QUERY SELECT 'unavailable'::text, NULL::uuid, NULL::uuid, NULL::text;
    RETURN;
  END IF;

  IF r.passcode_required AND NOT r.passcode_ok THEN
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
