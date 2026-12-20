-- Replay compatibility for 20261029_appsumo_tier_feature_gates.sql and 20261030_appsumo_code_tier_level.sql.
--
-- Why this file exists: those two migrations read and write appsumo_codes columns (redeemed_by, tier, tier_level,
-- user_id, ...) that were only ever created by the hand-run script appsumo_setup.sql, which has no timestamp and is
-- therefore skipped by `supabase db reset` / `supabase db push`. A clean replay of the history failed at 20261029.
-- This migration carries the same column additions as a normal, ordered migration (it sorts before 20261029).
--
-- Safe on every project: it only ADDs columns that are missing and does nothing when the table does not exist.
-- It changes no row, drops nothing, and adds no function. A project where appsumo_setup.sql was already run
-- (Production, Sandbox) is unchanged by it. AppSumo is discontinued; later migrations close every redemption path.

DO $$
BEGIN
  IF to_regclass('public.appsumo_codes') IS NOT NULL THEN
    ALTER TABLE public.appsumo_codes
      ADD COLUMN IF NOT EXISTS tier text,
      ADD COLUMN IF NOT EXISTS is_redeemed boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS redeemed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS redeemed_at timestamptz,
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS redeemed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS tier_level integer;
  END IF;

  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS tier text,
      ADD COLUMN IF NOT EXISTS b2b_access boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS apply_queue_access boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS b2b_features_enabled boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS appsumo_plan text,
      ADD COLUMN IF NOT EXISTS appsumo_tier integer,
      ADD COLUMN IF NOT EXISTS appsumo_codes_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS byok_unlocked boolean NOT NULL DEFAULT false;
  END IF;
END $$;
