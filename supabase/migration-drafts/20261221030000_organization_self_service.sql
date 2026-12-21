-- ============================================================================
-- DRAFT. NOT APPLIED. Lives in supabase/migration-drafts/ on purpose so a
-- `supabase db push` cannot pick it up by accident. It has NOT been executed
-- against any database (no local Postgres/PGlite was available when it was
-- written). Replay it on a clone / the Sandbox project first.
--
-- Purpose: let a signed-in user actually connect to an organization.
--
-- Root causes found by reading the code and the migrations:
--
--  1. Nothing ever creates an organization for a paying B2B user.
--     `organizations` is writable by service_role only, the Paddle webhook never
--     inserts one, and no RPC or screen exists. The Organization page told users
--     "this is usually resolved within a few minutes", but nothing resolves it.
--  2. `organization_members` is never populated. `redeem_org_license` and
--     `grant_org_admin` only update `profiles.org_id`, while the job-posting and
--     candidate-evaluation delete policies require an `organization_members`
--     row with role owner / hr_manager. The INSERT policy on organization_members
--     itself also needs an existing owner row, so the very first member can
--     never be added from the client. Result: an org admin cannot create a job
--     posting, which blocks the candidate pool and batch screening.
--  3. Invitations were never stored. The Team Manager toasted "Invitation sent"
--     and then inserted a row that violates the role CHECK constraint
--     (`hr_seat` is not an allowed role) and the UNIQUE (organization_id,
--     user_id) constraint, with the error ignored. No e-mail is sent anywhere.
--
-- What this draft adds (all additive; existing signatures are not changed):
--   * b2b_caller_entitled()            server-side check that mirrors the app's B2B entitlement
--   * create_organization(name)        entitled user creates their own organization (becomes admin)
--   * get_my_organization()            org summary for any member; license key only for admins
--   * invite_org_member(email, role)   admin stores an invitation (no e-mail is sent)
--   * list_org_invites() / revoke_org_invite(id)
--   * get_my_org_invites()             pending invitations addressed to the caller's verified e-mail
--   * accept_org_invite(id)            caller joins through an invitation
--   * a trigger that keeps organization_members in step with profiles.org_id / org_role
--   * a one-time backfill of organization_members from profiles
--
-- Rule used everywhere: the identity is auth.uid(). A client supplied user id is
-- never accepted. Money, plans and prices are not changed.
-- ============================================================================

-- ── Entitlement check (mirror of resolveB2BAccess / isB2BEntitled) ───────────
CREATE OR REPLACE FUNCTION public.b2b_caller_entitled()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_profile jsonb;
  v_status  text;
  v_plan    text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.has_role(v_uid, 'admin') THEN
    RETURN true;
  END IF;

  SELECT to_jsonb(p) INTO v_profile FROM public.profiles p WHERE p.user_id = v_uid;
  IF v_profile IS NULL THEN
    RETURN false;
  END IF;

  v_status := lower(coalesce(v_profile ->> 'subscription_status', ''));
  v_plan   := lower(coalesce(v_profile ->> 'plan_type', ''));

  -- A paused or lapsed account never creates new organizations.
  IF coalesce((v_profile ->> 'is_account_paused')::boolean, false)
     OR v_status IN ('paused', 'canceled', 'cancelled', 'expired', 'past_due', 'unpaid') THEN
    RETURN false;
  END IF;

  IF coalesce((v_profile ->> 'b2b_access')::boolean, false) THEN
    RETURN true;
  END IF;

  IF lower(coalesce(v_profile ->> 'b2b_subscription_status', '')) = 'active' THEN
    RETURN true;
  END IF;

  IF coalesce((v_profile ->> 'is_trial_active')::boolean, false)
     AND (v_profile ->> 'trial_ends_at') IS NOT NULL
     AND (v_profile ->> 'trial_ends_at')::timestamptz > now() THEN
    RETURN true;
  END IF;

  RETURN v_plan IN ('b2b_enterprise', 'enterprise', 'agency', 'staffing_agency', 'enterprise_plus');
END;
$$;

REVOKE ALL ON FUNCTION public.b2b_caller_entitled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.b2b_caller_entitled() TO authenticated, service_role;

-- ── Keep organization_members in step with profiles.org_id / org_role ────────
CREATE OR REPLACE FUNCTION public.sync_org_member_from_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Left (or switched) an organization: drop the old membership row.
  IF TG_OP = 'UPDATE' AND OLD.org_id IS NOT NULL AND OLD.org_id IS DISTINCT FROM NEW.org_id THEN
    DELETE FROM public.organization_members
      WHERE organization_id = OLD.org_id AND user_id = OLD.user_id;
  END IF;

  IF NEW.org_id IS NOT NULL AND NEW.user_id IS NOT NULL THEN
    INSERT INTO public.organization_members (organization_id, user_id, role, joined_at)
    VALUES (
      NEW.org_id,
      NEW.user_id,
      CASE WHEN NEW.org_role = 'org_admin' THEN 'owner' ELSE 'recruiter' END,
      now()
    )
    ON CONFLICT (organization_id, user_id) DO UPDATE
      SET role = CASE
            WHEN NEW.org_role = 'org_admin' THEN 'owner'
            WHEN public.organization_members.role = 'owner' THEN 'recruiter'
            ELSE public.organization_members.role
          END,
          joined_at = COALESCE(public.organization_members.joined_at, now());
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_org_member_from_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_sync_org_member_from_profile ON public.profiles;
CREATE TRIGGER zz_sync_org_member_from_profile
  AFTER INSERT OR UPDATE OF org_id, org_role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_org_member_from_profile();

-- One-time backfill for members that were linked before this trigger existed.
INSERT INTO public.organization_members (organization_id, user_id, role, joined_at)
SELECT p.org_id,
       p.user_id,
       CASE WHEN p.org_role = 'org_admin' THEN 'owner' ELSE 'recruiter' END,
       now()
FROM public.profiles p
WHERE p.org_id IS NOT NULL
  AND p.user_id IS NOT NULL
ON CONFLICT (organization_id, user_id) DO NOTHING;

-- Invitations expire. Existing rows (none in practice) get 14 days from now.
ALTER TABLE public.organization_invites
  ADD COLUMN IF NOT EXISTS expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days');

-- ── Hide the license key from ordinary members ──────────────────────────────
-- "Members can read own org" lets any member SELECT their organization row, which included license_key (a join
-- secret). Column-level privileges remove only that column from browser roles; administrators read it through
-- get_my_organization(). Columns added later must be granted explicitly (intentional: new columns start private).
DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO v_cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'organizations' AND column_name <> 'license_key';
  REVOKE SELECT ON public.organizations FROM authenticated, anon;
  EXECUTE format('GRANT SELECT (%s) ON public.organizations TO authenticated', v_cols);
END $$;
-- ── create_organization ──────────────────────────────────────────────────────
-- Returns jsonb { ok, code, organization_id?, license_key? }.
-- Codes: ok | unauthenticated | invalid_name | no_profile | already_member | not_entitled
CREATE OR REPLACE FUNCTION public.create_organization(_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_name    text := btrim(coalesce(_name, ''));
  v_profile public.profiles%ROWTYPE;
  v_email   text;
  v_key     text;
  v_org_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthenticated');
  END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_name');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'no_profile');
  END IF;
  IF v_profile.org_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_member', 'organization_id', v_profile.org_id);
  END IF;
  IF NOT public.b2b_caller_entitled() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_entitled');
  END IF;

  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid;
  v_key := 'SOV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));

  -- 1 owner + 5 HR seats, matching the Team Manager and the plan description.
  INSERT INTO public.organizations (name, license_key, owner_email, max_seats, used_seats, plan_type)
  VALUES (v_name, v_key, coalesce(v_email, ''), 6, 1, 'B2B_ENTERPRISE')
  RETURNING id INTO v_org_id;

  -- The sync trigger also writes the organization_members owner row.
  UPDATE public.profiles
    SET org_id = v_org_id, org_role = 'org_admin'
    WHERE user_id = v_uid;

  RETURN jsonb_build_object('ok', true, 'code', 'ok', 'organization_id', v_org_id, 'license_key', v_key);
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization(text) TO authenticated, service_role;

-- ── get_my_organization ──────────────────────────────────────────────────────
-- Any member can read the summary; only admins get the license key.
CREATE OR REPLACE FUNCTION public.get_my_organization()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_org     public.organizations%ROWTYPE;
  v_is_admin boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid;
  IF NOT FOUND OR v_profile.org_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_org FROM public.organizations WHERE id = v_profile.org_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_is_admin := (v_profile.org_role = 'org_admin');

  RETURN jsonb_build_object(
    'id', v_org.id,
    'name', v_org.name,
    'max_seats', v_org.max_seats,
    'used_seats', v_org.used_seats,
    'expires_at', v_org.expires_at,
    'is_active', v_org.is_active,
    'logo_url', v_org.logo_url,
    'default_cv_template', v_org.default_cv_template,
    'role', CASE WHEN v_is_admin THEN 'admin' ELSE 'member' END,
    'license_key', CASE WHEN v_is_admin THEN v_org.license_key ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_organization() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_organization() TO authenticated, service_role;

-- ── Invitations (stored only; no e-mail is sent from the database) ───────────
-- Returns jsonb { ok, code }. Codes: invited | unauthenticated | forbidden |
-- invalid_email | invalid_role | no_seats | already_member
CREATE OR REPLACE FUNCTION public.invite_org_member(_email text, _role text DEFAULT 'recruiter')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_email   text := lower(btrim(coalesce(_email, '')));
  v_org_id  uuid;
  v_org     public.organizations%ROWTYPE;
  v_pending integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthenticated');
  END IF;
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR char_length(v_email) > 254 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;
  IF _role NOT IN ('hr_manager', 'recruiter') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_role');
  END IF;

  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = v_uid AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
  END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = v_org_id FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.profiles p JOIN auth.users u ON u.id = p.user_id
    WHERE p.org_id = v_org_id AND lower(u.email) = v_email
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_member');
  END IF;

  SELECT count(*) INTO v_pending FROM public.organization_invites
    WHERE organization_id = v_org_id AND status = 'pending' AND expires_at > now() AND lower(email) <> v_email;
  IF v_org.used_seats + v_pending >= v_org.max_seats THEN
    RETURN jsonb_build_object('ok', false, 'code', 'no_seats');
  END IF;

  INSERT INTO public.organization_invites (organization_id, email, role, invited_by, status, expires_at)
  VALUES (v_org_id, v_email, _role, v_uid, 'pending', now() + interval '14 days')
  ON CONFLICT (organization_id, email) DO UPDATE
    SET role = EXCLUDED.role, invited_by = EXCLUDED.invited_by, status = 'pending', created_at = now(),
        expires_at = now() + interval '14 days'
    WHERE public.organization_invites.status <> 'accepted';

  RETURN jsonb_build_object('ok', true, 'code', 'invited');
END;
$$;

REVOKE ALL ON FUNCTION public.invite_org_member(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_org_member(text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_org_invites()
RETURNS TABLE(id uuid, email text, role text, status text, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = auth.uid() AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT i.id, i.email, i.role, i.status, i.created_at
    FROM public.organization_invites i
    WHERE i.organization_id = v_org_id AND i.status = 'pending' AND i.expires_at > now()
    ORDER BY i.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_org_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_org_invites() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.revoke_org_invite(_invite_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id  uuid;
  v_changed integer;
BEGIN
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = auth.uid() AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.organization_invites SET status = 'revoked'
    WHERE id = _invite_id AND organization_id = v_org_id AND status = 'pending';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_org_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_org_invite(uuid) TO authenticated, service_role;

-- Pending invitations for the signed-in user. Only a VERIFIED e-mail matches.
CREATE OR REPLACE FUNCTION public.get_my_org_invites()
RETURNS TABLE(id uuid, organization_name text, role text, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT i.id, o.name, i.role, i.created_at
    FROM public.organization_invites i
    JOIN public.organizations o ON o.id = i.organization_id AND o.is_active
    JOIN auth.users u ON u.id = auth.uid()
    WHERE i.status = 'pending'
      AND i.expires_at > now()
      AND u.email_confirmed_at IS NOT NULL
      AND lower(u.email) = lower(i.email)
      AND (o.expires_at IS NULL OR o.expires_at > now())
    ORDER BY i.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_org_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_org_invites() TO authenticated, service_role;

-- Codes: ok | unauthenticated | invalid_invite | already_member | expired | no_seats
CREATE OR REPLACE FUNCTION public.accept_org_invite(_invite_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_invite  public.organization_invites%ROWTYPE;
  v_org     public.organizations%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_email   text;
  v_verified timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'unauthenticated';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;
  IF v_profile.org_id IS NOT NULL THEN RETURN 'already_member'; END IF;

  SELECT lower(u.email), u.email_confirmed_at INTO v_email, v_verified FROM auth.users u WHERE u.id = v_uid;
  IF v_email IS NULL OR v_verified IS NULL THEN RETURN 'invalid_invite'; END IF;

  SELECT * INTO v_invite FROM public.organization_invites
    WHERE id = _invite_id AND status = 'pending' AND expires_at > now() AND lower(email) = v_email
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = v_invite.organization_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;
  IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN RETURN 'expired'; END IF;
  IF v_org.used_seats >= v_org.max_seats THEN RETURN 'no_seats'; END IF;

  -- Same effect as redeeming a license key (see redeem_org_license).
  UPDATE public.profiles
    SET org_id = v_org.id,
        org_role = 'user',
        plan_type = 'B2B_ENTERPRISE',
        subscription_plan = 'elite'
    WHERE user_id = v_uid;

  -- Preserve the invited HR role (the sync trigger created a plain recruiter row).
  UPDATE public.organization_members SET role = v_invite.role
    WHERE organization_id = v_org.id AND user_id = v_uid AND role <> 'owner';

  UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id = v_org.id;
  UPDATE public.organization_invites SET status = 'accepted' WHERE id = v_invite.id;

  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.accept_org_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_org_invite(uuid) TO authenticated, service_role;

-- ── Leaving an organization / changing a member's HR role ───────────────────
-- leave_organization codes: ok | unauthenticated | not_member | last_admin
-- A plan is only reset when it came from the organization (no Paddle subscription of their own).
CREATE OR REPLACE FUNCTION public.leave_organization()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_other   integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'unauthenticated';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND OR v_profile.org_id IS NULL THEN
    RETURN 'not_member';
  END IF;

  IF v_profile.org_role = 'org_admin' THEN
    SELECT count(*) INTO v_other FROM public.profiles
      WHERE org_id = v_profile.org_id AND org_role = 'org_admin' AND user_id <> v_uid;
    IF v_other = 0 THEN
      RETURN 'last_admin';
    END IF;
  END IF;

  UPDATE public.profiles
    SET org_id = NULL,
        org_role = 'user',
        plan_type = CASE WHEN v_profile.paddle_subscription_id IS NULL AND v_profile.plan_type = 'B2B_ENTERPRISE' THEN 'FREE' ELSE v_profile.plan_type END,
        subscription_plan = CASE WHEN v_profile.paddle_subscription_id IS NULL AND v_profile.plan_type = 'B2B_ENTERPRISE' THEN 'free' ELSE v_profile.subscription_plan END
    WHERE user_id = v_uid;

  UPDATE public.organizations SET used_seats = GREATEST(0, used_seats - 1) WHERE id = v_profile.org_id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.leave_organization() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_organization() TO authenticated, service_role;

-- set_org_member_role codes: ok | forbidden | invalid_role | not_found
-- Admins can switch a member between hr_manager and recruiter. Administrators are never changed here.
CREATE OR REPLACE FUNCTION public.set_org_member_role(_member_user_id uuid, _role text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id  uuid;
  v_changed integer;
BEGIN
  IF _role NOT IN ('hr_manager', 'recruiter') THEN
    RETURN 'invalid_role';
  END IF;
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = auth.uid() AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN
    RETURN 'forbidden';
  END IF;
  UPDATE public.organization_members m SET role = _role
    WHERE m.organization_id = v_org_id AND m.user_id = _member_user_id AND m.role <> 'owner'
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = m.user_id AND p.org_id = v_org_id AND p.org_role <> 'org_admin');
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN CASE WHEN v_changed > 0 THEN 'ok' ELSE 'not_found' END;
END;
$$;

REVOKE ALL ON FUNCTION public.set_org_member_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_org_member_role(uuid, text) TO authenticated, service_role;
-- ============================================================================
-- 6. Organization access is NOT the user's personal plan
-- ----------------------------------------------------------------------------
-- Defect: redeem_org_license, accept_org_invite and remove_org_member rewrote profiles.plan_type /
-- subscription_plan ('B2B_ENTERPRISE' / 'elite' on join, 'FREE' / 'free' on removal). A member therefore received a
-- permanent personal Elite plan that outlived the organization, and removing a member destroyed a personal paid plan.
-- Now joining only sets org_id and raises the B2B access flag (profiles.b2b_access, which every server and client
-- check already honours); leaving lowers the flag only when the organization raised it. plan_type, subscription_plan,
-- credits and the Paddle fields are never touched here.
-- ============================================================================
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS granted_b2b_access boolean NOT NULL DEFAULT false;

-- Internal helpers (not callable by browser roles).
CREATE OR REPLACE FUNCTION public.org_grant_b2b_access(_user_id uuid, _org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only when the person does not already have the flag from somewhere else (admin grant, own purchase).
  IF EXISTS (SELECT 1 FROM public.profiles WHERE user_id = _user_id AND b2b_access IS NOT TRUE) THEN
    UPDATE public.profiles SET b2b_access = true WHERE user_id = _user_id;
    UPDATE public.organization_members SET granted_b2b_access = true
      WHERE organization_id = _org_id AND user_id = _user_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.org_release_b2b_access(_user_id uuid, _org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organization_members
             WHERE organization_id = _org_id AND user_id = _user_id AND granted_b2b_access) THEN
    UPDATE public.profiles SET b2b_access = false WHERE user_id = _user_id;
    UPDATE public.organization_members SET granted_b2b_access = false
      WHERE organization_id = _org_id AND user_id = _user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.org_grant_b2b_access(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.org_release_b2b_access(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- License key redemption (same signature, same codes as S9) without the plan rewrite.
CREATE OR REPLACE FUNCTION public.redeem_org_license(_user_id uuid, _key text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org       public.organizations%ROWTYPE;
  v_profile   public.profiles%ROWTYPE;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;
  IF v_profile.org_id IS NOT NULL THEN RETURN 'already_member'; END IF;

  -- Lock the organization row so two redemptions cannot both take the last seat.
  SELECT * INTO v_org FROM public.organizations
    WHERE license_key = btrim(_key) AND is_active = TRUE
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_key'; END IF;

  IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN RETURN 'expired'; END IF;
  IF v_org.used_seats >= v_org.max_seats THEN RETURN 'no_seats'; END IF;

  UPDATE public.profiles SET org_id = v_org.id WHERE user_id = _user_id;
  PERFORM public.org_grant_b2b_access(_user_id, v_org.id);
  UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id = v_org.id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_org_license(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_org_license(uuid, text) TO authenticated, service_role;

-- Invitation acceptance: same codes as section 3, no plan rewrite.
CREATE OR REPLACE FUNCTION public.accept_org_invite(_invite_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_invite   public.organization_invites%ROWTYPE;
  v_org      public.organizations%ROWTYPE;
  v_profile  public.profiles%ROWTYPE;
  v_email    text;
  v_verified timestamptz;
BEGIN
  IF v_uid IS NULL THEN RETURN 'unauthenticated'; END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;
  IF v_profile.org_id IS NOT NULL THEN RETURN 'already_member'; END IF;

  SELECT lower(u.email), u.email_confirmed_at INTO v_email, v_verified FROM auth.users u WHERE u.id = v_uid;
  IF v_email IS NULL OR v_verified IS NULL THEN RETURN 'invalid_invite'; END IF;

  SELECT * INTO v_invite FROM public.organization_invites
    WHERE id = _invite_id AND status = 'pending' AND expires_at > now() AND lower(email) = v_email
    FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = v_invite.organization_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid_invite'; END IF;
  IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN RETURN 'expired'; END IF;
  IF v_org.used_seats >= v_org.max_seats THEN RETURN 'no_seats'; END IF;

  UPDATE public.profiles SET org_id = v_org.id, org_role = 'user' WHERE user_id = v_uid;
  -- Preserve the invited HR role (the sync trigger created a plain recruiter row).
  UPDATE public.organization_members SET role = v_invite.role
    WHERE organization_id = v_org.id AND user_id = v_uid AND role <> 'owner';
  PERFORM public.org_grant_b2b_access(v_uid, v_org.id);

  UPDATE public.organizations SET used_seats = used_seats + 1 WHERE id = v_org.id;
  UPDATE public.organization_invites SET status = 'accepted' WHERE id = v_invite.id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.accept_org_invite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_org_invite(uuid) TO authenticated, service_role;

-- Leaving: the personal plan is never touched; only an organization-granted B2B flag is lowered.
CREATE OR REPLACE FUNCTION public.leave_organization()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_org_id  uuid;
  v_profile public.profiles%ROWTYPE;
  v_other   integer;
BEGIN
  IF v_uid IS NULL THEN RETURN 'unauthenticated'; END IF;
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = v_uid;
  IF v_org_id IS NULL THEN RETURN 'not_member'; END IF;
  -- Serialize every membership change of one organization (found by real-PostgreSQL concurrency testing: two
  -- administrators leaving at the same time both saw "another administrator exists" and both left).
  PERFORM 1 FROM public.organizations WHERE id = v_org_id FOR UPDATE;
  SELECT * INTO v_profile FROM public.profiles WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND OR v_profile.org_id IS DISTINCT FROM v_org_id THEN RETURN 'not_member'; END IF;

  IF v_profile.org_role = 'org_admin' THEN
    SELECT count(*) INTO v_other FROM public.profiles
      WHERE org_id = v_profile.org_id AND org_role = 'org_admin' AND user_id <> v_uid;
    IF v_other = 0 THEN RETURN 'last_admin'; END IF;
  END IF;

  PERFORM public.org_release_b2b_access(v_uid, v_profile.org_id); -- before the member row disappears
  UPDATE public.profiles SET org_id = NULL, org_role = 'user' WHERE user_id = v_uid;
  UPDATE public.organizations SET used_seats = GREATEST(0, used_seats - 1) WHERE id = v_profile.org_id;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.leave_organization() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_organization() TO authenticated, service_role;

-- Removing a member (S9 signature). An administrator can neither remove themselves (use leave_organization, which
-- protects the last administrator) nor another administrator. The removed person keeps their personal plan.
CREATE OR REPLACE FUNCTION public.remove_org_member(_admin_user_id uuid, _member_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id  uuid;
  v_removed integer;
BEGIN
  IF public.billing_request_is_end_user() AND auth.uid() IS DISTINCT FROM _admin_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = _admin_user_id AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN RETURN FALSE; END IF;
  IF _member_user_id IS NOT DISTINCT FROM _admin_user_id THEN RETURN FALSE; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles
                 WHERE user_id = _member_user_id AND org_id = v_org_id AND org_role <> 'org_admin') THEN
    RETURN FALSE;
  END IF;

  PERFORM public.org_release_b2b_access(_member_user_id, v_org_id);
  UPDATE public.profiles SET org_id = NULL, org_role = 'user'
    WHERE user_id = _member_user_id AND org_id = v_org_id;
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  IF v_removed > 0 THEN
    UPDATE public.organizations SET used_seats = GREATEST(0, used_seats - v_removed) WHERE id = v_org_id;
  END IF;
  RETURN v_removed > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_org_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_org_member(uuid, uuid) TO authenticated, service_role;

-- An organization that expired or was deactivated no longer lends B2B access. Not scheduled by this migration:
-- run it from a cron job or by hand (service role only). It lowers only flags the organization itself raised.
CREATE OR REPLACE FUNCTION public.sweep_expired_org_access()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  r record;
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  FOR r IN
    SELECT m.organization_id, m.user_id FROM public.organization_members m
    JOIN public.organizations o ON o.id = m.organization_id
    WHERE m.granted_b2b_access AND (NOT o.is_active OR (o.expires_at IS NOT NULL AND o.expires_at < now()))
  LOOP
    PERFORM public.org_release_b2b_access(r.user_id, r.organization_id);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.sweep_expired_org_access() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_expired_org_access() TO service_role;

-- ============================================================================
-- 7. Branding: administrators could not save it
-- ----------------------------------------------------------------------------
-- The page ran `UPDATE organizations SET logo_url = ...` from the browser. organizations has no UPDATE policy for
-- anyone but service_role, so the statement matched zero rows without an error and the page reported success. The
-- RLS is deliberately NOT loosened; an administrator saves through this function, which only touches logo_url.
-- Codes: ok | unauthenticated | forbidden | invalid_url
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_org_branding(_logo_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_org_id uuid;
  v_url    text := nullif(btrim(coalesce(_logo_url, '')), '');
BEGIN
  IF v_uid IS NULL THEN RETURN 'unauthenticated'; END IF;
  SELECT org_id INTO v_org_id FROM public.profiles WHERE user_id = v_uid AND org_role = 'org_admin';
  IF v_org_id IS NULL THEN RETURN 'forbidden'; END IF;
  IF v_url IS NOT NULL AND (char_length(v_url) > 2048 OR v_url !~* '^https://[^[:space:]<>"'']+$') THEN
    RETURN 'invalid_url';
  END IF;
  UPDATE public.organizations SET logo_url = v_url WHERE id = v_org_id AND is_active;
  RETURN CASE WHEN FOUND THEN 'ok' ELSE 'forbidden' END;
END;
$$;

REVOKE ALL ON FUNCTION public.set_org_branding(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_org_branding(text) TO authenticated, service_role;

-- ============================================================================
-- 8. Team list: names for everyone, e-mail addresses only for administrators (and each person's own)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_org_team()
RETURNS TABLE(user_id uuid, email text, full_name text, member_role text, is_self boolean, joined_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_org_id uuid;
  v_admin  boolean;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  SELECT p.org_id, (p.org_role = 'org_admin') INTO v_org_id, v_admin FROM public.profiles p WHERE p.user_id = v_uid;
  IF v_org_id IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT m.user_id,
           CASE WHEN v_admin OR m.user_id = v_uid THEN u.email::text ELSE NULL END,
           p.full_name::text,
           m.role::text,
           (m.user_id = v_uid),
           m.joined_at
    FROM public.organization_members m
    JOIN public.profiles p ON p.user_id = m.user_id AND p.org_id = v_org_id
    LEFT JOIN auth.users u ON u.id = m.user_id
    WHERE m.organization_id = v_org_id
    ORDER BY m.joined_at NULLS LAST;
END;
$$;

REVOKE ALL ON FUNCTION public.get_org_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_org_team() TO authenticated, service_role;

-- ============================================================================
-- 9. Invitation e-mail delivery state (the e-mail itself is sent by /api/org/invite-email when a provider is
--    configured; the database only records what happened, it never claims a delivery)
-- ============================================================================
ALTER TABLE public.organization_invites
  ADD COLUMN IF NOT EXISTS email_status  text,
  ADD COLUMN IF NOT EXISTS email_sent_at timestamptz;

-- ============================================================================
-- 10. Shared batch results: one model for the whole organization
-- ----------------------------------------------------------------------------
-- A batch belongs to its uploader (user_id, unchanged) and, when the uploader belonged to an organization at the time,
-- to that organization (organization_id, set by a trigger from the uploader's profile; a client value is overwritten).
-- Members of that organization may READ the batch, its candidates and evaluations. Only the uploader writes or
-- deletes. Existing batches are NOT back-filled: their candidates were uploaded privately and stay private.
-- ============================================================================
ALTER TABLE public.batch_uploads
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_batch_uploads_org_created
  ON public.batch_uploads (organization_id, created_at DESC) WHERE organization_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.caller_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.org_id
  FROM public.profiles p
  JOIN public.organizations o ON o.id = p.org_id AND o.is_active
  WHERE p.user_id = auth.uid()
    AND (o.expires_at IS NULL OR o.expires_at > now())
$$;

REVOKE ALL ON FUNCTION public.caller_org_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_org_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.batch_uploads_set_org()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.organization_id := (SELECT p.org_id FROM public.profiles p WHERE p.user_id = NEW.user_id);
  ELSE
    NEW.organization_id := OLD.organization_id; -- never changed after the upload
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.batch_uploads_set_org() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_batch_uploads_set_org ON public.batch_uploads;
CREATE TRIGGER trg_batch_uploads_set_org
  BEFORE INSERT OR UPDATE ON public.batch_uploads
  FOR EACH ROW EXECUTE FUNCTION public.batch_uploads_set_org();

DROP POLICY IF EXISTS "Org members read org batch uploads" ON public.batch_uploads;
CREATE POLICY "Org members read org batch uploads"
  ON public.batch_uploads FOR SELECT TO authenticated
  USING (organization_id IS NOT NULL AND organization_id = public.caller_org_id());

DROP POLICY IF EXISTS "Org members read org batch candidates" ON public.batch_candidates;
CREATE POLICY "Org members read org batch candidates"
  ON public.batch_candidates FOR SELECT TO authenticated
  USING (batch_id IN (SELECT id FROM public.batch_uploads
                      WHERE organization_id IS NOT NULL AND organization_id = public.caller_org_id()));

DROP POLICY IF EXISTS "Org members read org batch evaluations" ON public.batch_evaluations;
CREATE POLICY "Org members read org batch evaluations"
  ON public.batch_evaluations FOR SELECT TO authenticated
  USING (batch_id IN (SELECT id FROM public.batch_uploads
                      WHERE organization_id IS NOT NULL AND organization_id = public.caller_org_id()));
-- ── Rollback (manual) ────────────────────────────────────────────────────────
--   DROP TRIGGER IF EXISTS zz_sync_org_member_from_profile ON public.profiles;
--   DROP FUNCTION IF EXISTS public.sync_org_member_from_profile();
--   GRANT SELECT ON public.organizations TO authenticated;
--   DROP FUNCTION IF EXISTS public.set_org_member_role(uuid, text);
--   DROP FUNCTION IF EXISTS public.leave_organization();
--   DROP FUNCTION IF EXISTS public.accept_org_invite(uuid);
--   DROP FUNCTION IF EXISTS public.get_my_org_invites();
--   DROP FUNCTION IF EXISTS public.revoke_org_invite(uuid);
--   DROP FUNCTION IF EXISTS public.list_org_invites();
--   DROP FUNCTION IF EXISTS public.invite_org_member(text, text);
--   DROP FUNCTION IF EXISTS public.get_my_organization();
--   DROP FUNCTION IF EXISTS public.create_organization(text);
--   DROP FUNCTION IF EXISTS public.b2b_caller_entitled();
-- The backfilled organization_members rows are harmless and can stay.
