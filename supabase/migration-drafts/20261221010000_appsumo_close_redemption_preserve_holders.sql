-- DRAFT (NOT APPLIED to any database). Rehearse on a Production clone first (supabase/production-release/README.md).
-- Replaces the held migration 20261220130000_appsumo_deactivation.sql (kept under migration-drafts/superseded/).
--
-- OWNER DECISION (2026-12-20): disable NEW AppSumo redemption; preserve historical data and every existing
-- LEGITIMATE lifetime entitlement; do not revoke existing holders without an inventory.
--
-- What this migration does (additive; nothing is dropped, deleted or rewritten except the one flag column it owns):
--   1. New redemption is closed at the table, not only in functions: an UPDATE that marks a code as redeemed (or sets
--      redeemed_by) is refused for every role, including service_role. Historic rows stay exactly as they are.
--      (S2, 20261218080000, already replaced the redemption / generation RPCs with "disabled" stubs and revoked them.
--      This adds the table-level guard and the client-write revokes as defence in depth.)
--   2. A registry of legitimate legacy lifetime holders, public.appsumo_legacy_holders, seeded ONLY from provable evidence:
--      an appsumo_codes row that is redeemed (is_redeemed, or status = 'redeemed') AND names the holder (redeemed_by, redeemed_by_user_id or user_id). A profile that merely carries an AppSumo
--      flag (appsumo_tier, plan label...) is NOT evidence: before S1 a signed-in user could write those columns himself.
--      Unverified flagged profiles are reported by supabase/production-release/appsumo-inventory.sql and keep every row and
--      balance, but get no lifetime rights until the owner reviews them and inserts them into the registry by hand.
--   3. profiles.legacy_lifetime_tier (0 = none, 1..3) is a trusted copy of the registry, maintained by a trigger. End users
--      cannot write it. is_appsumo_lifetime_profile() now answers from it, so the DB rules that already exempt lifetime
--      accounts (monthly refill by tier in reset_monthly_credits_if_due, no lapsed-subscription lock in ai_action_reserve)
--      apply to registry holders only. The application reads the same column (planRank.ts, server aiCredits.ts, me.ts).
--
-- Holders keep: account and data, monthly credits by tier (1 = 50, 2 = 200, 3 = 1000), no subscription-lapse lock, and plan
-- features by tier (1 = Standard level, 2 = Pro, 3 = Elite / Enterprise level incl. B2B). They cannot redeem more codes.

-- ─── 1. Close new redemption at the table ─────────────────────────────────────────────────────────
-- Production history used three columns for "who redeemed this code": redeemed_by, redeemed_by_user_id and user_id, and two
-- ways to say "redeemed": is_redeemed and status = 'redeemed'. Every check below reads the row through to_jsonb, so it works
-- on whichever of them the table really has.
CREATE OR REPLACE FUNCTION public.appsumo_block_new_redemption()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  n jsonb := to_jsonb(NEW);
  o jsonb := to_jsonb(OLD);
  new_flag boolean := COALESCE(n->>'is_redeemed', 'false')::boolean OR lower(COALESCE(n->>'status', '')) = 'redeemed';
  old_flag boolean := COALESCE(o->>'is_redeemed', 'false')::boolean OR lower(COALESCE(o->>'status', '')) = 'redeemed';
  new_holder text := COALESCE(n->>'redeemed_by', n->>'redeemed_by_user_id', n->>'user_id');
  old_holder text := COALESCE(o->>'redeemed_by', o->>'redeemed_by_user_id', o->>'user_id');
BEGIN
  IF (new_flag AND NOT old_flag) OR (new_holder IS NOT NULL AND old_holder IS NULL) THEN
    RAISE EXCEPTION 'APPSUMO_REDEMPTION_CLOSED' USING ERRCODE = '42501',
      HINT = 'AppSumo redemption was closed on 2026-12-20. Existing holders are kept in public.appsumo_legacy_holders.';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.appsumo_codes') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS aa_appsumo_block_new_redemption ON public.appsumo_codes';
    EXECUTE 'CREATE TRIGGER aa_appsumo_block_new_redemption BEFORE UPDATE ON public.appsumo_codes
             FOR EACH ROW EXECUTE FUNCTION public.appsumo_block_new_redemption()';
    EXECUTE 'REVOKE ALL ON public.appsumo_codes FROM anon, authenticated';
  ELSE
    RAISE NOTICE 'public.appsumo_codes not found: table-level redemption guard skipped';
  END IF;
END
$$;
-- Every remaining AppSumo function stays closed to client roles (idempotent; same list the superseded draft used).
DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('redeem_appsumo_code', 'redeem_stacking_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.signature);
  END LOOP;
END
$$;

-- ─── 2. Registry of legitimate legacy lifetime holders ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.appsumo_legacy_holders (
  user_id     uuid PRIMARY KEY,
  tier        smallint NOT NULL CHECK (tier BETWEEN 1 AND 3),
  codes_count integer NOT NULL DEFAULT 1 CHECK (codes_count >= 1),
  evidence    text NOT NULL DEFAULT 'redeemed_code',
  note        text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.appsumo_legacy_holders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.appsumo_legacy_holders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.appsumo_legacy_holders TO service_role;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS legacy_lifetime_tier smallint NOT NULL DEFAULT 0;

-- End users can never write the column; everything else goes through the registry trigger below.
CREATE OR REPLACE FUNCTION public.guard_legacy_lifetime_tier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Same end-user test as guard_profile_entitlements (billing_request_is_end_user() is not callable by browser roles).
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.legacy_lifetime_tier := 0;
    ELSE
      NEW.legacy_lifetime_tier := OLD.legacy_lifetime_tier;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS yz_guard_legacy_lifetime_tier ON public.profiles;
CREATE TRIGGER yz_guard_legacy_lifetime_tier
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_legacy_lifetime_tier();

CREATE OR REPLACE FUNCTION public.sync_legacy_lifetime_tier()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := COALESCE(NEW.user_id, OLD.user_id);
  v_tier smallint := CASE WHEN TG_OP = 'DELETE' THEN 0 ELSE NEW.tier END;
BEGIN
  UPDATE public.profiles SET legacy_lifetime_tier = v_tier WHERE user_id = v_user OR id = v_user;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_legacy_lifetime_tier() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_legacy_lifetime_tier ON public.appsumo_legacy_holders;
CREATE TRIGGER sync_legacy_lifetime_tier
  AFTER INSERT OR UPDATE OR DELETE ON public.appsumo_legacy_holders
  FOR EACH ROW EXECUTE FUNCTION public.sync_legacy_lifetime_tier();

-- Seed from provable evidence only: a code that is redeemed AND names its holder. Guarded: if the table is absent, nothing is
-- seeded and the owner seeds by hand after reading the inventory (appsumo-inventory.sql).
DO $$
DECLARE
  v_seeded integer := 0;
BEGIN
  IF to_regclass('public.appsumo_codes') IS NULL THEN
    RAISE NOTICE 'appsumo_codes not found: registry not seeded';
    RETURN;
  END IF;

  EXECUTE $q$
    INSERT INTO public.appsumo_legacy_holders (user_id, tier, codes_count, evidence)
    SELECT h.holder::uuid,
           LEAST(3, GREATEST(1, max(h.tier_n)))::smallint,
           count(*)::int,
           'redeemed_code'
    FROM (
      SELECT COALESCE(j->>'redeemed_by', j->>'redeemed_by_user_id', j->>'user_id') AS holder,
             CASE
               WHEN COALESCE(j->>'tier_level', '') ~ '^[123]$' THEN (j->>'tier_level')::int
               WHEN lower(replace(trim(COALESCE(j->>'tier', '')), '-', '_')) IN ('tier3', 'tier_3', 'appsumo_tier3', 'appsumo_b2b', 'b2b_tier', 'agency', 'b2b', 'enterprise') THEN 3
               WHEN lower(replace(trim(COALESCE(j->>'tier', '')), '-', '_')) IN ('tier2', 'tier_2', 'appsumo_tier2', 'pro') THEN 2
               ELSE 1
             END AS tier_n
      FROM (SELECT to_jsonb(c) AS j FROM public.appsumo_codes c) x
      WHERE (COALESCE(j->>'is_redeemed', 'false')::boolean OR lower(COALESCE(j->>'status', '')) = 'redeemed')
    ) h
    WHERE h.holder ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = h.holder::uuid OR p.id = h.holder::uuid)
    GROUP BY h.holder
    ON CONFLICT (user_id) DO NOTHING
  $q$;
  GET DIAGNOSTICS v_seeded = ROW_COUNT;
  RAISE NOTICE 'appsumo_legacy_holders seeded: % holder(s) with a redeemed code', v_seeded;
END
$$;
-- Registry rows inserted above fired the sync trigger already; this also covers rows that existed before a re-run.
UPDATE public.profiles p
SET legacy_lifetime_tier = h.tier
FROM public.appsumo_legacy_holders h
WHERE (p.user_id = h.user_id OR p.id = h.user_id) AND p.legacy_lifetime_tier IS DISTINCT FROM h.tier;

-- ─── 3. The single predicate the database uses to exempt a lifetime account ───────────────────────
-- Same signature as every earlier definition, so reset_monthly_credits_if_due, ai_action_reserve and
-- set_subscription_state keep working. It answers from the trusted column, never from a profile flag a user could have set.
CREATE OR REPLACE FUNCTION public.is_appsumo_lifetime_profile(p_row public.profiles)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(p_row.legacy_lifetime_tier, 0) >= 1
$$;

-- Verification (read-only):
--   SELECT tier, count(*) FROM public.appsumo_legacy_holders GROUP BY tier ORDER BY tier;
--   SELECT count(*) FROM public.profiles WHERE legacy_lifetime_tier >= 1;       -- equals the registry size
--   UPDATE public.appsumo_codes SET is_redeemed = true WHERE false;             -- harmless; any real new redemption raises APPSUMO_REDEMPTION_CLOSED
