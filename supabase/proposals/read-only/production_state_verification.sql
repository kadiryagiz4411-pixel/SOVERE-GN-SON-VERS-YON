-- READ-ONLY PRODUCTION STATE VERIFICATION (single SELECT; no writes; no function or table created).
-- Prepared 2026-12-22. NOT executed against Production by the agent that wrote it: every statement about Production in the
-- remediation report is "unverified" until the owner runs this in the Supabase SQL editor and reads the result.
-- Tested only on an isolated PostgreSQL 17 built from the production bundle
-- (supabase/migration-drafts/isolated-db/historical-inventory-test.mjs). Returns counts, role names, function and policy
-- names. It returns no row content, no passcode, no secret.
--
-- Expected result AFTER the three proposals are adopted is stated in the `expected_after_proposals` column.
WITH legacy_fn AS (
  SELECT p.oid, p.proname, p.oid::regprocedure::text AS signature, p.prosecdef, p.proconfig, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('get_candidates_ranked', 'search_talent_pool', 'submit_client_decision', 'get_share_portal',
                      'get_share_decisions', 'share_portal_resolve', 'share_portal_check')
),
rows AS (
  -- 1. who can execute each legacy / share function
  SELECT '1 execute grants' AS check_name,
         l.signature AS subject,
         concat_ws(', ',
           CASE WHEN l.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(l.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN 'PUBLIC' END,
           CASE WHEN has_function_privilege('anon', l.oid, 'EXECUTE') THEN 'anon' END,
           CASE WHEN has_function_privilege('authenticated', l.oid, 'EXECUTE') THEN 'authenticated' END,
           CASE WHEN has_function_privilege('service_role', l.oid, 'EXECUTE') THEN 'service_role' END) AS result,
         CASE l.proname
           WHEN 'get_candidates_ranked' THEN 'service_role'
           WHEN 'search_talent_pool'    THEN 'service_role'
           WHEN 'submit_client_decision' THEN 'service_role (and it refuses every call)'
           WHEN 'get_share_decisions'   THEN 'service_role'
           WHEN 'get_share_portal'      THEN 'anon, authenticated, service_role'
           ELSE 'service_role' END AS expected_after_proposals
  FROM legacy_fn l

  UNION ALL
  -- 2. SECURITY DEFINER functions in public that do not pin search_path
  SELECT '2 security definer without search_path', p.oid::regprocedure::text, 'no search_path setting', 'none'
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef
    AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) c WHERE c LIKE 'search_path=%')

  UNION ALL
  -- 3. public tables without row level security
  SELECT '3 table without RLS', c.relname::text, 'RLS off', 'none (or an intentionally public table)'
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity

  UNION ALL
  -- 4. storage policies that touch the organization-cvs bucket
  SELECT '4 storage policy', policyname::text, cmd::text,
         CASE WHEN cmd = 'DELETE' THEN 'one DELETE policy: "Org owners and HR managers can delete CVs"' ELSE 'unchanged' END
  FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND (coalesce(qual, '') LIKE '%organization-cvs%' OR coalesce(with_check, '') LIKE '%organization-cvs%')

  UNION ALL
  -- 5. members through profiles.org_id with no organization_members row (would lose file deletion after the storage proposal)
  SELECT '5 profile org without organization_members row', 'profiles', count(*)::text, '0 (or create the missing rows first)'
  FROM public.profiles p
  WHERE p.org_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.organization_members om WHERE om.user_id = p.user_id AND om.organization_id = p.org_id)

  UNION ALL
  -- 6. share links with a plain-text passcode, and whether the hash column exists yet
  SELECT '6 share links with plain-text passcode', 'share_links', count(*)::text, '0'
  FROM public.share_links WHERE coalesce(passcode, '') <> ''

  UNION ALL
  SELECT '7 share-link security columns', 'share_links', coalesce(string_agg(column_name, ', ' ORDER BY column_name), 'none'),
         'expires_at, passcode_hash, revoked_at'
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'share_links' AND column_name IN ('passcode_hash', 'expires_at', 'revoked_at')

  UNION ALL
  -- 8. browser-role privileges on the legacy tables (RLS still applies; this lists table grants)
  SELECT '8 browser table privileges', t.table_name::text, string_agg(DISTINCT t.grantee || ':' || t.privilege_type, ', ' ORDER BY t.grantee || ':' || t.privilege_type),
         'unchanged by the proposals (owner-only RLS applies)'
  FROM information_schema.role_table_grants t
  WHERE t.table_schema = 'public'
    AND t.table_name IN ('batch_evaluations', 'client_decisions', 'share_links', 'batch_candidates')
    AND t.grantee IN ('anon', 'authenticated')
  GROUP BY t.table_name

  UNION ALL
  -- 9. does a plaintext passcode comparison still exist in the resolve function?
  SELECT '9 share_portal_resolve compares plain text', l.signature,
         CASE WHEN pg_get_functiondef(l.oid) LIKE '%passcode_hash%' THEN 'hash-aware' ELSE 'plain text only' END, 'hash-aware'
  FROM legacy_fn l WHERE l.proname = 'share_portal_resolve'
)
SELECT * FROM rows ORDER BY check_name, subject;
