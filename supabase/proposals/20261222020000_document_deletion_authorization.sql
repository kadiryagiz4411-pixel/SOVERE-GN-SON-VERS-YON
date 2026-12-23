-- PROPOSAL (NOT APPLIED to any database, and NOT part of the release bundle or its manifest).
-- Written by the B2B compliance remediation of 2026-12-22. Proven only on an isolated PostgreSQL 17 built from the production
-- bundle: supabase/migration-drafts/isolated-db/deletion-authorization-test.mjs.
--
-- Problem. The app lets only an organization owner or HR manager delete a document report and its original file
-- (src/services/b2b/documentDeletion.ts, and the `candidate_evaluations` DELETE policy requires organization_members.role
-- IN ('owner','hr_manager')). The storage policy that guards the original files is looser: "Org members can delete CVs"
-- (migration 20260814182100) lets ANY member of the organization (profiles.org_id) delete ANY file under the organization's
-- folder in the `organization-cvs` bucket, including a recruiter calling the Storage API directly. The database row and the
-- file therefore have different owners of the delete permission.
--
-- Change. The storage DELETE policy is aligned with the table policy: the caller must have an organization_members row with
-- role owner or hr_manager for the organization named by the first folder of the object path. Uploading and reading are
-- not changed. No object and no row is touched.
--
-- Production check BEFORE adopting (read-only; prepared, not executed here). If this returns rows, those users are
-- members of an organization through profiles.org_id but have no organization_members row, and would lose the ability to
-- remove files through the app until a row is created for them:
--   SELECT p.user_id, p.org_id
--   FROM public.profiles p
--   WHERE p.org_id IS NOT NULL
--     AND NOT EXISTS (SELECT 1 FROM public.organization_members om
--                     WHERE om.user_id = p.user_id AND om.organization_id = p.org_id);
-- (The app's own delete already requires the organization_members row, so for the app nothing changes.)
--
-- Rollback: DROP POLICY "Org owners and HR managers can delete CVs" ON storage.objects; then re-create the policy
-- "Org members can delete CVs" exactly as in supabase/migrations/20260814182100_b2b_hr_engine.sql.

DROP POLICY IF EXISTS "Org members can delete CVs" ON storage.objects;
DROP POLICY IF EXISTS "Org owners and HR managers can delete CVs" ON storage.objects;

CREATE POLICY "Org owners and HR managers can delete CVs"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'organization-cvs'
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      WHERE om.user_id = auth.uid()
        AND om.organization_id::text = (storage.foldername(name))[1]
        AND om.role IN ('owner', 'hr_manager')
    )
  );
