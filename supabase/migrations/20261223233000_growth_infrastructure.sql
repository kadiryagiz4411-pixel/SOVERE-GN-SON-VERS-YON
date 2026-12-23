-- Additive growth infrastructure. Safe to review and apply later.
-- Does not alter billing tables, remaining_credits, profiles, or historical referral/affiliate tables.
-- Does not backfill customer records.
-- NOT APPLIED by this change set. Apply only after review, first on an isolated database.
-- Explicit GRANTs are required: from 2026-10-30 new public tables are not exposed to the Data API by default.

CREATE TABLE IF NOT EXISTS public.growth_shared_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id text NOT NULL UNIQUE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'revoked')),
  payload jsonb NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT growth_shared_reports_public_id_format CHECK (public_id ~ '^svr_[A-Za-z0-9_-]{22}$')
);

CREATE INDEX IF NOT EXISTS growth_shared_reports_owner_idx ON public.growth_shared_reports (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS growth_shared_reports_public_idx ON public.growth_shared_reports (public_id) WHERE status = 'published';

CREATE TABLE IF NOT EXISTS public.growth_invite_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT growth_invite_codes_format CHECK (code ~ '^[A-HJ-NP-Z2-9]{12}$')
);

CREATE TABLE IF NOT EXISTS public.growth_invite_attributions (
  referred_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code text NOT NULL,
  status text NOT NULL CHECK (status IN ('qualified', 'rejected')),
  qualifying_event text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT growth_invite_no_self CHECK (referred_user_id <> referrer_user_id)
);

CREATE INDEX IF NOT EXISTS growth_invite_attributions_referrer_idx ON public.growth_invite_attributions (referrer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.growth_invite_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  qualifying_event text NOT NULL,
  eligible boolean NOT NULL DEFAULT false,
  granted boolean NOT NULL DEFAULT false CHECK (granted = false),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (referred_user_id, qualifying_event)
);

CREATE TABLE IF NOT EXISTS public.growth_events (
  event_id uuid PRIMARY KEY,
  schema_version integer NOT NULL CHECK (schema_version = 1),
  name text NOT NULL,
  occurred_at timestamptz NOT NULL,
  anonymous_id text,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  props jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS growth_events_name_idx ON public.growth_events (name, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.growth_b2b_pilot_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization text NOT NULL,
  contact_email text NOT NULL,
  role text,
  notes text,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'reviewing', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.growth_email_outbox (
  idempotency_key text PRIMARY KEY,
  template text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.growth_shared_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_invite_attributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_invite_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_b2b_pilot_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.growth_email_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.growth_shared_reports FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_invite_codes FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_invite_attributions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_invite_rewards FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_b2b_pilot_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.growth_email_outbox FROM PUBLIC, anon, authenticated;

-- The Vercel growth API uses the service role. Browser roles get no table access.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_shared_reports TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_invite_codes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_invite_attributions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_invite_rewards TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_b2b_pilot_requests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.growth_email_outbox TO service_role;

DROP POLICY IF EXISTS growth_shared_reports_owner_read ON public.growth_shared_reports;
DROP POLICY IF EXISTS growth_invite_codes_owner_read ON public.growth_invite_codes;
DROP POLICY IF EXISTS growth_invite_attributions_referrer_read ON public.growth_invite_attributions;
DROP POLICY IF EXISTS growth_invite_rewards_referrer_read ON public.growth_invite_rewards;

-- No anon or authenticated policies: public reads and owner reads go through the server.
-- growth_events, pilot requests, invite attributions, rewards and the email outbox stay server-only.
-- Attribution rows are not readable by the referrer, so another user's id is not exposed through the Data API.
