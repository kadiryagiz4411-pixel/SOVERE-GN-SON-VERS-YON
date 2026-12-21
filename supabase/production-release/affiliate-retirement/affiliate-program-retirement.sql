-- ============================================================================
-- DRAFT. NOT APPLIED. Lives in supabase/production-release/affiliate-retirement/ (not in supabase/migrations,
-- not in the production bundle) so neither `supabase db push` nor the bundle can pick it up by accident.
-- It has not been run against Production or the Sandbox. Review it, replay it on a clone first, then decide.
-- The reverse script is affiliate-program-retirement-rollback.sql in this folder.
--
-- Purpose: the affiliate / referral program is discontinued. The application code
-- no longer creates partners, codes, clicks, commissions or attribution. This draft
-- makes the DATABASE refuse the same activity, because RLS and triggers can create
-- it without any application code (a signed-in user could still insert into
-- affiliate_partners / referrals straight through PostgREST, and the signup trigger
-- could still award the five-referral credit bonus).
--
-- What it does (all additive or restrictive; nothing is dropped, deleted or rewritten):
--   1. affiliate_partners, affiliate_clicks, affiliate_commissions, referrals, affiliate_codes:
--      a BEFORE INSERT trigger refuses every new row, for every role (including service_role).
--   2. The client-facing INSERT / UPDATE policies are dropped and every write privilege is revoked
--      from anon and authenticated (only SELECT stays), so a partner can no longer edit their
--      own commission_pct or totals. Reading own rows is kept (RLS unchanged).
--   3. profiles.referred_by can no longer be set on a new profile and is frozen on existing ones
--      (silent, never raises, so signup is never blocked). Existing values stay as history.
--   4. reward_referral_signup() becomes a no-op (the 50-credit five-referral bonus is never granted again).
--   5. profiles.referral_count and affiliate_codes.total_referrals are frozen (silent), because the
--      handle_new_user() variants still try to bump them when signup metadata carries a code.
--
-- What it deliberately does NOT do:
--   * It does not DROP or ALTER any table or column, and does not delete, empty or rewrite any row.
--   * It does not block UPDATE by service_role / the owner on affiliate_commissions, so an unpaid
--     commission can still be marked paid (or corrected) by hand. The owner decides that.
--   * It does not block DELETE for service_role / the owner: affiliate_partners.user_id references
--     auth.users ON DELETE CASCADE, so a hard block would also stop an account deletion. See the
--     note in docs/AFFILIATE_RETIREMENT.md (deleting an affiliate's auth user would cascade to their
--     commission rows; do not do that while obligations are open).
--   * It does not touch profiles.referral_code, credit_transactions (type referral_bonus) or any
--     billing, Paddle, plan, price or entitlement object.
-- Re-run safe: every statement is idempotent and tolerates a table or column that does not exist.
-- No BEGIN / COMMIT here: apply it with  psql -v ON_ERROR_STOP=1 --single-transaction -f affiliate-program-retirement.sql
-- ============================================================================

-- 1. refuse new rows ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retired_affiliate_refuse_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'The affiliate and referral program has been discontinued; no new % rows are accepted.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.retired_affiliate_refuse_insert() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['affiliate_partners', 'affiliate_clicks', 'affiliate_commissions', 'referrals', 'affiliate_codes'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS retired_refuse_insert ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER retired_refuse_insert BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.retired_affiliate_refuse_insert()',
      t
    );
    -- clients can read their own rows through RLS (unchanged) but can no longer write or empty the tables
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated', t);
  END LOOP;
END $$;

-- 2. drop the client-facing write policies (rows are kept) --------------------
DO $$
BEGIN
  IF to_regclass('public.affiliate_partners') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Partners insert own row" ON public.affiliate_partners;
    DROP POLICY IF EXISTS "Partners update own row" ON public.affiliate_partners;
  END IF;
  IF to_regclass('public.referrals') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can insert referrals" ON public.referrals;
  END IF;
END $$;

-- 3. attribution: referred_by can no longer be recorded ------------------------
CREATE OR REPLACE FUNCTION public.retired_referral_freeze_referred_by()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.referred_by := NULL;
  ELSE
    NEW.referred_by := OLD.referred_by;   -- history stays exactly as it was
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.retired_referral_freeze_referred_by() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'referred_by') THEN
    DROP TRIGGER IF EXISTS aa_retired_freeze_referred_by ON public.profiles;
    CREATE TRIGGER aa_retired_freeze_referred_by
      BEFORE INSERT OR UPDATE ON public.profiles
      FOR EACH ROW EXECUTE FUNCTION public.retired_referral_freeze_referred_by();
  END IF;
END $$;

-- 4. the five-referral credit bonus is never granted again -----------------------
DO $$
BEGIN
  IF to_regprocedure('public.reward_referral_signup()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.reward_referral_signup()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
    BEGIN
      -- Referral program discontinued: no referral row, no bonus credits. Signup is unaffected.
      RETURN NEW;
    END;
    $fn$;
  END IF;
END $$;

-- 5. counters bumped by handle_new_user() stay frozen (silent: never blocks signup) ------
CREATE OR REPLACE FUNCTION public.retired_referral_freeze_referral_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.referral_count := OLD.referral_count;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.retired_referral_freeze_total_referrals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.total_referrals := OLD.total_referrals;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.retired_referral_freeze_referral_count() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.retired_referral_freeze_total_referrals() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'referral_count') THEN
    DROP TRIGGER IF EXISTS aa_retired_freeze_referral_count ON public.profiles;
    CREATE TRIGGER aa_retired_freeze_referral_count
      BEFORE UPDATE OF referral_count ON public.profiles
      FOR EACH ROW EXECUTE FUNCTION public.retired_referral_freeze_referral_count();
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'affiliate_codes' AND column_name = 'total_referrals') THEN
    DROP TRIGGER IF EXISTS aa_retired_freeze_total_referrals ON public.affiliate_codes;
    CREATE TRIGGER aa_retired_freeze_total_referrals
      BEFORE UPDATE OF total_referrals ON public.affiliate_codes
      FOR EACH ROW EXECUTE FUNCTION public.retired_referral_freeze_total_referrals();
  END IF;
END $$;
