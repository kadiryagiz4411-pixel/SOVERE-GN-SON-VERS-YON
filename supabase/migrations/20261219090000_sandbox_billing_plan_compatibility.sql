-- Sandbox billing plan compatibility.
-- Release plan: applied to the Paddle Sandbox project (wnhbcljjbsmdjyyrhljd) first. It is also a step in supabase/production-release/manifest.json and reaches Production ONLY through that bundle, after a rehearsal on a Production clone and explicit owner approval. Never `supabase db push` this file to Production directly.

-- Do NOT run this file as part of preparing it. Create-only.
--
-- Confirmed live incompatibilities this migration repairs:
--   1. profiles.plan_type CHECK allows only FREE / PRO_MONTHLY / B2B_ENTERPRISE.
--      Webhook and Single Pass write single_pass, standard, pro, elite.
--   2. profiles.subscription_tier CHECK allows only free / appsumo_* / pro_monthly / enterprise.
--      Webhook writes standard, pro, elite for those subscriptions.
--   3. profiles.subscription_status CHECK allows only active / paused / canceled.
--      Webhook writes trialing and past_due.
--   4. pending_upgrades.plan CHECK allows only pro / elite.
--      Guest checkout queues single_pass, standard, B2B_ENTERPRISE.
--   5. profiles.b2b_access is missing. Agency fulfillment writes that column.
--   6. profiles.b2b_subscription_status CHECK omits paused. Agency pause writes
--      that status together with subscription_status.
--
-- Follow-up files own grant_single_pass, credit allocation, guest claim, and
-- RPC security. This file only repairs the confirmed CHECK and column gaps.
--
-- Preserved:
--   existing valid CHECK values, current profile rows, RLS, indexes, FKs,
--   billing_events / pending_pass_grants idempotency keys.
-- Not changed:
--   credit allocation amounts, organizations CHECKs, AppSumo CHECKs,
--   Lemon Squeezy subscription tables, entitlement guard (not installed here).

-- ─── 1. Agency fulfillment column ────────────────────────────────────────────

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS b2b_access boolean NOT NULL DEFAULT false;

-- ─── 2. Plan and status CHECKs ───────────────────────────────────────────────
-- Existing values stay valid. New values are only those the Paddle billing
-- path actually writes for configured products.

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_plan_type_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_plan_type_check
  CHECK (plan_type = ANY (ARRAY[
    'FREE'::text,
    'PRO_MONTHLY'::text,
    'B2B_ENTERPRISE'::text,
    'free'::text,
    'single_pass'::text,
    'standard'::text,
    'pro'::text,
    'elite'::text
  ]));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_tier_check
  CHECK (subscription_tier = ANY (ARRAY[
    'free'::text,
    'appsumo_tier1'::text,
    'appsumo_tier2'::text,
    'appsumo_b2b'::text,
    'pro_monthly'::text,
    'enterprise'::text,
    'standard'::text,
    'pro'::text,
    'elite'::text
  ]));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_status_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_status_check
  CHECK (subscription_status = ANY (ARRAY[
    'active'::text,
    'paused'::text,
    'canceled'::text,
    'trialing'::text,
    'past_due'::text
  ]));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_b2b_subscription_status_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_b2b_subscription_status_check
  CHECK (b2b_subscription_status = ANY (ARRAY[
    'none'::text,
    'trialing'::text,
    'active'::text,
    'past_due'::text,
    'paused'::text,
    'canceled'::text
  ]));

ALTER TABLE public.pending_upgrades
  DROP CONSTRAINT IF EXISTS pending_upgrades_plan_check;

ALTER TABLE public.pending_upgrades
  ADD CONSTRAINT pending_upgrades_plan_check
  CHECK (plan = ANY (ARRAY[
    'pro'::text,
    'elite'::text,
    'single_pass'::text,
    'standard'::text,
    'B2B_ENTERPRISE'::text
  ]));

COMMENT ON CONSTRAINT profiles_plan_type_check ON public.profiles IS
  'Paddle billing plan_type values plus legacy FREE / PRO_MONTHLY / B2B_ENTERPRISE';
COMMENT ON CONSTRAINT profiles_subscription_tier_check ON public.profiles IS
  'Legacy AppSumo and pro_monthly tiers plus Paddle standard / pro / elite';
COMMENT ON CONSTRAINT profiles_subscription_status_check ON public.profiles IS
  'Includes Paddle trialing and past_due';
COMMENT ON CONSTRAINT profiles_b2b_subscription_status_check ON public.profiles IS
  'Includes paused for Agency pause writes';
COMMENT ON CONSTRAINT pending_upgrades_plan_check ON public.pending_upgrades IS
  'Guest checkout plans written by the Paddle webhook';
