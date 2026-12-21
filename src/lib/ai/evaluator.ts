/**
 * evaluator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Multi-CV batch document analysis for single-file uploads.
 *
 * Analysis runs only on the server (`POST /api/batch/evaluate`), which verifies
 * the account and its B2B / Enterprise entitlement, bounds the batch, and rate
 * limits the caller. This module never calls OpenAI from the browser: not with a
 * stored BYOK key, not with an environment key, and not as a fallback after the
 * server refused the request. A refusal (sign-in, plan, rate limit, outage) is
 * surfaced to the user as an error and nothing is analyzed locally.
 *
 * The result for each document is an evidence report (see src/lib/b2b/evidenceReport.ts):
 * what the document states, with excerpts, next to the job requirements the customer wrote.
 * Nothing here scores, ranks or categorizes a person.
 */

import type { CandidateProfile, AnalyzedDocument } from '@/lib/schemas/candidate';
import type { EvidenceReport } from '@/lib/b2b/evidenceReport';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BatchAnalyzeOptions {
  candidates:   CandidateProfile[];
  jobContext?:  string;
  /** Job requirements as the customer wrote them, one per line or as a list. */
  requirements?: string[];
  userId?:      string;
  batchId?:     string;
  /** Called after the batch completes (progress: 0–1) */
  onProgress?:  (progress: number, analyzed: number, total: number) => void;
  /** Called once per document when its report is available */
  onItem?:      (document: AnalyzedDocument) => void;
}

export interface AnalysisResult {
  /** In the order the documents were sent. */
  documents: AnalyzedDocument[];
  /** True when some reports were built by searching the text instead of by the model. */
  partialTextSearch: boolean;
  message?: string;
}

/** A server-side refusal or failure. `code` is the server's error code when there is one. */
export class BatchEvaluationError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'BatchEvaluationError';
    this.code = code;
    this.status = status;
  }
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: 'Please sign in to analyze documents.',
  402: 'Document analysis needs an active Business plan.',
  403: 'Document analysis is not included in your current plan.',
  413: 'This batch is too large. Split it into smaller batches.',
  429: 'Too many requests. Please wait a moment and try again.',
};

// ─── Main analyzer ────────────────────────────────────────────────────────────

export async function analyzeDocumentsBatch(opts: BatchAnalyzeOptions): Promise<AnalysisResult> {
  if (opts.candidates.length === 0) return { documents: [], partialTextSearch: false };
  return analyzeViaApi(opts);
}

async function analyzeViaApi(opts: BatchAnalyzeOptions): Promise<AnalysisResult> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new BatchEvaluationError('auth_required', FALLBACK_MESSAGES[401], 401);
  }

  let res: Response;
  try {
    res = await fetch('/api/batch/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        candidates: opts.candidates,
        jobContext: opts.jobContext ?? '',
        requirements: opts.requirements ?? [],
        batchId: opts.batchId ?? '',
      }),
    });
  } catch {
    throw new BatchEvaluationError('network', 'Could not reach the analysis service. Check your connection and try again.', 0);
  }

  const payload = await res.json().catch(() => ({})) as {
    error?: string;
    message?: string;
    documents?: AnalyzedDocument[];
    fallback?: boolean;
  };

  if (!res.ok) {
    throw new BatchEvaluationError(
      payload.error || 'request_failed',
      payload.message || FALLBACK_MESSAGES[res.status] || 'Document analysis is unavailable right now. Please try again shortly.',
      res.status,
    );
  }
  if (!Array.isArray(payload.documents) || payload.documents.length === 0) {
    throw new BatchEvaluationError('empty', 'The analysis returned no results. Please try again.', res.status);
  }

  opts.onProgress?.(1, payload.documents.length, opts.candidates.length);
  payload.documents.forEach((d) => opts.onItem?.(d));
  return {
    documents: payload.documents,
    partialTextSearch: payload.fallback === true,
    message: payload.fallback ? payload.message : undefined,
  };
}

// ─── Supabase persistence ─────────────────────────────────────────────────────

export interface PersistBatchOptions {
  userId:    string;
  fileName:  string;
  fileType:  string;
  jobContext?: string;
  /** Parse-only intake has no report yet; analyzed documents carry theirs. */
  documents: Array<CandidateProfile & { report?: EvidenceReport }>;
}

export interface PersistBatchResult {
  batchId: string;
}

/** Best-effort cleanup of a batch the caller just created (the row is theirs; failures are ignored). */
async function removeBatch(batchId: string): Promise<void> {
  try {
    const client = supabase as unknown as { from: (table: string) => { delete: () => { eq: (column: string, value: string) => PromiseLike<unknown> } } };
    await client.from('batch_uploads').delete().eq('id', batchId);
  } catch {
    /* nothing more to do */
  }
}

/**
 * Stores a batch: one `batch_uploads` row and one `batch_candidates` row per document, with the document report in
 * `raw_data.evidence_report`. No evaluation rows are written: there is no score, rank or recommendation to store.
 */
export async function persistBatchResults(opts: PersistBatchOptions): Promise<PersistBatchResult> {
  const { userId, fileName, fileType, jobContext, documents } = opts;

  const { data: batch, error: batchErr } = await supabase
    .from('batch_uploads')
    .insert({
      user_id:          userId,
      file_name:        fileName,
      file_type:        fileType,
      total_candidates: documents.length,
      status:           'completed',
      job_context:      jobContext ?? null,
    })
    .select('id')
    .single();

  if (batchErr || !batch) throw new Error(`Failed to save batch: ${batchErr?.message}`);
  const batchId: string = batch.id as string;

  const candidateRows = documents.map(c => ({
    batch_id:         batchId,
    full_name:        c.fullName,
    title:            c.title ?? '',
    email:            c.email ?? null,
    location:         c.location ?? null,
    experience_years: c.experienceYears ?? 0,
    photo_url:        c.photoUrl ?? null,
    summary:          c.summary ?? '',
    skills:           c.skills ?? [],
    education:        c.education ?? null,
    work_history:     c.workHistory ?? [],
    raw_data:         ({
      rawContent: c.rawContent?.slice(0, 2000) ?? '',
      ...(c.report ? { evidence_report: c.report } : {}),
    }) as unknown as Json,
  }));

  const { data: savedCandidates, error: candErr } = await supabase
    .from('batch_candidates')
    .insert(candidateRows)
    .select('id');

  if (candErr || !savedCandidates) {
    // Do not leave an empty batch behind (best effort; the row belongs to the caller).
    await removeBatch(batchId);
    throw new Error(`Failed to save documents: ${candErr?.message}`);
  }
  if (savedCandidates.length !== documents.length) {
    await removeBatch(batchId);
    throw new Error('Failed to save documents: the number of saved rows does not match.');
  }

  return { batchId };
}
