-- Database-side guard. It is the FIRST file of every statement that writes to the rehearsal clone:
--   psql -v ON_ERROR_STOP=1 --single-transaction -v clone_ref=<ref> -f write-guard.sql -f production-bundle.sql
-- It changes nothing. It raises (and, with ON_ERROR_STOP, aborts everything after it) unless the connected database
-- carries the marker written by clone-marker.sql for exactly this project ref. Production has no such marker.
SELECT set_config('sov.expected_ref', :'clone_ref', true);

DO $$
BEGIN
  IF to_regclass('sov_rehearsal.clone_marker') IS NULL THEN
    RAISE EXCEPTION 'REHEARSAL GUARD: this database has no sov_rehearsal.clone_marker. It is not a marked rehearsal clone. Nothing was changed.'
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM sov_rehearsal.clone_marker WHERE project_ref = current_setting('sov.expected_ref')) THEN
    RAISE EXCEPTION 'REHEARSAL GUARD: the clone marker does not match project ref %. Nothing was changed.', current_setting('sov.expected_ref')
      USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM sov_rehearsal.clone_marker) <> 1 THEN
    RAISE EXCEPTION 'REHEARSAL GUARD: the clone marker is ambiguous (more than one row). Nothing was changed.'
      USING ERRCODE = 'P0001';
  END IF;
END $$;
