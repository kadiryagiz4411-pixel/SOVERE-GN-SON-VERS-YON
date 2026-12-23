# Data processing inventory (B2B and account data)

Prepared 2026-12-22 from the code of this repository, the release SQL bundle and the SQL proposals. **Not legal advice.**
It records what the software does and marks everything it cannot prove as **UNVERIFIED**. It complements
`DATA_INVENTORY_AND_RETENTION.md` (retention architecture and the legacy-data recommendation), which stays the detailed
reference for retention and deletion.

Reading the "Role" column: it is a **working allocation for lawyers to confirm, not a conclusion**.
`P?` = Sovereign probably acts as processor for a customer organization that decides purposes and means.
`C` = Sovereign decides purposes and means itself (independent controller for that data).
`C/P?` = depends on use; counsel must decide. `SP` = an external provider acting for Sovereign.

## 1. Part A: customer-provided B2B data (other people's documents)

Flow, as implemented (`src/services/b2bEvaluationEngine.ts`, `src/lib/documentText.ts`, `supabase/functions/b2b-evaluate-cv`,
`server/batch/evaluate.ts`):
1. In the customer's browser a document is read and its **text is extracted locally** (`documentText.ts`).
2. Bulk upload only: the original file is uploaded by the browser to the private bucket `organization-cvs` under
   `<organization id>/...`; a row in `candidate_evaluations` stores the path (`cv_storage_path`), the extracted text and
   a label derived from the file name.
3. The extracted text (not the file) goes to the analysis endpoint, which sends the model a prompt made of the job
   requirements, the job description context and up to the first 12,000 characters of the document text, receives structured
   JSON, **re-verifies every excerpt against the document text** and stores only the verified evidence report.
4. Multi-CV file: the browser splits one file into people; `POST /api/batch/evaluate` (Vercel) sends each person's text the same
   way and the result is kept in `batch_uploads` / `batch_candidates` (extracted details and the first 2,000 characters of the
   source text) for the uploader.

| # | Category | What it contains | Purpose | Role | Stored where / provider | Who can access | External recipients | Retention behaviour today | Deletion behaviour today | Security controls (implemented) | Transfer implications | Unresolved |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A1 | Original CV files | the whole file: identity, contact, history, photo, anything the person wrote, possibly special-category data | produce the document report; let the customer re-open the original | P? | Supabase Storage, private bucket `organization-cvs`, path `<org id>/...` (Supabase's cloud provider and region: **UNVERIFIED**) | organization members through storage policies; **by the migration files any member can read, and any member can delete through the Storage API** until the deletion proposal is applied (Production state UNVERIFIED) | none: the file itself is **not** sent to OpenAI or anyone else | no expiry, no scheduled job | owner / HR manager removes file + report in one action (app); storage policy narrowing is a **proposal, not applied** | HTTPS; private bucket; policies by organization folder; app-level role check for delete | depends on the Supabase region | Supabase region; backup expiry; whether the Production policies equal the migration files (read-only script prepared, **not run**) |
| A2 | `cv_storage_path` | a path string that contains the organization id and the file name | locate the file | P? | `candidate_evaluations.cv_storage_path` (Supabase Postgres) | members by row-level security | none | follows the row | cleared if the row delete fails after the file was removed; removed with the row | RLS by organization | as A1 | file names can contain a person's name |
| A3 | Candidate label (name) | a name derived from the **file name** | list documents | P? | `candidate_evaluations.candidate_name` | as A2 | none (not sent in the prompt) | follows the row | with the row | RLS | as A1 | |
| A4 | Extracted source text | the full text of each document | evidence verification, search in the library | P? | `candidate_evaluations.cv_text_extracted` | as A2; row delete limited to owner / hr_manager | the first 12,000 characters are sent to OpenAI for analysis (see section 3) | no expiry | with the row | RLS; text not written to logs (tested) | OpenAI transfer: UNVERIFIED mechanism | whether the 20,000-character cap and 12,000-character prompt cut-off are acceptable minimization (legal view) |
| A5 | Evidence reports and excerpts | per document: statements found, per-requirement excerpts (verified to appear in the document), "no mention found" | the product output | P? | `candidate_evaluations.ai_analysis` | as A2 | none beyond OpenAI having produced them | no expiry | with the row | server re-verification of excerpts; no score / rank fields written | as A4 | |
| A6 | Multi-CV batch records | per person: name, e-mail, skills, work history, the first 2,000 characters of source text, the report | multi-CV file analysis | P? | `batch_uploads`, `batch_candidates.raw_data` | **the uploader only** (row-level security by `user_id`) | OpenAI (text per person, section 3) | no expiry | the uploader deletes the whole batch (cascade) | owner-only RLS; request caps (50 per file, 6 per 10 min) | as A4 | whether a colleague should be able to see a batch (current behaviour: they cannot) |
| A7 | Share links and passcodes | a code, an optional passcode, title, active flag; the link opens the batch's extracted details and reports to anyone with it | let a customer share read-only reports with its own client | C/P? | `share_links` (Postgres) | anyone holding the link (and passcode); owners manage | the customer's recipients, outside Sovereign's control | no expiry today (expiry column only in the **proposal**) | owner closes or deletes the batch | today: 128-bit codes created by the app, "Close link". **Hashed passcodes, throttling, expiry, revocation time: proposal, not applied.** Existing passcodes are stored as typed until applied | recipients may be anywhere | whether the customer needs a notice duty to recipients; whether existing plain-text passcodes are re-hashed (the proposal does it) |
| A8 | Share-link access attempts | SHA-256 digests of the code and of the client address, timestamps | brute-force throttling | C | `share_access_attempts` (**proposal only**) | service role only | none | 2 days (proposal) | self-pruning (proposal) | no browser grants | none | not deployed |
| A9 | Organization, members, roles, job postings | organization name, owner e-mail, staff user ids and roles, job requirement text the customer wrote | access control; the requirements the customer wants evidence for | C/P? (staff are the customer's personnel) | `organizations`, `organization_members`, `job_postings` | members by RLS | job text goes to OpenAI with each analysis | no expiry | on request | RLS; role checks in the edge function (`requireB2BCaller`, `requireOwnOrg`) | as A4 | whether staff data is controller (Sovereign) or processor data |
| A10 | Document-action access log | staff user id, action, ids, outcome codes; no names or text | accountability | C | `compliance_audit_logs`; copy in the browser's local storage | the organization | none | none; no delete action in the app | not deletable in the app | no content written | none | retention period (owner decision) |
| A11 | Historical (legacy) derived data | scores, percentiles, verdicts, ranks, client approve / reject decisions and feedback, vector embeddings created by earlier product versions | none today: nothing reads or creates them | P? | `candidate_evaluations`, `batch_evaluations`, `client_decisions` | the uploader / members by RLS through the REST API even though no screen shows them | none | until deleted | row or batch deletion; embeddings stay until deleted on request | retirement proposal blocks the functions that read them (**not applied**) | as A1 | counts unknown: read-only inventory script prepared, **not run**; delete / keep decision is the owner's |
| A12 | AI request content in transit | the prompt (requirements, job context, up to 12,000 characters of text) and OpenAI's JSON reply | analysis | SP: OpenAI | not stored by Sovereign as a prompt; the reply is reduced to A5 | the server process while handling the request | OpenAI | see section 3 | n/a | HTTPS; platform key only for batch analysis (a caller-supplied key is never used for it) | **OpenAI processing region and transfer mechanism: UNVERIFIED** | section 3 |

## 2. Part B: Sovereign's own data (not customer-provided candidate data)

| # | Category | Purpose | Role | Stored where | Recipients | Retention / deletion today | Security | Transfer | Unresolved |
|---|---|---|---|---|---|---|---|---|---|
| B1 | Account: e-mail, name, auth identifiers (including Google sign-in), plan, credit balance | run the account | C | Supabase Auth + `profiles` | Supabase | kept while the account exists; deleted manually on request, no self-service routine | RLS; HTTPS | Supabase region UNVERIFIED | retention period (owner) |
| B2 | Billing identifiers (Paddle customer, subscription, transaction ids; webhook events) | entitlements, support | C; Paddle is an independent controller (Merchant of Record) for payment data | `profiles`, `billing_events` | Paddle | no deletion routine; Paddle keeps its own records | webhook signature verification (`paddleWebhookVerify.ts`) | Paddle's terms | retention period (owner) |
| B3 | A user's own CV text, analyses, drafts, proposals, applications, knowledge base | the consumer features | C | Supabase tables | OpenAI (content of each request) | until the user deletes or the account is deleted on request | RLS | as B1 and section 3 | |
| B4 | BYOK OpenAI key (optional) | let a user pay OpenAI directly | C | `profiles` (Postgres) and optionally browser local storage | OpenAI (used as the credential) | until the user removes it | RLS; never used for B2B batch analysis | | whether keys are encrypted at rest beyond provider disk encryption: UNVERIFIED |
| B5 | Support correspondence | answer requests | C | the owner's mailbox (Gmail address in `SELLER_PROFILE`) | Google | no policy | provider | Google's terms | owner decision |
| B6 | Security and operational logs: request logs, function logs, AI gate failures (op names and outcomes), rate-limit counters | operate and protect the service | C | Vercel and Supabase logs | Vercel, Supabase | provider schedules: UNVERIFIED | no document text or candidate data in application log statements (checked by reading the code; three functions log customer e-mail addresses: `notify-new-user`, `user-sync`, `email-webhook`) | provider regions | recommend dropping addresses from those logs |
| B7 | AI action ledger: user id, request id, kind (`proposal` / `cv` / `generic`), credits, status | credits | C | `ai_action_ledger` (**draft migration; whether deployed is UNVERIFIED**) | none | none | RLS | | no content stored (columns listed in the migration) |
| B8 | Website cookies and tags: Supabase session, language, guest quota, consent choice; Google Tag Manager / Ads only after consent | session, measurement | C | the browser, Google | Google (after consent) | per cookie | consent mode | Google's terms | cookie list not audited here |
| B9 | Browser extension storage: session token, settings, one pending scan hand-off | use the extension | C | `chrome.storage.local` | Sovereign servers when the user presses Analyze | hand-off cleared after one read or 30 minutes | | | |
| B10 | Backups and platform copies | resilience | SP | Supabase / Vercel | those providers | provider plan schedule: **UNVERIFIED** | provider | provider regions | what backup retention the Supabase plan provides |
| B11 | Notification e-mails (new-user admin notice) | operate | C | Resend | Resend | none | | Resend's region UNVERIFIED | whether Resend is still used in Production |

## 3. Actual OpenAI data flows (verified in code, 2026-12-22)

Endpoint: every call is `POST https://api.openai.com/v1/chat/completions` (Chat Completions). No call uses the Responses,
Assistants, Threads, Files, Vector Stores, Batch, Conversations or Embeddings APIs, so **none of the endpoints that OpenAI lists
as keeping application state "until deleted" is used**. No request sets `store`, `user`, `safety_identifier`, a metadata field
or any retention option.

| Feature | Where | Model | What is sent | Personal data of third parties? |
|---|---|---|---|---|
| Bulk CV analysis (B2B) | `supabase/functions/b2b-evaluate-cv` | `gpt-4o`, temperature 0, 3,000 max output tokens, strict JSON schema | requirements (up to 60 x 200 characters), job title + description (up to 8,000 characters), first 12,000 characters of the document text | **Yes**: the document text itself, which normally contains name, contact details and history. **No minimization or redaction** |
| Multi-CV file analysis (B2B) | `server/batch/evaluate.ts` | `gpt-4o-mini`, temperature 0, 2,000 max output tokens | same shape per person; job context cut to 500 characters | Yes, same |
| Consumer features (CV optimization, proposals, cover letters, smart match, job tools, ATS teaser, roadmap, follow-up) | `server/*`, `supabase/functions/*` | `gpt-4o` and `gpt-4o-mini` | the user's own CV text, job text and settings | The user's own data (and whatever it mentions) |
| Browser-extension scan | `server/extension/parse-dom.ts` | `gpt-4o-mini` | text of the page the user chose to analyze | possibly third parties |

Answers to the questions asked:
* **Original files sent?** No. Only extracted text.
* **Extracted CV text sent?** Yes (first 12,000 characters per document).
* **Candidate names, e-mail, phone?** Not as separate fields. They are sent **inside the text** when the document contains them. The
  `candidate_name` label derived from the file name is not part of the prompt.
* **Data minimization implemented?** Only size caps (12,000 characters, field limits). No redaction of identifiers, no
  pseudonymization. This is a design and legal question (checklist section C).
* **Prompts and outputs persisted by Sovereign?** The prompt is not stored as a prompt; the verified report and the extracted
  text are stored (A4, A5). The raw model reply is not stored.
* **Application state at OpenAI?** Chat Completions: "None, see below for exceptions" per OpenAI's endpoint table. `store` is omitted,
  so the effective value follows the project's API-call-logging setting (default for new organizations: `false`) **which the
  owner must confirm in the OpenAI dashboard**.
* **Retention controls enabled?** Unknown. Nothing in the code or repository shows Zero Data Retention or Modified Abuse
  Monitoring being enabled; both require OpenAI's approval and are configured in the OpenAI organization settings. **Do not claim
  either until the owner shows the setting.**

What OpenAI's own documentation says (https://developers.openai.com/api/docs/guides/your-data , read 2026-12-22) and what it
means here:
* Data sent to the API is not used to train OpenAI models unless the customer opts in.
* Abuse-monitoring logs are generated for all API features and are retained for up to 30 days by default (longer if the law
  requires or it is necessary to protect services or third parties); content may be in them. Zero Data Retention / Modified
  Abuse Monitoring remove customer content from those logs but need OpenAI's prior approval.
* `/v1/chat/completions` is listed as: training No; abuse monitoring 30 days; application state None (with exceptions, for
  example audio output and prompt caching held on GPU-local storage up to 24 hours); ZDR-eligible with limitations.
* Image and file inputs are scanned for CSAM and retained for manual review if flagged. Not applicable: no image or file input is sent.
* Data residency is a separate OpenAI feature (regional storage and processing, with eligibility rules and supported models).
  The code calls the global host `api.openai.com`; whether the OpenAI project has data residency configured is **UNVERIFIED**.
* Contractual terms: OpenAI publishes a Data Processing Addendum for API customers. **Whether the owner's OpenAI organization has
  accepted it, and which legal entity contracts with the owner, is not visible from the repository and must be confirmed**
  (OpenAI's business terms and DPA pages, and the organization's own settings). I did not assume the entity, location or mechanism.

## 4. What I could not verify (all owners' items)

1. Supabase project region, plan, backup retention, point-in-time recovery, and the cloud provider.
2. Vercel project function region(s) and log retention (`vercel.json` pins none).
3. OpenAI organization: DPA acceptance, project data-controls settings (API call logging, ZDR / modified abuse monitoring), data residency, legal entity.
4. Production state of the storage policies, share-link passcodes and legacy data (read-only SQL prepared, not executed).
5. Whether Resend is active in Production, and its terms.
6. Cookie inventory.
7. Which Google Workspace / Gmail terms apply to the support mailbox.

## 5. Where Sovereign may be an independent controller (for counsel)

Sovereign's own account, billing, security and support data (Part B); share-link throttling data; website measurement (after
consent); any use of customer content to improve the product (none found in the code, but the Terms and Privacy Policy should
say so explicitly if true); legacy derived data about people if the owner keeps it for its own reasons. For Part A the customer
most likely decides purposes and means, which points to processor, but the allocation can change where Sovereign decides how
documents are analysed (a legal question, see `KVKK_GDPR_LEGAL_REVIEW_CHECKLIST.md`).
