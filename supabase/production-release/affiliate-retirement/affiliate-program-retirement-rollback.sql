-- ============================================================================
-- DRAFT. NOT APPLIED. Reverse of affiliate-program-retirement.sql (same folder).
-- Restores the previous behaviour of the database objects. It does not re-enable the program in the
-- application (the code no longer calls any of this). No row is read, written or deleted.
-- ============================================================================

BEGIN;

-- 1. insert triggers and client privileges
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['affiliate_partners', 'affiliate_clicks', 'affiliate_commissions', 'referrals', 'affiliate_codes'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS retired_refuse_insert ON public.%I', t);
    -- Supabase default privileges for tables in public
    EXECUTE format('GRANT ALL ON public.%I TO anon, authenticated', t);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.retired_affiliate_refuse_insert();

-- 2. client write policies, exactly as the original migrations defined them
DO $$
BEGIN
  IF to_regclass('public.affiliate_partners') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Partners insert own row" ON public.affiliate_partners;
    CREATE POLICY "Partners insert own row"
      ON public.affiliate_partners FOR INSERT
      WITH CHECK (auth.uid() = user_id);
    DROP POLICY IF EXISTS "Partners update own row" ON public.affiliate_partners;
    CREATE POLICY "Partners update own row"
      ON public.affiliate_partners FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
  IF to_regclass('public.referrals') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can insert referrals" ON public.referrals;
    CREATE POLICY "Users can insert referrals"
      ON public.referrals FOR INSERT
      WITH CHECK (auth.uid() = referrer_user_id);
  END IF;
END $$;

-- 3. referred_by
DROP TRIGGER IF EXISTS aa_retired_freeze_referred_by ON public.profiles;
DROP FUNCTION IF EXISTS public.retired_referral_freeze_referred_by();

-- 4. reward_referral_signup(): original body from 20261102_referral_five_signup_bonus.sql
DO $$
BEGIN
  IF to_regprocedure('public.reward_referral_signup()') IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.reward_referral_signup()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
    DECLARE
      v_code text := lower(btrim(coalesce(NEW.referred_by, '')));
      v_referrer uuid;
      v_rewarded timestamptz;
      v_count integer;
    BEGIN
      IF v_code = '' OR length(v_code) < 4 OR length(v_code) > 32 OR NEW.user_id IS NULL THEN
        RETURN NEW;
      END IF;

      SELECT user_id, referral_reward_at
        INTO v_referrer, v_rewarded
      FROM public.profiles
      WHERE lower(referral_code) = v_code
        AND user_id IS DISTINCT FROM NEW.user_id
      LIMIT 1;

      IF v_referrer IS NULL THEN
        RETURN NEW;
      END IF;

      INSERT INTO public.referrals (referrer_user_id, referred_user_id, credits_awarded)
      VALUES (v_referrer, NEW.user_id, 0)
      ON CONFLICT (referred_user_id) DO NOTHING;

      SELECT count(*)::integer INTO v_count
      FROM public.referrals
      WHERE referrer_user_id = v_referrer;

      IF v_count >= 5 AND v_rewarded IS NULL THEN
        UPDATE public.profiles
        SET bonus_credits = coalesce(bonus_credits, 0) + 50,
            credits_remaining = coalesce(credits_remaining, 0) + 50,
            remaining_credits = coalesce(remaining_credits, 0) + 50,
            referral_reward_at = now()
        WHERE user_id = v_referrer
          AND referral_reward_at IS NULL;
      END IF;

      RETURN NEW;
    END;
    $fn$;
  END IF;
END $$;

-- 5. counters
DROP TRIGGER IF EXISTS aa_retired_freeze_referral_count ON public.profiles;
DROP TRIGGER IF EXISTS aa_retired_freeze_total_referrals ON public.affiliate_codes;
DROP FUNCTION IF EXISTS public.retired_referral_freeze_referral_count();
DROP FUNCTION IF EXISTS public.retired_referral_freeze_total_referrals();

COMMIT;
