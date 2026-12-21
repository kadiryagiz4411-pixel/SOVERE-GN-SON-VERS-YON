-- READ-ONLY post-apply verification of H2 (organization self-service, sections 1-10). Run after the bundle AND H2.
-- (postcheck.sql covers S0-S14 only.) Every row must show ok = true. Prints names only.
--   psql "$env:REHEARSAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/rehearsal/postcheck-h2.sql
SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;
BEGIN READ ONLY;

WITH fn AS (
  SELECT p.proname, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) AS def,
         has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_x,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x,
         has_function_privilege('service_role', p.oid, 'EXECUTE')  AS svc_x
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
), checks(name, ok) AS (
  VALUES
  -- objects
  ('function create_organization exists',           EXISTS (SELECT 1 FROM fn WHERE proname = 'create_organization')),
  ('function get_my_organization exists',           EXISTS (SELECT 1 FROM fn WHERE proname = 'get_my_organization')),
  ('function invite_org_member exists',             EXISTS (SELECT 1 FROM fn WHERE proname = 'invite_org_member')),
  ('function accept_org_invite exists',             EXISTS (SELECT 1 FROM fn WHERE proname = 'accept_org_invite')),
  ('function leave_organization exists',            EXISTS (SELECT 1 FROM fn WHERE proname = 'leave_organization')),
  ('function set_org_branding exists',              EXISTS (SELECT 1 FROM fn WHERE proname = 'set_org_branding')),
  ('function get_org_team exists',                  EXISTS (SELECT 1 FROM fn WHERE proname = 'get_org_team')),
  ('function sweep_expired_org_access exists',      EXISTS (SELECT 1 FROM fn WHERE proname = 'sweep_expired_org_access')),
  ('column organization_members.granted_b2b_access', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_members' AND column_name='granted_b2b_access')),
  ('columns organization_invites.email_status / email_sent_at', (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_invites' AND column_name IN ('email_status','email_sent_at')) = 2),
  ('column organization_invites.expires_at',        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_invites' AND column_name='expires_at')),
  ('column batch_uploads.organization_id',          EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='batch_uploads' AND column_name='organization_id')),
  ('trigger trg_batch_uploads_set_org',             EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_batch_uploads_set_org' AND NOT tgisinternal)),
  ('trigger zz_sync_org_member_from_profile',       EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'zz_sync_org_member_from_profile' AND NOT tgisinternal)),
  ('three read-only org policies on batch tables',  (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND policyname IN ('Org members read org batch uploads','Org members read org batch candidates','Org members read org batch evaluations') AND cmd = 'SELECT') = 3),
  -- privileges
  ('anon can execute none of the organization functions', NOT EXISTS (SELECT 1 FROM fn WHERE proname IN ('create_organization','get_my_organization','invite_org_member','list_org_invites','revoke_org_invite','get_my_org_invites','accept_org_invite','leave_organization','set_org_member_role','redeem_org_license','remove_org_member','set_org_branding','get_org_team','caller_org_id','sweep_expired_org_access','org_grant_b2b_access','org_release_b2b_access') AND anon_x)),
  ('set_org_branding and get_org_team are callable by authenticated', (SELECT bool_and(auth_x) FROM fn WHERE proname IN ('set_org_branding','get_org_team'))),
  ('internal grant / release helpers are not callable by browser roles', NOT EXISTS (SELECT 1 FROM fn WHERE proname IN ('org_grant_b2b_access','org_release_b2b_access','batch_uploads_set_org','sync_org_member_from_profile') AND (anon_x OR auth_x))),
  ('sweep_expired_org_access is service_role only',  (SELECT bool_and(svc_x AND NOT auth_x AND NOT anon_x) FROM fn WHERE proname = 'sweep_expired_org_access')),
  ('every new organization function is SECURITY DEFINER with a pinned search_path', (SELECT bool_and(prosecdef AND proconfig::text LIKE '%search_path%') FROM fn WHERE proname IN ('create_organization','get_my_organization','invite_org_member','accept_org_invite','leave_organization','set_org_branding','get_org_team','sweep_expired_org_access','org_grant_b2b_access','org_release_b2b_access'))),
  -- license key and RLS
  ('browser roles cannot SELECT organizations.license_key', NOT has_column_privilege('authenticated', 'public.organizations', 'license_key', 'SELECT') AND NOT has_column_privilege('anon', 'public.organizations', 'license_key', 'SELECT')),
  ('browser roles can still SELECT organizations.name',   has_column_privilege('authenticated', 'public.organizations', 'name', 'SELECT')),
  -- Supabase grants table privileges to the browser roles by default and RLS is the gate, so the test is on policies:
  ('organizations: the only UPDATE/ALL/INSERT/DELETE policy is the service_role one (branding only through set_org_branding)', NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='organizations' AND cmd IN ('UPDATE','ALL','INSERT','DELETE') AND COALESCE(qual, with_check, '') NOT LIKE '%service_role%')),
  ('organizations / organization_members / organization_invites keep RLS on', (SELECT bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('organizations','organization_members','organization_invites'))),
  -- behaviour baked into the function bodies
  ('membership functions never write a personal plan', NOT EXISTS (SELECT 1 FROM fn WHERE proname IN ('redeem_org_license','accept_org_invite','leave_organization','remove_org_member') AND def ~* 'SET[^;]*(plan_type|subscription_plan|subscription_status)')),
  ('leave_organization locks the organization row (parallel administrators cannot both leave)', EXISTS (SELECT 1 FROM fn WHERE proname = 'leave_organization' AND def LIKE '%FROM public.organizations WHERE id = v_org_id FOR UPDATE%')),
  ('leave_organization keeps the last-administrator rule', EXISTS (SELECT 1 FROM fn WHERE proname = 'leave_organization' AND def LIKE '%last_admin%')),
  ('set_org_branding is admin-only and https-only', EXISTS (SELECT 1 FROM fn WHERE proname = 'set_org_branding' AND def LIKE '%org_admin%' AND def LIKE '%invalid_url%')),
  ('get_org_team shows e-mail only to administrators and to the member themselves', EXISTS (SELECT 1 FROM fn WHERE proname = 'get_org_team' AND def LIKE '%v_admin OR m.user_id = v_uid%'))
)
SELECT name, COALESCE(ok, false) AS ok FROM checks ORDER BY COALESCE(ok, false), name;

ROLLBACK;
