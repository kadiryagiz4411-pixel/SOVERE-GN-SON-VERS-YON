-- =============================================================================
-- S0  Production baseline catch-up
--
-- NOT APPLIED to any database. Rehearse on a Production clone first
-- (supabase/production-release/README.md).
--
-- Why this exists
--   Production was provisioned from an older baseline than the Sandbox. The S1-S13 bundle was
--   written against the Sandbox schema, so a static analysis of the bundle against the repo's
--   original migrations found objects that S1-S13 read or alter but that Production does not
--   necessarily have. This step runs FIRST and brings Production up to exactly the baseline S1-S13
--   assume. It does not change what S1-S13 do, and S1-S13 stay byte-for-byte unchanged.
--
-- Safety properties (all are asserted by tests/migration-baseline.test.mjs)
--   * Idempotent and additive: ADD COLUMN IF NOT EXISTS, CREATE TABLE only when the relation is
--     missing, CREATE OR REPLACE only for functions that are missing. Re-running is a no-op.
--   * No DELETE, no TRUNCATE, no DROP of any table/column/function. The only DROP statements are
--     DROP POLICY IF EXISTS / DROP TRIGGER IF EXISTS for policies and triggers this file recreates.
--   * No data rewrite. UPDATE statements: none. Columns added with a NOT NULL DEFAULT give EXISTING
--     rows that default (PostgreSQL does this without rewriting user-set values); that only happens
--     for a column Production does not have yet, and the defaults are the original baseline defaults.
--   * No anonymous-open access. Every policy created here is TO authenticated and owner-scoped
--     (auth.uid()) or admin-only; no policy names anon/public. The anonymous share-portal RPCs are
--     created by S11, which is unchanged.
--   * Fails fast. If a baseline object that cannot be safely recreated here (B2B / organisation
--     tables, has_role, pgvector) is missing, or existing data would violate a CHECK constraint S3
--     adds, this step aborts the whole single-transaction bundle BEFORE anything else changed, with
--     names and counts only (no row data).
--
-- Dependencies satisfied for later steps
--   S1  credit_transactions, pending_pass_grants, billing_events, pending_upgrades, trial_claims,
--       profiles billing columns, has_role
--   S3  profiles.b2b_subscription_status and friends exist; existing data pre-checked against the
--       CHECK sets S3 installs (see section 7)
--   S6/S7/S8  profiles.remaining_credits / credits_remaining / credits_balance, appsumo_monthly_quota
--   S9  profiles.trial_ends_at / is_trial_active / has_used_trial, organisation + B2B tables
--       (asserted), pgvector (asserted), expire_stale_b2b_trials(), purge_expired_job_cache()
--   S10 profiles.paddle_customer_id, paddle_subscription_id, byok_unlocked, is_account_paused,
--       subscription_status
--   S11 proposals.share_token, share_links, client_decisions, batch_uploads, batch_candidates,
--       batch_evaluations
--   S12 profiles.appsumo_tier / appsumo_plan
-- =============================================================================


-- ── 1. Fail-fast assertions: baseline objects this step must NOT invent ─────────
-- Reports object NAMES only.
DO $$
DECLARE
  missing text[] := ARRAY[]::text[];
  rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY[
    'profiles', 'proposals',
    'organizations', 'b2b_credit_ledger', 'b2b_credit_transactions',
    'job_postings', 'candidate_evaluations', 'application_outcomes'
  ] LOOP
    IF to_regclass('public.' || rel) IS NULL THEN
      missing := missing || ('table public.' || rel);
    END IF;
  END LOOP;

  IF to_regprocedure('public.has_role(uuid, public.app_role)') IS NULL THEN
    missing := array_append(missing, 'function public.has_role(uuid, app_role)');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    missing := array_append(missing, 'extension vector (pgvector)');
  END IF;

  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION
      'S0_BASELINE_MISSING: Production lacks baseline objects that S1-S13 depend on and that S0 will not invent: %. '
      'Apply the reviewed repo baseline migrations that create them (supabase/migrations: freemium/B2B 20260809*, '
      '20260814*, role/has_role 20260111*), then re-run the bundle.',
      array_to_string(missing, ', ');
  END IF;
END $$;


-- ── 2. profiles: every column S1-S13 read or write ──────────────────────────────
-- Definitions are the original baseline ones (supabase/migrations/20260401..., 20260818..., 20260916...,
-- 20261216_paddle_billing_columns.sql, 202611140001...). CHECK constraints are intentionally NOT added
-- here: S3 installs the final, reviewed CHECK set for plan_type / subscription_tier /
-- subscription_status / b2b_subscription_status.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS credits_balance           integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS billing_period            text,
  ADD COLUMN IF NOT EXISTS monthly_credit_limit      integer     NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS remaining_credits         integer     NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS credit_reset_date         timestamptz DEFAULT (now() + interval '30 days'),
  ADD COLUMN IF NOT EXISTS credits_remaining         integer,
  ADD COLUMN IF NOT EXISTS credits_reset_at          timestamptz,
  ADD COLUMN IF NOT EXISTS plan_type                 text        NOT NULL DEFAULT 'FREE',
  ADD COLUMN IF NOT EXISTS subscription_tier         text        NOT NULL DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS subscription_status       text        NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS subscription_paused_at    timestamptz,
  ADD COLUMN IF NOT EXISTS subscription_pause_until  timestamptz,
  ADD COLUMN IF NOT EXISTS is_account_paused         boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS appsumo_tier              integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS appsumo_plan              text        NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS appsumo_codes_count       integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS byok_unlocked             boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS custom_openai_key         text,
  ADD COLUMN IF NOT EXISTS encrypted_openai_key      text,
  ADD COLUMN IF NOT EXISTS trial_started_at          timestamptz,
  ADD COLUMN IF NOT EXISTS trial_claimed             boolean              DEFAULT false,
  ADD COLUMN IF NOT EXISTS trial_ends_at             timestamptz,
  ADD COLUMN IF NOT EXISTS is_trial_active           boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_used_trial            boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS b2b_subscription_status   text        NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS free_proposals_left       integer     NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS free_cvs_left             integer     NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS single_pass_credits       integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paddle_customer_id        text,
  ADD COLUMN IF NOT EXISTS paddle_subscription_id    text,
  ADD COLUMN IF NOT EXISTS paddle_transaction_id     text,
  ADD COLUMN IF NOT EXISTS org_id                    uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS org_role                  text        NOT NULL DEFAULT 'user'
                                                      CHECK (org_role IN ('user', 'org_admin', 'super_admin'));

-- proposals.share_token (S11 get_shared_proposal reads it). Original: TEXT UNIQUE.
ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS share_token text;
CREATE UNIQUE INDEX IF NOT EXISTS proposals_share_token_baseline_uidx
  ON public.proposals (share_token) WHERE share_token IS NOT NULL;


-- ── 3. Helper functions created only when missing ───────────────────────────────
DO $$
BEGIN
  IF to_regprocedure('public.set_updated_at()') IS NULL THEN
    EXECUTE $f$
      CREATE FUNCTION public.set_updated_at()
      RETURNS trigger LANGUAGE plpgsql AS $b$
      BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
      $b$
    $f$;
  END IF;

  -- Pure lookup used by the credit reset functions in S5-S8 (original: 202610220001).
  IF to_regprocedure('public.appsumo_monthly_quota(integer, text)') IS NULL THEN
    EXECUTE $f$
      CREATE FUNCTION public.appsumo_monthly_quota(p_tier integer, p_plan text)
      RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $b$
      DECLARE
        v_plan text := lower(coalesce(p_plan, ''));
      BEGIN
        IF coalesce(p_tier, 0) >= 3
           OR v_plan IN ('tier_3', 'tier3', 'appsumo_tier3', 'appsumo_b2b', 'b2b_tier') THEN
          RETURN 1000;
        END IF;
        IF coalesce(p_tier, 0) >= 2
           OR v_plan IN ('tier_2', 'tier2', 'appsumo_tier2') THEN
          RETURN 200;
        END IF;
        IF coalesce(p_tier, 0) >= 1
           OR v_plan IN ('tier_1', 'tier1', 'appsumo_tier1') THEN
          RETURN 50;
        END IF;
        RETURN 0;
      END;
      $b$
    $f$;
  END IF;
END $$;


-- ── 4. Billing / credit tables (S1, S4, S10) created only when missing ──────────
-- When a table already exists nothing is touched. When S0 creates one, RLS is enabled and the only
-- client-facing policies are owner-scoped reads; all writes go through the service role / SECURITY
-- DEFINER RPCs (the original "users may insert their own ledger row" policy is deliberately NOT
-- recreated: it would let a user forge ledger entries).
DO $$
BEGIN
  IF to_regclass('public.pending_upgrades') IS NULL THEN
    CREATE TABLE public.pending_upgrades (
      id           uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      email        text NOT NULL,
      plan         text NOT NULL CHECK (plan IN ('pro', 'elite')),
      sale_id      text,
      gumroad_data jsonb,
      processed    boolean DEFAULT false,
      created_at   timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz
    );
    CREATE INDEX idx_pending_upgrades_email     ON public.pending_upgrades (email);
    CREATE INDEX idx_pending_upgrades_processed ON public.pending_upgrades (processed);
    ALTER TABLE public.pending_upgrades ENABLE ROW LEVEL SECURITY;
    -- Backend-only: no client policy.
  END IF;

  IF to_regclass('public.credit_transactions') IS NULL THEN
    CREATE TABLE public.credit_transactions (
      id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id          uuid NOT NULL,
      amount           integer NOT NULL,
      balance_after    integer NOT NULL,
      transaction_type text NOT NULL,
      reference_type   text,
      reference_id     text,
      description      text,
      created_at       timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE public.credit_transactions ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Users can view their own credit transactions"
      ON public.credit_transactions FOR SELECT TO authenticated
      USING (auth.uid() = user_id);
    CREATE POLICY "Admins can view all credit transactions"
      ON public.credit_transactions FOR SELECT TO authenticated
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;

  IF to_regclass('public.billing_events') IS NULL THEN
    CREATE TABLE public.billing_events (
      id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider   text NOT NULL,
      event_id   text NOT NULL,
      event_type text NOT NULL,
      user_id    uuid,
      email      text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (provider, event_id)
    );
    ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT ON public.billing_events TO service_role;
  END IF;

  IF to_regclass('public.pending_pass_grants') IS NULL THEN
    CREATE TABLE public.pending_pass_grants (
      id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email      text NOT NULL,
      event_id   text NOT NULL,
      provider   text NOT NULL,
      credits    integer NOT NULL DEFAULT 1,
      claimed_at timestamptz,
      claimed_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (provider, event_id)
    );
    CREATE INDEX pending_pass_grants_email_idx
      ON public.pending_pass_grants (lower(email)) WHERE claimed_at IS NULL;
    ALTER TABLE public.pending_pass_grants ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE ON public.pending_pass_grants TO service_role;
  END IF;

  IF to_regclass('public.trial_claims') IS NULL THEN
    CREATE TABLE public.trial_claims (
      id         uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      user_id    uuid NOT NULL,
      claimed_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    ALTER TABLE public.trial_claims ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Users can view their own trial claims"
      ON public.trial_claims FOR SELECT TO authenticated
      USING (auth.uid() = user_id);
    -- Claims are written by the SECURITY DEFINER trial RPCs, not directly by the browser.
  END IF;
END $$;


-- ── 5. Batch evaluation + live client share tables (S11) ────────────────────────
-- Original definitions: 20261007_batch_evaluations.sql and 20261010_sovereign_core.sql.
-- The original sovereign_core policies on share_links / client_decisions / batch_* were
-- anonymous-open (USING (true)); those are NOT recreated. Access is owner-only. Anonymous visitors
-- reach shared data exclusively through the passcode-checked SECURITY DEFINER RPCs that S11 creates.
CREATE TABLE IF NOT EXISTS public.batch_uploads (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name        text NOT NULL,
  file_type        text NOT NULL,
  total_candidates integer DEFAULT 0,
  status           text DEFAULT 'processing'
                   CHECK (status IN ('processing', 'parsing', 'evaluating', 'completed', 'failed')),
  job_context      text,
  error_message    text,
  created_at       timestamptz DEFAULT now(),
  updated_at       timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.batch_candidates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid REFERENCES public.batch_uploads(id) ON DELETE CASCADE,
  full_name        text NOT NULL DEFAULT 'Unknown Candidate',
  title            text,
  email            text,
  location         text,
  experience_years integer DEFAULT 0,
  photo_url        text,
  summary          text,
  skills           text[] DEFAULT '{}',
  education        text,
  work_history     jsonb DEFAULT '[]',
  raw_data         jsonb DEFAULT '{}',
  created_at       timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.batch_evaluations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id       uuid REFERENCES public.batch_candidates(id) ON DELETE CASCADE,
  batch_id           uuid REFERENCES public.batch_uploads(id) ON DELETE CASCADE,
  overall_score      integer CHECK (overall_score BETWEEN 0 AND 100),
  rank_position      integer NOT NULL DEFAULT 0,
  why_this_candidate text NOT NULL DEFAULT '',
  key_strengths      text[] DEFAULT '{}',
  missing_skills     text[] DEFAULT '{}',
  recommendation     text CHECK (recommendation IN ('Top Pick', 'Strong Fit', 'Moderate Fit', 'Not Recommended')),
  created_at         timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.share_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id   uuid REFERENCES public.batch_uploads(id) ON DELETE CASCADE,
  user_id    uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  share_code text UNIQUE NOT NULL,
  passcode   text,
  title      text,
  is_active  boolean DEFAULT true,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.client_decisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  share_id     uuid REFERENCES public.share_links(id) ON DELETE CASCADE,
  candidate_id uuid REFERENCES public.batch_candidates(id) ON DELETE CASCADE,
  status       text CHECK (status IN ('APPROVED', 'REJECTED', 'PENDING')) DEFAULT 'PENDING',
  feedback     text,
  updated_at   timestamptz DEFAULT now(),
  UNIQUE (share_id, candidate_id)
);

CREATE INDEX IF NOT EXISTS idx_batch_uploads_user_id   ON public.batch_uploads (user_id);
CREATE INDEX IF NOT EXISTS idx_batch_candidates_batch  ON public.batch_candidates (batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_evaluations_batch ON public.batch_evaluations (batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_evaluations_cand  ON public.batch_evaluations (candidate_id);
CREATE INDEX IF NOT EXISTS idx_share_links_user_id     ON public.share_links (user_id);
CREATE INDEX IF NOT EXISTS idx_client_decisions_share  ON public.client_decisions (share_id);

ALTER TABLE public.batch_uploads     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_candidates  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batch_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.share_links       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_decisions  ENABLE ROW LEVEL SECURITY;

-- Owner-only policies. USING + WITH CHECK, so an owner cannot write a row that points at someone else's batch.
DROP POLICY IF EXISTS "Users access own batch uploads" ON public.batch_uploads;
CREATE POLICY "Users access own batch uploads"
  ON public.batch_uploads FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users access own batch candidates" ON public.batch_candidates;
CREATE POLICY "Users access own batch candidates"
  ON public.batch_candidates FOR ALL TO authenticated
  USING (batch_id IN (SELECT id FROM public.batch_uploads WHERE user_id = auth.uid()))
  WITH CHECK (batch_id IN (SELECT id FROM public.batch_uploads WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "Users access own batch evaluations" ON public.batch_evaluations;
CREATE POLICY "Users access own batch evaluations"
  ON public.batch_evaluations FOR ALL TO authenticated
  USING (batch_id IN (SELECT id FROM public.batch_uploads WHERE user_id = auth.uid()))
  WITH CHECK (batch_id IN (SELECT id FROM public.batch_uploads WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "Users manage own share links" ON public.share_links;
CREATE POLICY "Users manage own share links"
  ON public.share_links FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- client_decisions: the owner-read policy ("Owners read client decisions") is created by S11 against this
-- table. Decisions are written only through submit_client_decision (S11); no direct client write policy.

DROP TRIGGER IF EXISTS trg_batch_uploads_updated_at ON public.batch_uploads;
CREATE TRIGGER trg_batch_uploads_updated_at
  BEFORE UPDATE ON public.batch_uploads
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Anonymous visitors never touch these tables directly: RLS is on and no policy above (or in S11) names anon,
-- so an anonymous SELECT returns zero rows. (Table privileges are deliberately left as Supabase set them, so
-- postcheck.sql's "anon sees no ..." behavioural check keeps returning 0 rows instead of a permission error.)


-- ── 6. Job cache + B2B trial expiry: objects S9 grants / revokes on ──────────────
-- S9 runs GRANT/REVOKE ... ON FUNCTION expire_stale_b2b_trials() and purge_expired_job_cache(), which
-- raise "function does not exist" when the function is missing. Create them only if missing, with the
-- original bodies (20260818_appsumo_credits.sql, 202610280003_fix_trial_columns_and_b2b_functions.sql).
-- job_analysis_cache keeps the original authenticated-only read; it is not readable by anon.
DO $$
BEGIN
  IF to_regclass('public.job_analysis_cache') IS NULL THEN
    CREATE TABLE public.job_analysis_cache (
      id            uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
      content_hash  text NOT NULL UNIQUE,
      job_url       text DEFAULT NULL,
      raw_snippet   text NOT NULL,
      stage1_result jsonb NOT NULL,
      model_used    text NOT NULL DEFAULT 'gpt-4o-mini',
      tokens_used   integer DEFAULT NULL,
      hit_count     integer NOT NULL DEFAULT 1,
      created_at    timestamptz NOT NULL DEFAULT now(),
      expires_at    timestamptz NOT NULL DEFAULT (now() + INTERVAL '7 days')
    );
    ALTER TABLE public.job_analysis_cache ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Authenticated users can read cache"
      ON public.job_analysis_cache FOR SELECT TO authenticated USING (true);
    CREATE INDEX idx_job_cache_expires ON public.job_analysis_cache (expires_at);
  END IF;

  IF to_regprocedure('public.purge_expired_job_cache()') IS NULL THEN
    EXECUTE $f$
      CREATE FUNCTION public.purge_expired_job_cache()
      RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $b$
        DELETE FROM public.job_analysis_cache WHERE expires_at < now();
      $b$
    $f$;
  END IF;

  IF to_regprocedure('public.expire_stale_b2b_trials()') IS NULL THEN
    EXECUTE $f$
      CREATE FUNCTION public.expire_stale_b2b_trials()
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $b$
      BEGIN
        UPDATE public.profiles
        SET
          is_trial_active = false,
          b2b_subscription_status = CASE
            WHEN b2b_subscription_status = 'active'   THEN 'active'
            WHEN b2b_subscription_status = 'past_due' THEN 'past_due'
            ELSE 'canceled'
          END,
          updated_at = now()
        WHERE is_trial_active = true
          AND trial_ends_at IS NOT NULL
          AND trial_ends_at < now()
          AND COALESCE(b2b_subscription_status, 'none') <> 'active';
      END;
      $b$
    $f$;
  END IF;
END $$;


-- ── 7. S3 data pre-check (read-only; never rewrites data) ───────────────────────
-- S3 replaces five CHECK constraints with the sets below. If any existing row holds a value outside
-- its set, ADD CONSTRAINT in S3 would fail mid-bundle. Detect that here, before anything else, and
-- abort the whole transaction with value + row COUNT (plan/status labels only, no user data).
-- Fix by reviewing the rows with supabase/production-release/s3-constraint-diagnostics.sql and
-- deciding explicitly; this migration never deletes or rewrites them.
DO $$
DECLARE
  r record;
  report text := '';
BEGIN
  FOR r IN
    SELECT 'profiles.plan_type' AS col, plan_type AS val, count(*) AS n
      FROM public.profiles
     WHERE plan_type IS NOT NULL
       AND plan_type NOT IN ('FREE', 'PRO_MONTHLY', 'B2B_ENTERPRISE', 'free', 'single_pass', 'standard', 'pro', 'elite')
     GROUP BY plan_type
    UNION ALL
    SELECT 'profiles.subscription_tier', subscription_tier, count(*)
      FROM public.profiles
     WHERE subscription_tier IS NOT NULL
       AND subscription_tier NOT IN ('free', 'appsumo_tier1', 'appsumo_tier2', 'appsumo_b2b', 'pro_monthly',
                                     'enterprise', 'standard', 'pro', 'elite')
     GROUP BY subscription_tier
    UNION ALL
    SELECT 'profiles.subscription_status', subscription_status, count(*)
      FROM public.profiles
     WHERE subscription_status IS NOT NULL
       AND subscription_status NOT IN ('active', 'paused', 'canceled', 'trialing', 'past_due')
     GROUP BY subscription_status
    UNION ALL
    SELECT 'profiles.b2b_subscription_status', b2b_subscription_status, count(*)
      FROM public.profiles
     WHERE b2b_subscription_status IS NOT NULL
       AND b2b_subscription_status NOT IN ('none', 'trialing', 'active', 'past_due', 'paused', 'canceled')
     GROUP BY b2b_subscription_status
    UNION ALL
    SELECT 'pending_upgrades.plan', plan, count(*)
      FROM public.pending_upgrades
     WHERE plan IS NOT NULL
       AND plan NOT IN ('pro', 'elite', 'single_pass', 'standard', 'B2B_ENTERPRISE')
     GROUP BY plan
  LOOP
    report := report || format('%s = %L (%s rows); ', r.col, r.val, r.n);
  END LOOP;

  IF report <> '' THEN
    RAISE EXCEPTION
      'S0_S3_DATA_CONFLICT: existing values would violate the CHECK constraints S3 installs: %'
      'Nothing was changed. Review with supabase/production-release/s3-constraint-diagnostics.sql and decide explicitly.',
      report;
  END IF;
END $$;


-- ── 8. Baseline tables Production never received (found by the read-only schema check, 2026-12-21) ──
-- The application writes to these three tables (src/lib/memory/contextEngine.ts, src/lib/actions/workflowEngine.ts,
-- src/lib/ai/proposalEngine.ts). Production lacks them, so those features fail there today. Original definitions:
-- 20261007/20261009/20261010 migrations. The original policies on workflow_events (anonymous INSERT WITH CHECK (true))
-- and share_links reads are NOT recreated: access is owner-only, like section 5.
-- No data is read, changed or deleted. CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS only.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS b2b_features_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.sovereign_memory (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  company_name              text,
  industry                  text,
  tech_stack                text[] DEFAULT '{}',
  cultural_values           text[] DEFAULT '{}',
  ideal_candidate_persona   text,
  winning_proposal_patterns text[] DEFAULT '{}',
  brand_voice               text,
  calendly_url              text,
  webhook_url               text,
  created_at                timestamptz DEFAULT now(),
  updated_at                timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.workflow_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  share_id     uuid,
  candidate_id uuid,
  event_type   text NOT NULL,
  payload      jsonb DEFAULT '{}',
  created_at   timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.job_proposals (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id            uuid REFERENCES public.batch_uploads(id) ON DELETE CASCADE,
  user_id             uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  job_title           text NOT NULL,
  client_name         text,
  compatibility_score integer CHECK (compatibility_score BETWEEN 0 AND 100),
  rank_position       integer,
  why_apply_rationale text NOT NULL DEFAULT '',
  generated_proposal  text,
  auto_fill_payload   text,
  raw_data            jsonb DEFAULT '{}',
  created_at          timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sovereign_memory_user  ON public.sovereign_memory (user_id);
CREATE INDEX IF NOT EXISTS idx_workflow_events_user   ON public.workflow_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_events_share  ON public.workflow_events (share_id);
CREATE INDEX IF NOT EXISTS idx_job_proposals_batch    ON public.job_proposals (batch_id);
CREATE INDEX IF NOT EXISTS idx_job_proposals_user     ON public.job_proposals (user_id);

ALTER TABLE public.sovereign_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workflow_events  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_proposals    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own memory" ON public.sovereign_memory;
CREATE POLICY "Users manage own memory"
  ON public.sovereign_memory FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own workflow events" ON public.workflow_events;
CREATE POLICY "Users manage own workflow events"
  ON public.workflow_events FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own job proposals" ON public.job_proposals;
CREATE POLICY "Users manage own job proposals"
  ON public.job_proposals FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND (batch_id IS NULL OR batch_id IN (SELECT id FROM public.batch_uploads WHERE user_id = auth.uid())));

DROP TRIGGER IF EXISTS trg_sovereign_memory_updated_at ON public.sovereign_memory;
CREATE TRIGGER trg_sovereign_memory_updated_at
  BEFORE UPDATE ON public.sovereign_memory
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
