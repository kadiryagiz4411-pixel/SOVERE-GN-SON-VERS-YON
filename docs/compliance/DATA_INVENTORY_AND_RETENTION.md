# Data inventory, retention and deletion architecture

Prepared 2026-12-22 from the repository (code, migrations, the release bundle). **Not legal advice.** Nothing here invents a
retention period: where the owner has not decided one, the table says "owner decision" and the public Privacy Policy keeps
describing what the software really does. Items that depend on a processor's terms (OpenAI, Supabase, Vercel, Paddle) are
marked "confirm in the provider's current terms": they were not verified against live provider documents.

## 1. Inventory

Role key: **C** = Sovereign is controller; **P** = Sovereign is processor for the customer organization (Enterprise / Agency
uploads of other people's CVs: the customer decides purposes and means, see the DPA draft).

| # | Data | Whose | Where it lives | Created by | Role | Contains personal data | Removed by | Automatic expiry |
|---|---|---|---|---|---|---|---|---|
| 1 | Account: e-mail, name, auth identifiers, plan, credit balance | Customer | Supabase Auth + `profiles` | sign-up, billing webhooks | C | yes | manual request to the owner (no self-service account deletion) | none |
| 2 | Billing identifiers (customer, transaction, subscription ids) | Customer | `profiles` / billing tables; full records at Paddle | Paddle webhooks | C (Paddle is an independent controller for payment data) | yes | Paddle retains under its own obligations; local ids on request | none |
| 3 | Own CV text, analyses, CV drafts, proposals, applications, knowledge base | Customer (own data) | Supabase tables | the customer | C | yes | the customer deletes items; account deletion on request | none |
| 4 | Profile picture | Customer | Supabase storage bucket `avatars` | the customer | C | yes | the customer / on request | none |
| 5 | Original CV files of other people | Third parties | private bucket `organization-cvs`, path `<organization id>/<file>` | Enterprise bulk upload | P | yes (full CV) | **owner or HR manager** via the document delete action (file + row together) | none |
| 6 | Document report rows: extracted text of the CV, the evidence report, pointer to the file | Third parties | `candidate_evaluations` (`cv_text_extracted`, `ai_analysis`, `cv_storage_path`) | bulk upload + `b2b-evaluate-cv` | P | yes | same action as row 5; row policy: owner / hr_manager only | none |
| 7 | Legacy stored scores, percentile, verdict, vector embedding of a CV | Third parties | same table (`match_score_percentage`, `confidence_score`, `statistical_metrics`, `ai_analysis.hiring_verdict`, `embedding`) | earlier product versions | P | yes (derived data about people) | deleting the row removes them; **no screen shows or uses them**; inventory in section 4 | none |
| 8 | Multi-CV batch: per-person extracted details (name, e-mail, skills, work history, first 2,000 chars of source text) and report | Third parties | `batch_uploads`, `batch_candidates` (`raw_data`) | multi-CV analysis | P | yes | **the uploader** deletes the whole batch (cascade to candidates, evaluations, share links, decisions) | none |
| 9 | Legacy batch evaluations (score, rank, recommendation) and client decisions (approve / reject, feedback) | Third parties | `batch_evaluations`, `client_decisions` | earlier versions | P | yes | batch deletion (cascade); otherwise kept | none |
| 10 | Share links: code, optional passcode, title, active flag | Customer | `share_links` | the customer | C/P | link grants access to row 8 data | owner closes the link, or batch deletion | none (expiry column exists only in the proposal) |
| 11 | Share-link access attempts (SHA-256 digests of code and address, timestamp) | Visitors | `share_access_attempts` (**proposal only, not deployed**) | `share_portal_check` | C | pseudonymous only | opportunistic delete of rows older than 2 days (proposal) | 2 days (proposal) |
| 12 | Compliance / access log of document actions (ids and outcome codes, no names or text) | Customer staff | `compliance_audit_logs` and browser local copy | the app | C | staff user ids | no delete action for it in the app | none |
| 13 | Organization, members, roles, job requirements text | Customer | `organizations`, `organization_members`, `job_postings` | the customer | C/P | staff e-mail; requirements may mention roles | on request | none |
| 14 | Content sent to OpenAI for analysis (CV text, job text) | Customer / third parties | not stored by Sovereign beyond rows above; OpenAI processes it | each request | sub-processor | yes | OpenAI's retention: confirm in OpenAI's current API data-usage terms | per OpenAI |
| 15 | Hosting / request logs | everyone | Vercel and Supabase platform logs | every request | sub-processor | IP addresses | provider schedules: confirm in provider terms | per provider |
| 16 | Browser extension storage: session token, settings, one pending scan hand-off | Customer | `chrome.storage.local` | the extension | C | yes (token; scan text) | hand-off cleared after one read or 30 minutes; token on sign-out / uninstall | hand-off 30 min |
| 17 | Cookies / local storage: auth session, guest quota, language, cookie consent; Google Tag Manager / Ads only after consent | Visitors | browser | the site | C | yes | the visitor | per cookie |
| 18 | Backups of the database and storage | everyone | Supabase | provider | sub-processor | yes | provider schedule: confirm in Supabase terms / plan | per provider |

## 2. Retention and deletion architecture (what exists, what is proposed)

What the software does **today**
* No scheduled deletion job, no account-deletion routine, no `pg_cron` retention task. Public text says so
  (`RETENTION_BEHAVIOR` in `src/config/legal.ts`, Privacy section 9).
* Deleting one document (owner / HR manager): server-checked role in `organization_members`, lookup inside the caller's
  organization, original file removed, then the row; a missing file counts as already removed; a failed row delete clears the
  file pointer and tells the user to run it again. Logged as ids and outcome codes only. Tested with mocks
  (`tests/b2b-remediation.test.mjs`) and with row-level security on PostgreSQL 17
  (`supabase/migration-drafts/isolated-db/deletion-authorization-test.mjs`).
* Deleting a multi-CV batch (uploader only): one delete scoped to the uploader's user id; cascades to the people, legacy
  evaluations, share links and legacy decisions.
* Closing a share link: the owner can close it right after creating it (`is_active = false`); batch deletion removes links.

What is **proposed** (separate files, not applied, not in the release bundle)
* `supabase/proposals/20261222020000_document_deletion_authorization.sql`: storage delete policy narrowed to owner / hr_manager.
* `supabase/proposals/20261222010000_share_link_security.sql`: hashed passcodes, expiry, revocation time, throttling.
* `supabase/proposals/20261222000000_retire_legacy_candidate_decision_surface.sql`: no browser role reaches the old ranking /
  decision functions; share payload minimized.

What an enforceable retention scheme would need (owner decides the numbers; none are invented here)
1. A per-organization setting `document_retention_days` (nullable = keep until deleted) chosen by the customer, because the
   customer is the controller of the candidates' data.
2. A scheduled job (Supabase cron or an Edge Function on a schedule) that, for each organization with a value set, calls the
   **same** deletion routine as the button (file first, then row), logs ids only, and reports failures to the owner.
3. An orphan sweep: storage objects under `organization-cvs/<org>/` with no `candidate_evaluations` row, and rows whose
   `cv_storage_path` object is missing. Today an interrupted deletion cannot leave an orphan file that the UI can find: the
   row is found first, so a file whose row is gone (for example deleted by a cascade when an organization is removed) needs
   this sweep.
4. Account / organization deletion that removes the above plus `profiles`, with an export first (the audit export exists).
5. A statement of backup expiry, taken from the Supabase plan in use.
These are architecture only. They change the schema (a setting column, a job) and therefore need an approved migration.

## 3. Rights requests (what a customer or candidate can do today)

* A customer can export the access log and stored document data (`GDPR_COMPLIANCE_EXPORT`) and delete documents / batches.
* A **candidate** has no direct channel: Sovereign is the processor, so a request goes to the customer organization (the
  controller). The owner mailbox in `SELLER_PROFILE` receives requests that reach Sovereign; the manual procedure is: identify
  the organization, forward to its owner, delete on the owner's written instruction.

## 4. Historical (legacy) data: inventory, and a separate retention recommendation

The legacy data is described in rows 7 and 9 above. To count it, run the **read-only** script
`supabase/proposals/read-only/legacy_historical_data_inventory.sql` in the Supabase SQL editor (single SELECT, counts only,
tested on PostgreSQL 17 with synthetic fixtures; **not executed against Production by the agent**). It reports, per table: rows,
rows with a score, rank or recommendation, approve / reject decisions and free-text feedback, rows with stored source text,
stored embeddings, distinct organizations / owners, plain-text share passcodes, and whether the application reads each kind
(`app_reads_it` column).

Recommendation (a recommendation, not an action; the data was **not** touched):

| Data | Recommendation | Reason |
|---|---|---|
| Scores, ranks, recommendations, percentile, verdicts (rows 7, 9) | After the inventory is read: offer each customer organization an export, then **delete** on the customer's confirmation, within a period the owner sets | They are automated evaluations of people that the product no longer produces or shows; keeping them has no product purpose and is the part a regulator or Paddle reviewer would object to |
| Client approve / reject decisions and feedback (row 9) | Same, plus delete free-text feedback first | Records of decisions about people made by third parties |
| Vector embeddings (row 7) | **Delete** (set to NULL) once the owner agrees; nothing reads them | Derived profile data about a person with no remaining use; the retirement proposal already blocks the only reader |
| Extracted text and source text of CVs (rows 6, 8) | Keep until the customer deletes, unless the customer sets a retention period (section 2) | It is the report's source; customer is the controller |
| Compliance log (row 12) | Keep for the period the owner sets for audit purposes | Ids only, no content |

Restricting access without deleting is also possible and cheaper: revoke `SELECT` on `batch_evaluations` and `client_decisions`
from `authenticated` (they remain owner-readable by row-level security today, so an owner can still read their own old scores
through the REST API even though no screen does). That is an owner decision and a schema permission change, so it is not
part of the proposals.
