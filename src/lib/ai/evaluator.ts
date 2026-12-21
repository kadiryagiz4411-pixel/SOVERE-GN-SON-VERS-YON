/**
 * evaluator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Multi-CV batch evaluator & ranker for single-file uploads.
 *
 * Evaluation runs only on the server (`POST /api/batch/evaluate`), which verifies
 * the account and its B2B / Enterprise entitlement, bounds the batch, and rate
 * limits the caller. This module never calls OpenAI from the browser: not with a
 * stored BYOK key, not with an environment key, and not as a fallback after the
 * server refused the request. A refusal (sign-in, plan, rate limit, outage) is
 * surfaced to the user as an error and nothing is scored locally.
 *
 * Candidates the server could not score with the model come back labelled
 * `scoreSource: 'heuristic'`; they are never presented as AI output.
 */

import {
  type CandidateProfile,
  type RankedCandidate,
} from '@/lib/schemas/candidate';
import { supabase } from '@/integrations/supabase/client';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BatchEvaluateOptions {
  candidates:   CandidateProfile[];
  jobContext?:  string;
  userId?:      string;
  batchId?:     string;
  /** Called after the batch completes (progress: 0–1) */
  onProgress?:  (progress: number, evaluated: number, total: number) => void;
  /** Stream a candidate as soon as it is scored */
  onItem?:      (candidate: RankedCandidate) => void;
}

export interface EvaluatorResult {
  rankedCandidates: RankedCandidate[];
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
  401: 'Please sign in to evaluate candidates.',
  402: 'Candidate evaluation needs an active Business plan.',
  403: 'Candidate evaluation is not included in your current plan.',
  413: 'This batch is too large. Split it into smaller batches.',
  429: 'Too many requests. Please wait a moment and try again.',
};

// ─── Main evaluator ───────────────────────────────────────────────────────────

export async function evaluateCandidatesBatch(opts: BatchEvaluateOptions): Promise<EvaluatorResult> {
  if (opts.candidates.length === 0) return { rankedCandidates: [] };
  return evaluateViaApi(opts);
}

async function evaluateViaApi(opts: BatchEvaluateOptions): Promise<EvaluatorResult> {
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
        batchId: opts.batchId ?? '',
      }),
    });
  } catch {
    throw new BatchEvaluationError('network', 'Could not reach the evaluation service. Check your connection and try again.', 0);
  }

  const payload = await res.json().catch(() => ({})) as {
    error?: string;
    message?: string;
    rankedCandidates?: RankedCandidate[];
  };

  if (!res.ok) {
    throw new BatchEvaluationError(
      payload.error || 'request_failed',
      payload.message || FALLBACK_MESSAGES[res.status] || 'Candidate evaluation is unavailable right now. Please try again shortly.',
      res.status,
    );
  }
  if (!Array.isArray(payload.rankedCandidates) || payload.rankedCandidates.length === 0) {
    throw new BatchEvaluationError('empty', 'The evaluation returned no results. Please try again.', res.status);
  }

  opts.onProgress?.(1, payload.rankedCandidates.length, opts.candidates.length);
  payload.rankedCandidates.forEach((c) => opts.onItem?.(c));
  return { rankedCandidates: payload.rankedCandidates };
}

// ─── Supabase persistence ─────────────────────────────────────────────────────

export interface PersistBatchOptions {
  userId:           string;
  fileName:         string;
  fileType:         string;
  jobContext?:      string;
  rankedCandidates: RankedCandidate[];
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

export async function persistBatchResults(opts: PersistBatchOptions): Promise<PersistBatchResult> {
  const { userId, fileName, fileType, jobContext, rankedCandidates } = opts;

  // 1. Insert batch_upload record
  const { data: batch, error: batchErr } = await supabase
    .from('batch_uploads')
    .insert({
      user_id:          userId,
      file_name:        fileName,
      file_type:        fileType,
      total_candidates: rankedCandidates.length,
      status:           'completed',
      job_context:      jobContext ?? null,
    })
    .select('id')
    .single();

  if (batchErr || !batch) throw new Error(`Failed to save batch: ${batchErr?.message}`);
  const batchId: string = batch.id as string;

  // 2. Insert candidates
  const candidateRows = rankedCandidates.map(c => ({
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
    raw_data:         { rawContent: c.rawContent?.slice(0, 2000) ?? '' },
  }));

  const { data: savedCandidates, error: candErr } = await supabase
    .from('batch_candidates')
    .insert(candidateRows)
    .select('id');

  if (candErr || !savedCandidates) {
    // Do not leave an empty batch behind (best effort; the row belongs to the caller).
    await removeBatch(batchId);
    throw new Error(`Failed to save candidates: ${candErr?.message}`);
  }
  if (savedCandidates.length !== rankedCandidates.length) {
    await removeBatch(batchId);
    throw new Error('Failed to save candidates: the number of saved rows does not match.');
  }

  // 3. Insert evaluations (map by rank position)
  const evalRows = rankedCandidates.map((c, i) => ({
    candidate_id:       (savedCandidates[i] as Record<string, unknown>)?.id as string,
    batch_id:           batchId,
    overall_score:      c.overallScore,
    rank_position:      c.rankPosition,
    why_this_candidate: c.whyThisCandidate,
    key_strengths:      c.keyStrengths,
    missing_skills:     c.missingSkills,
    recommendation:     c.recommendation,
  }));

  const { error: evalErr } = await supabase.from('batch_evaluations').insert(evalRows);
  if (evalErr) {
    // Scores that were not stored must not be reported as saved.
    await removeBatch(batchId);
    throw new Error(`Failed to save evaluations: ${evalErr.message}`);
  }

  return { batchId };
}
