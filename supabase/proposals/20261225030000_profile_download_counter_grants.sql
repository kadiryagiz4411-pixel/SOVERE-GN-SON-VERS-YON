-- Close browser UPDATE on the download counter and the derived BYOK flag.
-- Apply after 20261225010000_byok_and_download_limits.sql.
--
-- Table-level UPDATE still covers every profiles column, including
-- free_premium_downloads_used. The existing trigger reverts a browser write,
-- but the privilege itself remains. This change revokes table UPDATE from
-- browser roles and grants UPDATE only on the other columns, so a direct
-- counter write is denied. Legitimate profile edits and BYOK key saves stay
-- granted. Credit balances, ledger rows, subscriptions, and payment records
-- are not read or written.

REVOKE UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  col text;
BEGIN
  FOR col IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name NOT IN ('free_premium_downloads_used', 'has_byok_key')
  LOOP
    EXECUTE format('GRANT UPDATE (%I) ON public.profiles TO authenticated', col);
  END LOOP;
END $$;
