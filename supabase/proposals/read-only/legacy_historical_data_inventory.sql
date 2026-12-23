-- READ-ONLY INVENTORY of historical rows written by the earlier candidate-ranking product.
-- Prepared 2026-12-22. NOT executed against Production by the agent that wrote it. Tested only on an isolated PostgreSQL 17
-- with synthetic fixtures (supabase/migration-drafts/isolated-db/historical-inventory-test.mjs).
--
-- Safe to run in the Supabase SQL editor (single SELECT, no writes, no function created). It returns COUNTS ONLY: no name,
-- e-mail, CV text, score value, passcode or embedding is selected or returned.
-- A table that does not exist in the database is reported as NULL (to_regclass guard); a missing column would raise an error:
-- delete that metric line and re-run.
--
-- Columns: section, metric, value, app_reads_it (what the current application does with that data, from the code in this repo).
WITH m(section, metric, tbl, sql_text, app_reads_it) AS (
  VALUES
  -- batch_evaluations: stored score / rank / recommendation per document of a batch
  ('batch_evaluations', 'rows',                                     'public.batch_evaluations', 'SELECT count(*) AS c FROM public.batch_evaluations', 'No. No screen, API route or edge function reads this table.'),
  ('batch_evaluations', 'rows with overall_score',                  'public.batch_evaluations', 'SELECT count(*) AS c FROM public.batch_evaluations WHERE overall_score IS NOT NULL', 'No'),
  ('batch_evaluations', 'rows with rank_position > 0',              'public.batch_evaluations', 'SELECT count(*) AS c FROM public.batch_evaluations WHERE rank_position > 0', 'No'),
  ('batch_evaluations', 'rows with recommendation',                 'public.batch_evaluations', 'SELECT count(*) AS c FROM public.batch_evaluations WHERE recommendation IS NOT NULL', 'No'),
  ('batch_evaluations', 'distinct batches',                         'public.batch_evaluations', 'SELECT count(DISTINCT batch_id) AS c FROM public.batch_evaluations', 'No'),
  ('batch_evaluations', 'distinct owners (batch uploader)',         'public.batch_evaluations', 'SELECT count(DISTINCT bu.user_id) AS c FROM public.batch_evaluations be JOIN public.batch_uploads bu ON bu.id = be.batch_id', 'No'),
  -- client_decisions: approve / reject recorded by a share-link visitor
  ('client_decisions', 'rows',                                      'public.client_decisions', 'SELECT count(*) AS c FROM public.client_decisions', 'No (the share page no longer loads or shows them).'),
  ('client_decisions', 'APPROVED',                                  'public.client_decisions', $q$SELECT count(*) AS c FROM public.client_decisions WHERE status = 'APPROVED'$q$, 'No'),
  ('client_decisions', 'REJECTED',                                  'public.client_decisions', $q$SELECT count(*) AS c FROM public.client_decisions WHERE status = 'REJECTED'$q$, 'No'),
  ('client_decisions', 'rows with free-text feedback about a person','public.client_decisions', $q$SELECT count(*) AS c FROM public.client_decisions WHERE coalesce(feedback, '') <> ''$q$, 'No'),
  ('client_decisions', 'distinct share links',                      'public.client_decisions', 'SELECT count(DISTINCT share_id) AS c FROM public.client_decisions', 'No'),
  -- batch_candidates: extracted fields plus a raw_data blob that older versions filled with source text and verdicts
  ('batch_candidates', 'rows',                                      'public.batch_candidates', 'SELECT count(*) AS c FROM public.batch_candidates', 'Yes: shown as a document in its batch.'),
  ('batch_candidates', 'raw_data holds an evidence_report',         'public.batch_candidates', $q$SELECT count(*) AS c FROM public.batch_candidates WHERE raw_data ? 'evidence_report'$q$, 'Yes (this is the only key the app reads).'),
  ('batch_candidates', 'raw_data holds stored source text (rawContent)', 'public.batch_candidates', $q$SELECT count(*) AS c FROM public.batch_candidates WHERE raw_data ? 'rawContent'$q$, 'No (ignored; not sent to share-link visitors after the retirement proposal).'),
  ('batch_candidates', 'raw_data holds a legacy verdict / score key', 'public.batch_candidates', $q$SELECT count(*) AS c FROM public.batch_candidates WHERE raw_data ?| ARRAY['hiring_verdict','overall_score','rank_position','recommendation','statistical_percentile']$q$, 'No (stripped on read by evidenceReport.ts).'),
  -- share_links
  ('share_links', 'rows',                                           'public.share_links', 'SELECT count(*) AS c FROM public.share_links', 'Yes'),
  ('share_links', 'active',                                         'public.share_links', 'SELECT count(*) AS c FROM public.share_links WHERE is_active IS TRUE', 'Yes'),
  ('share_links', 'with a passcode still stored in plain text',     'public.share_links', $q$SELECT count(*) AS c FROM public.share_links WHERE coalesce(passcode, '') <> ''$q$, 'Compared by get_share_portal; fixed by the share-link security proposal.'),
  -- candidate_evaluations: the older org-level evaluation table
  ('candidate_evaluations', 'rows',                                 'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations', 'Yes: document reports (evidence_report lives in ai_analysis).'),
  ('candidate_evaluations', 'rows with match_score_percentage',     'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations WHERE match_score_percentage IS NOT NULL', 'No (current code writes NULL; the report reader ignores it).'),
  ('candidate_evaluations', 'rows with confidence_score',           'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations WHERE confidence_score IS NOT NULL', 'No'),
  ('candidate_evaluations', 'rows with statistical_metrics',        'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations WHERE statistical_metrics IS NOT NULL', 'No'),
  ('candidate_evaluations', 'ai_analysis holds a legacy hiring_verdict', 'public.candidate_evaluations', $q$SELECT count(*) AS c FROM public.candidate_evaluations WHERE ai_analysis ? 'hiring_verdict'$q$, 'No (stripped on read).'),
  ('candidate_evaluations', 'ai_analysis holds a statistical_percentile', 'public.candidate_evaluations', $q$SELECT count(*) AS c FROM public.candidate_evaluations WHERE ai_analysis ? 'statistical_percentile'$q$, 'No (stripped on read).'),
  ('candidate_evaluations', 'rows with stored CV text (cv_text_extracted)', 'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations WHERE cv_text_extracted IS NOT NULL', 'No: the report page does not display it.'),
  ('candidate_evaluations', 'rows pointing to an original file (cv_storage_path)', 'public.candidate_evaluations', 'SELECT count(*) AS c FROM public.candidate_evaluations WHERE cv_storage_path IS NOT NULL', 'Yes: deleted together with the row by the delete action.'),
  ('candidate_evaluations', 'rows with a stored embedding',         'public.candidate_evaluations', $q$SELECT count(*) AS c FROM public.candidate_evaluations ce WHERE to_jsonb(ce) -> 'embedding' IS NOT NULL AND to_jsonb(ce) -> 'embedding' <> 'null'::jsonb$q$, 'No: only search_talent_pool read it, and no browser role can call that after the retirement proposal.'),
  ('candidate_evaluations', 'distinct organizations',               'public.candidate_evaluations', 'SELECT count(DISTINCT organization_id) AS c FROM public.candidate_evaluations', 'Yes'),
  -- talent_pool_profiles
  ('talent_pool_profiles', 'rows',                                  'public.talent_pool_profiles', 'SELECT count(*) AS c FROM public.talent_pool_profiles', 'No (the talent pool pages are retired).'),
  ('talent_pool_profiles', 'distinct organizations',                'public.talent_pool_profiles', 'SELECT count(DISTINCT org_id) AS c FROM public.talent_pool_profiles', 'No'),
  -- stored originals
  ('storage', 'files in bucket organization-cvs',                   'storage.objects', $q$SELECT count(*) AS c FROM storage.objects WHERE bucket_id = 'organization-cvs'$q$, 'Yes: removed by the delete action.')
)
SELECT section,
       metric,
       CASE WHEN to_regclass(tbl) IS NULL THEN NULL
            ELSE ((xpath('/row/c/text()', query_to_xml(sql_text, false, true, '')))[1])::text::bigint
       END AS value,
       app_reads_it
FROM m
ORDER BY section, metric;
