import { supabase, getSupabaseUrl, getSupabaseAnonKey } from "@/integrations/supabase/client";
import { readStoredReport, type EvidenceReport } from "@/lib/b2b/evidenceReport";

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
  if (file.type === "text/plain") {
    return await file.text();
  }

  if (file.type === "application/pdf") {
    // Read as ArrayBuffer and extract text via basic byte parsing
    // For production, a proper PDF parser (pdf.js) would be ideal;
    // this lightweight approach extracts readable text tokens.
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let text = "";
    for (let i = 0; i < bytes.length - 1; i++) {
      const c = bytes[i];
      if (c >= 0x20 && c < 0x7f) {
        text += String.fromCharCode(c);
      } else if (c === 0x0a || c === 0x0d) {
        text += "\n";
      }
    }
    // Remove PDF control noise, keep readable lines
    return text
      .split("\n")
      // eslint-disable-next-line no-control-regex -- drops lines made only of control characters on purpose
      .filter(line => line.trim().length > 3 && !/^[\x00-\x1f]*$/.test(line))
      .join("\n")
      .substring(0, 8000);
  }

  if (file.type.includes("wordprocessingml")) {
    // DOCX is a zip — extract XML text content
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const wordDoc = zip.file("word/document.xml");
    if (!wordDoc) return file.name;
    const xml = await wordDoc.async("text");
    return xml
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .substring(0, 8000);
  }

  return file.name;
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

// ─── Create evaluation record ─────────────────────────────────────────────────

export async function createEvaluationRecord(params: {
  jobPostingId: string;
  organizationId: string;
  cvStoragePath: string;
  fileName: string;
}): Promise<string> {
  const { data, error } = await supabase
    .from("candidate_evaluations")
    .insert({
      job_posting_id: params.jobPostingId,
      organization_id: params.organizationId,
      cv_storage_path: params.cvStoragePath,
      candidate_name: params.fileName.replace(/\.[^.]+$/, "").replace(/[_-]/g, " "),
      processing_status: "pending",
    })
    .select("id")
    .single();

  if (error) throw error;
  return data.id;
}

// ─── Trigger AI evaluation ────────────────────────────────────────────────────

export async function triggerAIEvaluation(params: {
  evaluationId: string;
  cvText: string;
  jobPosting: JobPosting;
  orgId: string;
}): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;

  // Diagnostic — surfaces auth state in the console for debugging.
  const userEmail = sessionData.session?.user?.email;
  console.log('[Auth Check]', { component: 'triggerAIEvaluation', userId: sessionData.session?.user?.id, email: userEmail, hasSession: !!token });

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
      org_id: params.orgId,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => `HTTP ${response.status}`);
    if (response.status === 401) {
      throw new Error('Authentication failed (401) — please sign out and sign back in, then retry.');
    }
    throw new Error(errText);
  }
}

// ─── Bulk processing pipeline ─────────────────────────────────────────────────

export interface BulkProcessOptions {
  files: File[];
  jobPosting: JobPosting;
  orgId: string;
  concurrency?: number;
  onItemUpdate: (index: number, update: Partial<UploadQueueItem>) => void;
}

export async function processBulkCVs(options: BulkProcessOptions): Promise<void> {
  const { files, jobPosting, orgId, concurrency = 4, onItemUpdate } = options;
  const queue = new ConcurrencyQueue(concurrency);

  const tasks = files.map((file, index) =>
    queue.add(async () => {
      try {
        // 1. Upload
        onItemUpdate(index, { status: "uploading", progress: 5 });
        const storagePath = await uploadCV(file, orgId, jobPosting.id, (pct) => {
          onItemUpdate(index, { progress: Math.round(pct * 0.4) });
        });

        // 2. Create DB record
        onItemUpdate(index, { progress: 45 });
        const evalId = await createEvaluationRecord({
          jobPostingId: jobPosting.id,
          organizationId: orgId,
          cvStoragePath: storagePath,
          fileName: file.name,
        });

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
