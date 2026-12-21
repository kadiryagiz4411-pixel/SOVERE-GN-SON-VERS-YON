/**
 * Document library search.
 *
 * A literal text search inside the document reports the organization already has (skills, experience,
 * qualifications and the excerpts stored with each requirement). It runs in the customer's own session over rows
 * their access rules already allow. It does not embed anything, call a model, compute a similarity figure or order
 * documents by how well they "match": results come back in upload order and each one shows the text that matched.
 */
import { supabase } from "@/integrations/supabase/client";
import type { DocumentRecord } from "@/services/b2bEvaluationEngine";
import { getDocumentReport } from "@/services/b2bEvaluationEngine";
import { searchReport } from "@/lib/b2b/evidenceReport";

export interface DocumentSearchHit {
  record: DocumentRecord;
  /** Excerpts from the document report that contain the search term. */
  excerpts: string[];
}

export interface DocumentLibraryStats {
  totalDocuments: number;
  withReport: number;
  /** Documents analyzed by an earlier version of the product: kept, not shown as findings. */
  withoutReport: number;
}

const LIBRARY_LIMIT = 1000;

export async function fetchDocumentLibrary(orgId: string): Promise<DocumentRecord[]> {
  const { data, error } = await supabase
    .from("candidate_evaluations")
    .select("id, job_posting_id, organization_id, candidate_name, candidate_email, cv_storage_path, ai_analysis, processing_status, error_message, created_at, updated_at")
    .eq("organization_id", orgId)
    .eq("processing_status", "completed")
    .order("created_at", { ascending: false })
    .limit(LIBRARY_LIMIT);
  if (error) throw error;
  return (data ?? []) as unknown as DocumentRecord[];
}

export function libraryStats(records: DocumentRecord[]): DocumentLibraryStats {
  const withReport = records.filter((r) => getDocumentReport(r) !== null).length;
  return { totalDocuments: records.length, withReport, withoutReport: records.length - withReport };
}

/** Documents whose report text contains the term. Order is the order of `records` (upload date). */
export function searchDocuments(records: DocumentRecord[], term: string): DocumentSearchHit[] {
  const hits: DocumentSearchHit[] = [];
  for (const record of records) {
    const report = getDocumentReport(record);
    if (!report) continue;
    const excerpts = searchReport(report, term);
    if (excerpts.length > 0) hits.push({ record, excerpts });
  }
  return hits;
}
