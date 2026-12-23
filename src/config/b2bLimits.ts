/**
 * The limits that really apply to Agency document analysis, in one place so public text and screens cannot drift.
 * Each value is enforced where the comment says. A test (tests/b2b-remediation.test.mjs) checks that the enforcing code
 * uses the same number.
 *
 * Document analysis is not metered against subscription credits (server/_lib/aiPolicy.ts: batch_evaluate credits 0;
 * the b2b-evaluate-cv edge function never deducts). It is bounded by these technical limits instead.
 */

/** Files in one bulk upload queue. UI: BulkCVUploader MAX_FILES. Server backstop: b2b-evaluate-cv refuses to process
 *  while more than this many documents of the organization are queued (pending or processing). */
export const MAX_BULK_UPLOAD_FILES = 2000;

/** Documents in one file that contains several CVs. Server: server/_lib/aiPolicy.ts MAX_BATCH_CANDIDATES. */
export const MAX_MULTI_CV_DOCUMENTS = 50;

/** Analyses a user can start per rolling minute in the bulk workflow. Server: b2b-evaluate-cv MAX_EVALUATIONS_PER_MINUTE. */
export const BULK_ANALYSES_PER_MINUTE = 30;

/** Multi-CV file requests per user per 10 minutes. Server: server/_lib/aiPolicy.ts batch_evaluate userRate. */
export const MULTI_CV_REQUESTS_PER_10_MIN = 6;
