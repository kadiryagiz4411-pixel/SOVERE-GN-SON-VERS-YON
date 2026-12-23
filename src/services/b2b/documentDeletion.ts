/**
 * Deleting stored documents, with every failure mode handled.
 *
 * Pure logic over a small set of "ports" so it can be tested without a network (tests/b2b-remediation.test.mjs); the
 * app wires the ports to the signed-in Supabase session in src/services/b2bEvaluationEngine.ts. The browser checks
 * below are a courtesy and a guard against obvious mistakes. The real enforcement is on the server:
 *   - candidate_evaluations DELETE policy: organization owner or hr_manager only (exists in Production);
 *   - storage.objects DELETE policy for organization-cvs: today any member of the organization; the proposal
 *     supabase/proposals/20261222020000_document_deletion_authorization.sql narrows it to the same two roles;
 *   - batch_uploads / batch_candidates: the uploader only ("Users access own batch uploads").
 *
 * Order of operations (see tests): permission, look up the record inside the caller's organization, remove the
 * original file, delete the report row. Removing a file that is already gone is not an error, so a failure between
 * the two steps is fixed by simply running the deletion again. If the row cannot be deleted after the file was
 * removed, the row's file pointer is cleared so nothing points at a file that no longer exists.
 * No error message, log entry or return value contains document text, names or e-mail addresses.
 */

export const DOCUMENT_DELETE_ROLES = ["owner", "hr_manager"] as const;
export const CV_BUCKET = "organization-cvs";

export type DeletionErrorCode = "not_authorized" | "file_failed" | "row_failed" | "batch_failed";

export class DocumentDeletionError extends Error {
  readonly code: DeletionErrorCode;
  /** True when the original file is already gone although the report row is not. */
  readonly fileRemoved: boolean;
  constructor(code: DeletionErrorCode, message: string, fileRemoved = false) {
    super(message);
    this.name = "DocumentDeletionError";
    this.code = code;
    this.fileRemoved = fileRemoved;
  }
}

export interface StoredDocumentRef {
  id: string;
  organization_id: string;
  cv_storage_path: string | null;
}

export interface DeletionPorts {
  /** The signed-in user, or null. */
  getUserId(): Promise<string | null>;
  /** The caller's role in the organization (organization_members), or null when not a member. */
  getMemberRole(organizationId: string, userId: string): Promise<string | null>;
  /** The record, looked up inside that organization only. Null when it does not exist or is not visible. */
  findDocument(id: string, organizationId: string): Promise<StoredDocumentRef | null>;
  /** Removes one stored object. Resolves with how many objects were removed (0 = already gone). Rejects on failure. */
  removeFile(path: string): Promise<number>;
  /** Deletes the row inside the organization. Resolves with how many rows were deleted. Rejects on failure. */
  deleteRow(id: string, organizationId: string): Promise<number>;
  /** Clears the file pointer of a row whose file has been removed. */
  clearStoragePath(id: string, organizationId: string): Promise<void>;
}

export type DeletionOutcome =
  | { status: "deleted"; fileRemoved: boolean; fileAlreadyMissing: boolean; fileSkipped: boolean; rowAlreadyGone: boolean }
  | { status: "not_found" };

export function mayDeleteDocuments(role: string | null | undefined): boolean {
  return typeof role === "string" && (DOCUMENT_DELETE_ROLES as readonly string[]).includes(role);
}

/** A stored path belongs to an organization when its first folder is the organization id. */
export function pathBelongsToOrganization(path: string, organizationId: string): boolean {
  if (!path || !organizationId) return false;
  const parts = path.split("/");
  return parts.length >= 2 && parts[0] === organizationId && !parts.includes("..") && !parts.includes("");
}

export async function deleteDocumentWithPorts(ports: DeletionPorts, record: { id: string; organization_id: string }): Promise<DeletionOutcome> {
  let userId: string | null;
  let role: string | null;
  try {
    userId = await ports.getUserId();
    role = userId ? await ports.getMemberRole(record.organization_id, userId) : null;
  } catch {
    throw new DocumentDeletionError("not_authorized", "Your permission could not be checked. Check your connection and try again.");
  }
  if (!userId || !mayDeleteDocuments(role)) {
    throw new DocumentDeletionError("not_authorized", "Only an organization owner or HR manager can delete documents.");
  }

  // Look the record up from the database inside the caller's organization. The id and path sent by the browser are not trusted.
  let doc: StoredDocumentRef | null;
  try {
    doc = await ports.findDocument(record.id, record.organization_id);
  } catch {
    throw new DocumentDeletionError("row_failed", "The document could not be looked up. Check your connection and try again.");
  }
  if (!doc || doc.organization_id !== record.organization_id) return { status: "not_found" };

  let fileRemoved = false;
  let fileAlreadyMissing = false;
  let fileSkipped = false;
  if (doc.cv_storage_path) {
    if (!pathBelongsToOrganization(doc.cv_storage_path, doc.organization_id)) {
      // A pointer outside the organization's folder is never followed. The row is still deleted below.
      fileSkipped = true;
    } else {
      try {
        const removed = await ports.removeFile(doc.cv_storage_path);
        fileRemoved = true;
        fileAlreadyMissing = removed === 0;
      } catch {
        // Nothing has been changed yet: running the deletion again is safe.
        throw new DocumentDeletionError("file_failed", "The original file could not be deleted, so nothing was removed. Try again.");
      }
    }
  }

  let deletedRows: number;
  try {
    deletedRows = await ports.deleteRow(doc.id, doc.organization_id);
  } catch {
    if (fileRemoved) {
      // Do not leave a record that points at a file that no longer exists.
      try { await ports.clearStoragePath(doc.id, doc.organization_id); } catch { /* the retry will finish the job */ }
    }
    throw new DocumentDeletionError(
      "row_failed",
      fileRemoved
        ? "The original file was deleted, but the report could not be. Run the deletion again to finish."
        : "The report could not be deleted. Try again.",
      fileRemoved,
    );
  }
  // Zero rows after a successful lookup means another request deleted it in the meantime: the goal is reached.
  return { status: "deleted", fileRemoved, fileAlreadyMissing, fileSkipped, rowAlreadyGone: deletedRows === 0 };
}

// ─── Batches (single file with several CVs) ──────────────────────────────────

export interface BatchDeletionPorts {
  getUserId(): Promise<string | null>;
  /** Deletes the batch the signed-in user uploaded. Dependent rows (documents, evaluations, share links, decisions)
   *  are removed by ON DELETE CASCADE. Resolves with the number of batches deleted. Rejects on failure. */
  deleteOwnBatch(batchId: string, userId: string): Promise<number>;
}

export type BatchDeletionOutcome = { status: "deleted" } | { status: "not_found" };

export async function deleteBatchWithPorts(ports: BatchDeletionPorts, batchId: string): Promise<BatchDeletionOutcome> {
  let userId: string | null;
  try {
    userId = await ports.getUserId();
  } catch {
    throw new DocumentDeletionError("batch_failed", "Your session could not be checked. Check your connection and try again.");
  }
  if (!userId) throw new DocumentDeletionError("not_authorized", "Please sign in to delete this batch.");
  let n: number;
  try {
    n = await ports.deleteOwnBatch(batchId, userId);
  } catch {
    throw new DocumentDeletionError("batch_failed", "The batch could not be deleted. Check your connection and try again.");
  }
  // 0 rows: not the uploader's, or already deleted. The two cannot be told apart, on purpose.
  return n > 0 ? { status: "deleted" } : { status: "not_found" };
}
