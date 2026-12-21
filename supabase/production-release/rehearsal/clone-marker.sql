-- ONE-TIME WRITE, CLONE ONLY. Marks the database you are connected to as "the rehearsal clone <ref>".
-- It creates a separate schema (sov_rehearsal) with one row. It touches no application table, no policy, no data.
-- The migration steps then refuse to run on any database that has no matching marker (see write-guard.sql), so a
-- connection string that accidentally points at Production or at the Sandbox cannot receive the migrations.
--
-- Run it only after the identity checks in RUNBOOK 4 passed:
--   rehearsal.ps1 -Step MarkClone -CloneRef <ref> -ConfirmWrite <ref>
-- Requires: psql variable clone_ref (set by rehearsal.ps1 with -v clone_ref=...).
CREATE SCHEMA IF NOT EXISTS sov_rehearsal;
CREATE TABLE IF NOT EXISTS sov_rehearsal.clone_marker (
  project_ref text PRIMARY KEY,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  note        text NOT NULL DEFAULT 'rehearsal clone of Production; migrations S0-S14 + H2 may run here'
);
REVOKE ALL ON SCHEMA sov_rehearsal FROM PUBLIC, anon, authenticated;
REVOKE ALL ON sov_rehearsal.clone_marker FROM PUBLIC, anon, authenticated;
INSERT INTO sov_rehearsal.clone_marker (project_ref) VALUES (:'clone_ref') ON CONFLICT (project_ref) DO NOTHING;
SELECT project_ref, marked_at FROM sov_rehearsal.clone_marker ORDER BY marked_at;
