-- LOCAL REVIEW ONLY. Do not apply to Production without explicit owner approval.
-- Extends applications with user-managed pipeline fields. Status remains text so
-- existing rows (applied/awaiting/interview/won/lost) stay valid.

ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS opportunity_id text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS saved_at timestamptz,
  ADD COLUMN IF NOT EXISTS prepared_at timestamptz,
  ADD COLUMN IF NOT EXISTS applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS follow_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS follow_up_done boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS cv_snapshot text,
  ADD COLUMN IF NOT EXISTS proposal_snapshot text,
  ADD COLUMN IF NOT EXISTS cover_letter_snapshot text,
  ADD COLUMN IF NOT EXISTS user_feedback text;

CREATE INDEX IF NOT EXISTS idx_applications_user_status
  ON public.applications (user_id, status);

CREATE INDEX IF NOT EXISTS idx_applications_user_follow_up
  ON public.applications (user_id, follow_up_at);

-- Prevent duplicate applications for the same user and listing URL.
-- Distinct roles keep distinct URLs and remain separate.
-- If Production already contains duplicate (user_id, canonical URL) rows, the owner
-- must resolve those rows before this unique index can be applied. Do not delete
-- customer records automatically.
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_user_canonical_job_url
  ON public.applications (
    user_id,
    lower(regexp_replace(regexp_replace(btrim(job_url), '[?#].*$', ''), '/+$', ''))
  )
  WHERE job_url IS NOT NULL AND btrim(job_url) <> '';

CREATE TABLE IF NOT EXISTS public.writing_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  voice_mode text NOT NULL DEFAULT 'professional_concise',
  notes text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.writing_profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.writing_profiles FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.writing_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.writing_profiles TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'writing_profiles' AND policyname = 'Users manage own writing profile'
  ) THEN
    CREATE POLICY "Users manage own writing profile"
      ON public.writing_profiles
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

ALTER TABLE public.writing_profiles
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS sample_text text DEFAULT '',
  ADD COLUMN IF NOT EXISTS dimensions jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.candidate_evaluations
  ADD COLUMN IF NOT EXISTS reviewer_notes text DEFAULT '',
  ADD COLUMN IF NOT EXISTS review_status text DEFAULT 'unreviewed';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'candidate_evaluations_review_status_check'
  ) THEN
    ALTER TABLE public.candidate_evaluations
      ADD CONSTRAINT candidate_evaluations_review_status_check
      CHECK (review_status IS NULL OR review_status IN ('unreviewed', 'needs_review', 'reviewed'));
  END IF;
END $$;

-- Rollback: drop the unique index and the added columns only after exporting any
-- structured follow-up dates. Dropping writing_profiles removes account samples.
-- Existing application rows stay valid because status remains text and new
-- columns are nullable or defaulted.
