# KVKK / GDPR legal review checklist (for Turkish and, where relevant, EU privacy counsel)

Prepared 2026-12-22. **The existence of this checklist, the DPA draft and the inventory does not make Sovereign compliant with
KVKK, the GDPR or any other law, and nothing in the product or the website says it does.** This file separates four things so
that counsel can see which is which:

* **V** = verified technical fact (from the repository, with the file that shows it)
* **L** = legal interpretation that needs counsel (a question, not an answer)
* **O** = owner decision (a choice only the owner can make)
* **M** = missing evidence (a fact that exists outside the repository and must be produced)

## A. Facts counsel can rely on (V)

1. Enterprise / Agency customers upload other people's CVs. The original file (bulk upload) is stored in the private bucket
   `organization-cvs`; the text is extracted in the customer's browser; only that text (first 12,000 characters per
   document), the job requirements and job context are sent to OpenAI (`POST /v1/chat/completions`, `gpt-4o` and `gpt-4o-mini`).
   The original file is not sent. Identifiers inside the text are not redacted. (`DATA_PROCESSING_INVENTORY.md`, section 3)
2. The product produces an evidence report per document (verified excerpts, "no mention found") and does not score, rank,
   categorize, shortlist or recommend anyone (`server/_lib/evidenceReport.ts`, tests).
3. There is no automatic retention expiry, no scheduled deletion, no self-service account deletion. Owners / HR managers
   delete documents; the uploader deletes a multi-CV batch. (`DATA_INVENTORY_AND_RETENTION.md`)
4. Share links give read-only access to a multi-CV batch's extracted details and reports to anyone holding the link. Hardening
   (hashed passcode, throttling, expiry) is a proposal, **not applied**.
5. Earlier product versions stored scores, ranks, recommendations, client decisions and vector embeddings about people. They are
   neither shown nor created now, but may still be in the database; their volume is unknown (read-only script prepared, not run).
6. Providers used: Supabase, Vercel, OpenAI, Paddle (Merchant of Record), Google (sign-in, tags after consent, support mailbox),
   Resend (admin e-mail, activity unverified). Their regions are **not verified** (M).
7. No DPA is in force. The Privacy Policy says one applies only when signed; the DPA is a draft.
8. The public Privacy Policy discloses the OpenAI flow, retention behaviour and transfers without naming a mechanism
   (`src/pages/Privacy.tsx` sections 1, 3, 9, 10).

## B. Questions for counsel (L)

**B1. Controller / processor allocation**
* Is the customer the controller and Sovereign the processor for documents (Art. 4(7)-(8) GDPR; KVKK data controller / data
  processor)? Does Sovereign become a controller for any part (it chooses the AI provider and the analysis method; keeps
  derived and historical data; uses logs for security)?
* Is the seller's status as an **individual** relevant to being a processor, to liability, to contracting a DPA, to
  representing itself in the EU (Art. 27) and in Türkiye (VERBİS)?
* **The Paddle account legal name ("Comstar Digital LABS.") differs from the individual named publicly.** Which entity is the
  controller / processor named in the Privacy Policy and the DPA?

**B2. Legal bases and candidate notices**
* What lawful basis can the customer rely on to run candidates' CVs through a third-party AI tool (GDPR Art. 6; KVKK Art. 5 and,
  for special-category data, Art. 6)? Is Sovereign's own basis (legitimate interests; contract) described correctly?
* What notice must candidates receive (GDPR Arts. 13/14; KVKK Art. 10 aydınlatma yükümlülüğü), who provides it, and should
  Sovereign supply a template? Today the Terms (section 7) put the duty on the customer.
* Are CVs sent by candidates unsolicited, scraped, or obtained from third-party platforms handled differently (Art. 14)?

**B3. Employer responsibilities and automated processing**
* Does an evidence report (extraction and excerpts, no score) fall outside GDPR Art. 22 and outside "high-risk" employment use
  under the EU AI Act? What conditions keep it outside? Are there Turkish rules on automated decisions and on recruitment tools?
* Are the Terms' statements ("never an automated hiring decision", human decides) sufficient, and is "no mention found" wording safe?

**B4. Data minimization and special-category data**
* Is sending up to 12,000 characters of an unredacted CV to the AI provider proportionate? Should identifiers be redacted or
  pseudonymized before sending? (Engineering option exists; not implemented.)
* CVs can contain health, religion, union, ethnicity (photo), criminal-record or political data. What must the customer do, and
  should the Service warn or block fields?

**B5. International transfers**
* GDPR Chapter V: which mechanism per recipient (Supabase, Vercel, OpenAI) given unverified regions; is the EU-US Data Privacy
  Framework available for the providers' entities; are standard contractual clauses included in their standard DPAs; is a
  transfer impact assessment needed?
* KVKK Art. 9 and the Board's rules (adequacy decision, standard contract with notification to the Authority within the stated
  period, binding corporate rules, written undertaking with Board approval, explicit consent as exception): which route, who
  files, and is a notification due now?
* Does using OpenAI's data-residency feature (if available to the account) change the analysis?

**B6. Data-subject requests**
* How should requests that reach Sovereign for a customer's candidate be handled (forward only, or assist with search and
  delete)? Which KVKK Art. 11 rights apply and what response period binds the controller (and therefore the DPA)?
* Is the planned "export and delete on written instruction by an organization admin" enough proof of authority?

**B7. Retention and deletion**
* What retention is defensible for candidate documents, for the access log, for historical scores and decisions, and for
  backups? May Sovereign keep legacy derived data without a purpose?
* After contract end, how long may Sovereign hold customer data (DPA Section 10.3 is blank on purpose)?

**B8. Security incidents**
* Notification content and timing for GDPR Arts. 33/34 and KVKK Art. 12 / Board decision; whether a processor can be asked for a
  fixed number of hours; what a one-person operation can truthfully commit to.

**B9. Subprocessor agreements**
* Can the standard terms of Supabase, Vercel and OpenAI satisfy Art. 28(4) flow-down? What must the owner accept or sign in each
  dashboard? Is a general authorization with notice and objection acceptable?

**B10. DPIA**
* Is a DPIA required (large-scale processing of applicants' data with AI)? Customer's duty, Sovereign's assistance duty, or both?

**B11. Employee and applicant transparency**
* Do customers need to tell their employees (staff users) and applicants about use of this tool? What should Sovereign provide?

**B12. DPA enforceability**
* Can an individual seller sign and perform a DPA enforceably? Governing law and venue; limitation of liability for data protection
  claims (the Terms cap fees at three months' fees); order of precedence; electronic acceptance versus signature; whether the DPA
  must be offered before the first upload.

**B13. Other**
* VERBİS registration for the seller and for the customers; need for an EU / UK representative; cookie and Google tag consent
  wording; the hard-coded label "GDPR Art. 6(1)(f) / KVKK Art. 5" that the application writes into each access-log row
  (`src/lib/complianceAudit.ts`: should it exist at all?); publishing a personal mobile number as the support phone.

## C. Owner decisions (O)

1. Who the legal seller is and in what form (see B1); postal address; whether the support phone and e-mail stay the personal ones.
2. Retention periods (account, documents, logs, billing, legacy data) and whether to build the configurable retention proposal.
3. Whether to delete legacy scores, ranks, decisions and embeddings (recommended after the inventory is read) and when.
4. Whether to redact identifiers before sending text to OpenAI; whether to apply for Zero Data Retention or Modified Abuse
   Monitoring; whether to use data residency.
5. Whether to offer the DPA on request now (the Privacy Policy says it can be requested) or only after counsel approves it. Until then, answer requests with "in preparation".
6. Whether to apply the three SQL proposals, and when.
7. Whether to drop e-mail addresses from three edge-function logs.
8. Whether staff access (the owner alone) is acceptable to state in the DPA.

## D. Missing evidence (M) the owner must bring

* Supabase: project region, plan, backup / point-in-time-recovery retention, DPA acceptance, encryption at rest statement.
* Vercel: function region, log retention, DPA acceptance.
* OpenAI: organization legal entity, accepted DPA, project data-controls settings (API call logging, retention controls), data
  residency, any ZDR / modified abuse monitoring approval (none assumed).
* Google Workspace / Gmail terms for the support mailbox; Resend status.
* Production read-only results: storage policies, share-link passcode storage, legacy data counts, security-definer functions.
* Paddle seller verification outcome and the reason for the domain rejection (not exposed by the API).
* Government-ID-matched legal name and postal address of the seller.

## E. What would NOT be a valid conclusion from this package

"Sovereign is KVKK-compliant", "Sovereign is GDPR-compliant", "the DPA is approved", "transfers are covered by SCCs",
"OpenAI does not retain data". None of these has been established.
