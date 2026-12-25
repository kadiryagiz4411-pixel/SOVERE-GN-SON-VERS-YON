-- PROPOSAL. NOT APPLIED to Production.
-- Apply only after the matching application release is ready, and never from an
-- agent session against project tgexkepjmxydhmahhcnd.
--
-- 1. The signed-in owner and an admin can currently SELECT every profiles column,
--    including encrypted_openai_key and custom_openai_key. has_byok_key records
--    only whether a usable key is stored. Browser roles lose SELECT on the key
--    columns. profiles_safe exposes the other columns plus has_byok_key.
-- 2. free_premium_downloads_used is the lifetime watermark-free download counter.
--    Browser roles cannot update it. consume_free_premium_download increments it
--    atomically up to 3 for the calling user.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS has_byok_key boolean NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS free_premium_downloads_used integer NOT NULL DEFAULT 0;

UPDATE public.profiles
SET has_byok_key = length(btrim(COALESCE(encrypted_openai_key, custom_openai_key, ''))) > 10
WHERE has_byok_key IS DISTINCT FROM (length(btrim(COALESCE(encrypted_openai_key, custom_openai_key, ''))) > 10);

CREATE OR REPLACE FUNCTION public.sync_profile_byok_flag()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.has_byok_key := length(btrim(COALESCE(NEW.encrypted_openai_key, NEW.custom_openai_key, ''))) > 10;
  IF TG_OP = 'UPDATE' AND NEW.free_premium_downloads_used IS DISTINCT FROM OLD.free_premium_downloads_used
     AND current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
    NEW.free_premium_downloads_used := OLD.free_premium_downloads_used;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_byok_flag ON public.profiles;
CREATE TRIGGER trg_sync_profile_byok_flag
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_profile_byok_flag();

-- Table-level SELECT covers every column, so a column REVOKE alone does not hide the key.
-- Drop table SELECT, then grant SELECT only on the non-key columns.
REVOKE SELECT ON public.profiles FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  cols text;
  col text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'profiles'
    AND column_name NOT IN ('encrypted_openai_key', 'custom_openai_key');

  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name NOT IN ('encrypted_openai_key', 'custom_openai_key')
  LOOP
    EXECUTE format('GRANT SELECT (%I) ON public.profiles TO authenticated', col);
  END LOOP;

  EXECUTE 'DROP VIEW IF EXISTS public.profiles_safe';
  EXECUTE 'CREATE VIEW public.profiles_safe WITH (security_invoker = true) AS SELECT ' || cols || ' FROM public.profiles';
END $$;

REVOKE ALL ON public.profiles_safe FROM PUBLIC, anon;
GRANT SELECT ON public.profiles_safe TO authenticated;

CREATE OR REPLACE FUNCTION public.consume_free_premium_download(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  used integer;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'auth_required';
  END IF;
  UPDATE public.profiles
     SET free_premium_downloads_used = free_premium_downloads_used + 1
   WHERE (user_id = p_user_id OR id = p_user_id)
     AND free_premium_downloads_used < 3
  RETURNING free_premium_downloads_used INTO used;
  IF used IS NULL THEN
    SELECT free_premium_downloads_used INTO used
      FROM public.profiles
     WHERE user_id = p_user_id OR id = p_user_id;
    IF used IS NULL THEN
      RAISE EXCEPTION 'profile_not_found';
    END IF;
    RETURN -1;
  END IF;
  RETURN used;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_free_premium_download(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_free_premium_download(uuid) TO service_role;
