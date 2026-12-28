import { supabase, getSupabaseUrl, getSupabaseAnonKey } from "@/integrations/supabase/client";
import { readDocumentText } from "@/lib/documentText";
import { readStoredReport, type EvidenceReport } from "@/lib/b2b/evidenceReport";
import {
  CV_BUCKET, deleteBatchWithPorts, deleteDocumentWithPorts, mayDeleteDocuments, pathBelongsToOrganization,
  type BatchDeletionOutcome, type DeletionOutcome, type DeletionPorts, type StoredDocumentRef,
} from "@/services/b2b/documentDeletion";

// ─── Type Definitions ────────────────────────────────────────────────────────

/**
 * What is stored for one uploaded document: the evidence report produced by `b2b-evaluate-cv`
 * (see src/lib/b2b/evidenceReport.ts). Older records may hold fields from earlier versions of the product;
 * those are never read by the app (`readStoredReport` ignores them) and are not shown as findings.
 */
export interface StoredAnalysis {
  schema_version?: string;
  evidence_report?: EvidenceReport;
  [legacyKey: string]: unknown;
}

/** One uploaded document and its analysis state. A label and a report: no score, no rank, no category. */
export interface DocumentRecord {
  id: string;
  job_posting_id: string;
  organization_id: string;
  /** Name stated in the document, or the file name. Only a label for the document. */
  candidate_name: string;
  candidate_email: string | null;
  cv_storage_path: string | null;
  ai_analysis: StoredAnalysis | null;
  processing_status: "pending" | "processing" | "completed" | "failed";
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** The current report of a record, or null for a record created before the evidence report existed. */
export function getDocumentReport(record: Pick<DocumentRecord, "ai_analysis">): EvidenceReport | null {
  return readStoredReport(record.ai_analysis);
}
export interface JobPosting {
  id: string;
  organization_id: string;
  title: string;
  description: string;
  required_skills: string[];
  nice_to_have_skills: string[];
  seniority_level: "junior" | "mid" | "senior" | "lead" | "executive";
  employment_type: "full_time" | "part_time" | "contract" | "freelance";
  location: string | null;
  created_by: string;
  is_active: boolean;
  candidate_count: number;
  created_at: string;
}

export interface UploadQueueItem {
  file: File;
  status: "queued" | "uploading" | "evaluating" | "done" | "error";
  progress: number;
  evaluationId?: string;
  error?: string;
  candidateName?: string;
}

// ─── Concurrency Queue ───────────────────────────────────────────────────────

export class ConcurrencyQueue {
  private running = 0;
  private queue: (() => Promise<void>)[] = [];

  constructor(private concurrency: number = 4) {}

  async add(task: () => Promise<void>): Promise<void> {
    if (this.running < this.concurrency) {
      this.running++;
      try {
        await task();
      } finally {
        this.running--;
        this.next();
      }
    } else {
      await new Promise<void>((resolve, reject) => {
        this.queue.push(async () => {
          try {
            await task();
            resolve();
          } catch (e) {
            reject(e);
          }
        });
      });
    }
  }

  private next() {
    if (this.queue.length > 0 && this.running < this.concurrency) {
      const next = this.queue.shift()!;
      this.running++;
      next().finally(() => {
        this.running--;
        this.next();
      });
    }
  }
}

// ─── PDF/DOCX Text Extraction ────────────────────────────────────────────────

export async function extractTextFromFile(file: File): Promise<string> {
  const text = await readDocumentText(file);
  return text.slice(0, 12000);
}

// ─── Upload single CV to storage ─────────────────────────────────────────────

export async function uploadCV(
  file: File,
  orgId: string,
  jobId: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${orgId}/${jobId}/${Date.now()}_${safeName}`;

  onProgress?.(10);

  const { data, error } = await supabase.storage
    .from("organization-cvs")
    .upload(path, file, { upsert: false, contentType: file.type });

  if (error) throw error;
  onProgress?.(100);
  return data.path;
}

// ─── Delete a document, or a whole single-file batch ─────────────────────────
// The logic (order of steps, failure handling) lives in src/services/b2b/documentDeletion.ts and is tested without a
// network. Here it is wired to the signed-in user's own session, so every query is still subject to row-level security.

const deletionPorts: DeletionPorts = {
  async getUserId() {
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
  },
  async getMemberRole(organizationId, userId) {
    const { data, error } = await supabase
      .from("organization_members")
      .select("role")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    return data ? String((data as { role?: string }).role ?? "") : null;
  },
  async findDocument(id, organizationId) {
    const { data, error } = await supabase
      .from("candidate_evaluations")
      .select("id, organization_id, cv_storage_path")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) throw error;
    return (data as StoredDocumentRef | null) ?? null;
  },
  async removeFile(path) {
    const { data, error } = await supabase.storage.from(CV_BUCKET).remove([path]);
    if (error) throw error;
    const removed = Array.isArray(data) ? data.length : 0;
    if (removed > 0) return removed;
    // Storage answers "nothing removed" both when the file is gone and when a policy refused. Look for the file
    // before treating it as gone, so a refused removal is never mistaken for a finished one.
    const slash = path.lastIndexOf("/");
    const { data: listed, error: listError } = await supabase.storage
      .from(CV_BUCKET)
      .list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 10 });
    if (listError) throw listError;
    if ((listed ?? []).some((o) => o.name === path.slice(slash + 1))) throw new Error("storage refused the removal");
    return 0;
  },
  async deleteRow(id, organizationId) {
    const { data, error } = await supabase
      .from("candidate_evaluations")
      .delete()
      .eq("id", id)
      .eq("organization_id", organizationId)
      .select("id");
    if (error) throw error;
    return data?.length ?? 0;
  },
  async clearStoragePath(id, organizationId) {
    const { error } = await supabase
      .from("candidate_evaluations")
      .update({ cv_storage_path: null })
      .eq("id", id)
      .eq("organization_id", organizationId);
    if (error) throw error;
  },
};

/** Whether the signed-in user holds a role that may delete the organization's documents (owner or hr_manager). */
export async function canDeleteDocuments(organizationId: string): Promise<boolean> {
  try {
    const userId = await deletionPorts.getUserId();
    if (!userId) return false;
    return mayDeleteDocuments(await deletionPorts.getMemberRole(organizationId, userId));
  } catch {
    return false;
  }
}

/**
 * Deletes one uploaded document: its original file in the private `organization-cvs` bucket and the row that holds
 * its report (for records made by earlier versions, the stored score columns and search vector are on the same row
 * and go with it). Throws DocumentDeletionError with a safe message; resolves with `not_found` when the document is
 * already gone or not visible to the caller.
 */
export function deleteDocumentRecord(record: Pick<DocumentRecord, "id" | "organization_id">): Promise<DeletionOutcome> {
  return deleteDocumentWithPorts(deletionPorts, record);
}

/** Deletes a single-file batch the signed-in user uploaded, with its documents, evaluation rows, share links and decisions (cascade). */
export function deleteBatchUpload(batchId: string): Promise<BatchDeletionOutcome> {
  return deleteBatchWithPorts({
    getUserId: deletionPorts.getUserId,
    async deleteOwnBatch(id, userId) {
      const { data, error } = await supabase.from("batch_uploads").delete().eq("id", id).eq("user_id", userId).select("id");
      if (error) throw error;
      return data?.length ?? 0;
    },
  }, batchId);
}

// ─── Create evaluation record ─────────────────────────────────────────────────

export async function createEvaluationRecord(params: {
  jobPostingId: string;
  organizationId: string;
  cvStoragePath: string | null;
  fileName: string;
}): Promise<string> {
  const { data, error } = await supabase
    .from("candidate_evaluations")
    .insert({
      job_posting_id: params.jobPostingId,
      organization_id: params.organizationId,
      cv_storage_path: params.cvStoragePath,
      candidate_name: params.fileName
        .replace(/\.[^.]+$/, "")
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 140) || "Document",
      processing_status: "pending",
    })
    .select("id")
    .single();

  if (error) throw error;
  return data.id;
}

export async function findExistingEvaluationRecord(params: {
  organizationId: string;
  jobPostingId: string;
  cvStoragePath?: string | null;
  documentLabel: string;
}): Promise<{ id: string; processing_status: DocumentRecord["processing_status"]; cv_storage_path: string | null } | null> {
  if (params.cvStoragePath) {
    const { data, error } = await supabase
      .from("candidate_evaluations")
      .select("id, processing_status, cv_storage_path")
      .eq("organization_id", params.organizationId)
      .eq("job_posting_id", params.jobPostingId)
      .eq("cv_storage_path", params.cvStoragePath)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (data) return data as { id: string; processing_status: DocumentRecord["processing_status"]; cv_storage_path: string | null };
  }

  const normalizedLabel = params.documentLabel.trim();
  if (!normalizedLabel) return null;
  const { data, error } = await supabase
    .from("candidate_evaluations")
    .select("id, processing_status, cv_storage_path")
    .eq("organization_id", params.organizationId)
    .eq("job_posting_id", params.jobPostingId)
    .eq("candidate_name", normalizedLabel)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as { id: string; processing_status: DocumentRecord["processing_status"]; cv_storage_path: string | null } | null) ?? null;
}

export async function resetEvaluationRecordForRetry(evaluationId: string, organizationId: string): Promise<void> {
  const { error } = await supabase
    .from("candidate_evaluations")
    .update({
      processing_status: "pending",
      error_message: null,
    })
    .eq("id", evaluationId)
    .eq("organization_id", organizationId);
  if (error) throw error;
}

/** Downloads an organization's own private CV file and extracts text. Refuses any path outside orgId. */
export async function downloadOrgCvText(storagePath: string, organizationId: string): Promise<string> {
  if (!pathBelongsToOrganization(storagePath, organizationId)) {
    throw new Error("Storage path is outside the active organization.");
  }
  const { data, error } = await supabase.storage.from(CV_BUCKET).download(storagePath);
  if (error || !data) throw error ?? new Error("Could not download stored CV file.");
  const fileName = storagePath.split("/").pop() || "document.pdf";
  const file = new File([data], fileName, { type: data.type || "application/octet-stream" });
  return extractTextFromFile(file);
}

// ─── Trigger AI evaluation ────────────────────────────────────────────────────

export async function triggerAIEvaluation(params: {
  evaluationId: string;
  cvText: string;
  jobPosting: JobPosting;
  requirements?: string[];
  orgId: string;
}): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;

  // Diagnostic — surfaces auth state in the console for debugging.
  const userEmail = sessionData.session?.user?.email;
  console.log('[Auth Check]', { component: 'triggerAIEvaluation', userId: sessionData.session?.user?.id, hasSession: !!token });

  if (!token) {
    throw new Error('Please sign in to continue.');
  }

  const supabaseUrl = getSupabaseUrl();
  if (!supabaseUrl) {
    throw new Error('Configuration error: VITE_SUPABASE_URL is not set.');
  }

  const anonKey = getSupabaseAnonKey();

  console.log('[AI Engine Request]', { functionName: 'b2b-evaluate-cv', hasKey: !!anonKey, orgId: params.orgId });

  const response = await fetch(`${supabaseUrl}/functions/v1/b2b-evaluate-cv`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(anonKey ? { "apikey": anonKey } : {}),
    },
    body: JSON.stringify({
      evaluation_id: params.evaluationId,
      cv_text: params.cvText,
      job_title: params.jobPosting.title,
      job_description: params.jobPosting.description,
      required_skills: params.jobPosting.required_skills,
      requirements: params.requirements ?? params.jobPosting.nice_to_have_skills ?? [],
      org_id: params.orgId,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => `HTTP ${response.status}`);
    if (response.status === 401) {
      throw new Error('Authentication failed (401) — please sign out and sign back in, then retry.');
    }
    // The function answers { error, message }: show the message, not raw JSON.
    let message = errText;
    try {
      const parsed = JSON.parse(errText) as { message?: unknown };
      if (typeof parsed.message === "string" && parsed.message) message = parsed.message;
    } catch { /* keep the raw text */ }
    throw new Error(message);
  }
}

// ─── Bulk processing pipeline ─────────────────────────────────────────────────

export interface BulkProcessOptions {
  files: File[];
  jobPosting: JobPosting;
  orgId: string;
  concurrency?: number;
  signal?: AbortSignal;
  onItemUpdate: (index: number, update: Partial<UploadQueueItem>) => void;
}

export async function processBulkCVs(options: BulkProcessOptions): Promise<void> {
  const { files, jobPosting, orgId, concurrency = 4, signal, onItemUpdate } = options;
  const queue = new ConcurrencyQueue(concurrency);

  const tasks = files.map((file, index) =>
    queue.add(async () => {
      if (signal?.aborted) {
        onItemUpdate(index, { status: "queued", progress: 0 });
        return;
      }
      try {
        const documentLabel = file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 140) || "Document";
        const existing = await findExistingEvaluationRecord({
          organizationId: orgId,
          jobPostingId: jobPosting.id,
          documentLabel,
        });
        if (existing?.processing_status === "completed") {
          onItemUpdate(index, { status: "done", progress: 100, evaluationId: existing.id, candidateName: documentLabel });
          return;
        }

        // 1. Upload
        onItemUpdate(index, { status: "uploading", progress: 5 });
        const storagePath = existing?.cv_storage_path || await uploadCV(file, orgId, jobPosting.id, (pct) => {
          onItemUpdate(index, { progress: Math.round(pct * 0.4) });
        });

        // 2. Create DB record
        onItemUpdate(index, { progress: 45 });
        const evalId = existing?.id || await createEvaluationRecord({
          jobPostingId: jobPosting.id,
          organizationId: orgId,
          cvStoragePath: storagePath,
          fileName: file.name,
        });
        if (existing?.id) await resetEvaluationRecordForRetry(existing.id, orgId);

        // 3. Extract text
        onItemUpdate(index, { status: "evaluating", progress: 55, evaluationId: evalId });
        const cvText = await extractTextFromFile(file);

        // 4. AI evaluation
        onItemUpdate(index, { progress: 65 });
        await triggerAIEvaluation({ evaluationId: evalId, cvText, jobPosting, orgId });

        // 5. Fetch result
        const { data } = await supabase
          .from("candidate_evaluations")
          .select("candidate_name")
          .eq("id", evalId)
          .single();

        onItemUpdate(index, {
          status: "done",
          progress: 100,
          candidateName: data?.candidate_name,
        });
      } catch (err) {
        onItemUpdate(index, {
          status: "error",
          progress: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })
  );

  await Promise.all(tasks);
}

// ─── Fetch job postings for org ───────────────────────────────────────────────

export async function fetchJobPostings(orgId: string): Promise<JobPosting[]> {
  const { data, error } = await supabase
    .from("job_postings")
    .select("*")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as JobPosting[];
}

// ─── Fetch candidate evaluations ──────────────────────────────────────────────

export async function fetchDocumentRecords(jobPostingId: string): Promise<DocumentRecord[]> {
  const { data, error } = await supabase
    .from("candidate_evaluations")
    .select("*")
    .eq("job_posting_id", jobPostingId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as DocumentRecord[];
}

// ─── Create job posting ────────────────────────────────────────────────────────

export async function createJobPosting(params: {
  organizationId: string;
  title: string;
  description: string;
  requiredSkills: string[];
  niceToHaveSkills: string[];
  seniorityLevel: JobPosting["seniority_level"];
  employmentType: JobPosting["employment_type"];
  location?: string;
}): Promise<JobPosting> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("job_postings")
    .insert({
      organization_id: params.organizationId,
      title: params.title,
      description: params.description,
      required_skills: params.requiredSkills,
      nice_to_have_skills: params.niceToHaveSkills,
      seniority_level: params.seniorityLevel,
      employment_type: params.employmentType,
      location: params.location ?? null,
      created_by: user.id,
    })
    .select()
    .single();

  if (error) throw error;
  return data as unknown as JobPosting;
}

export async function updateJobPostingCriteria(params: {
  jobId: string;
  organizationId: string;
  title: string;
  description: string;
  requiredSkills: string[];
  niceToHaveSkills: string[];
  seniorityLevel: JobPosting["seniority_level"];
  employmentType: JobPosting["employment_type"];
  location?: string | null;
}): Promise<JobPosting> {
  const { data, error } = await supabase
    .from("job_postings")
    .update({
      title: params.title,
      description: params.description,
      required_skills: params.requiredSkills,
      nice_to_have_skills: params.niceToHaveSkills,
      seniority_level: params.seniorityLevel,
      employment_type: params.employmentType,
      location: params.location ?? null,
    })
    .eq("id", params.jobId)
    .eq("organization_id", params.organizationId)
    .select()
    .single();

  if (error) throw error;
  return data as unknown as JobPosting;
}
