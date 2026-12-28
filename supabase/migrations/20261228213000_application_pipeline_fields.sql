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

CREATE TABLE IF NOT EXISTS public.writing_profiles (
  user_id uuid PRIMARY KEY,
  voice_mode text NOT NULL DEFAULT 'professional_concise',
  notes text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.writing_profiles ENABLE ROW LEVEL SECURITY;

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
