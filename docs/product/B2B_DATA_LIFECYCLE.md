# B2B document data lifecycle

This is a technical map of the current Agency workflow. It is not a DPA and not a legal opinion.

## Stages

1. **Upload.** An authorized organization user uploads PDF, DOCX or TXT files they are allowed to process. The browser extracts text. The original file is stored in the private organization storage bucket.
2. **Server request.** Extracted text and the customer-written job requirements are sent to Sovereign APIs. Document analysis does not use subscription credits.
3. **OpenAI.** The first 12,000 characters of extracted text, plus job requirements, are sent to OpenAI. Names, emails and phone numbers are **not** removed first. The original file is not sent to OpenAI.
4. **Persistence.** The document report is stored on `candidate_evaluations`. Extracted text may also be stored for the report. Original files remain until an authorized user deletes the document or the batch.
5. **Share links.** A read-only share link can expose extracted details and reports to anyone who has the link until the owner closes it or the batch is deleted. Treat a link like the documents themselves.
6. **Deletion.** Organization owners or HR managers can delete a document, its stored file and its report. Account or batch deletion is not an automatic expiry.
7. **Analytics.** Product analytics must not include CV text, candidate contact details or document contents.
8. **Backups.** Hosting-provider backups may retain deleted records for the provider's own period.

## What the product can truthfully say today

- Organization isolation is enforced with RLS for organization members.
- Original Agency files are stored privately, not in a public bucket.
- Reports are document evidence, not hiring decisions.
- A DPA is **not** included by default. A future DPA would need owner/legal review covering subprocessors, transfer mechanism, retention, deletion evidence, share-link controls and whether contact-detail redaction is offered.

## What is not implemented

- Automatic expiry of uploaded documents.
- Default redaction of contact details before OpenAI. A local helper can redact emails and phone numbers with placeholders, but it is disabled because Privacy Policy currently states that those details are sent as-is, and name redaction cannot be guaranteed without damaging evidence.
- A signed DPA.
- Configurable retention schedules.
- Search-vector cleanup beyond deleting the `candidate_evaluations` row, which also holds `cv_text_extracted` and `embedding`. If row deletion fails after the file is removed, those extracted fields remain until the deletion is retried.

## Authorization notes

- Document SELECT/INSERT/UPDATE currently key off `profiles.org_id`.
- Document DELETE keys off `organization_members` role `owner` or `hr_manager`.
- A membership mismatch between those two sources is a remaining owner review item. It was not changed in Production.

Do not change Privacy Policy wording to claim these controls until they exist and legal review is complete.
