/**
 * batchProposalService.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Batch proposal generation for B2B / Agency users.
 *
 * STATUS (Phase 1.1): execution is DISABLED (fail closed).
 *
 * This service used to run the whole batch in the browser: it called OpenAI
 * directly, decided whether the user could afford it from a client-side balance
 * (`hasEnoughCredits`), skipped credits on a client-side BYOK flag, and charged
 * afterwards through the client-callable `deduct_monthly_credit` RPC. None of
 * that can be trusted, so none of it runs any more.
 *
 * No existing verified server endpoint reserves credits atomically for a batch
 * of agency-profile proposals (`/api/proposal` produces a single proposal with a
 * different prompt and output shape, and `/api/batch/evaluate` evaluates
 * candidates, it does not write proposals). Until a server-side batch endpoint
 * with an atomic reservation exists, `runBatchProposals` refuses to start.
 *
 * The data model, the batch UI contract and the CSV helpers are unchanged, so
 * existing queues and candidate data keep working and re-enabling only requires
 * a server endpoint.
 */

import { BATCH_PROPOSALS_UNAVAILABLE_MESSAGE } from '@/lib/paidOperations';
import { csvQuotedCell } from '@/lib/spreadsheetSafe';

export { BATCH_PROPOSALS_UNAVAILABLE_MESSAGE };

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_ITEMS = 20;

/** Flip only when a verified server-side batch endpoint with atomic reservation exists. */
const BATCH_PROPOSALS_ENABLED = false;

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AgencyProfile {
  /** Agency / company name shown in prompts */
  name: string;
  /** Tech stack / service offerings */
  techStack: string;
  /** Notable case studies or portfolio highlights */
  caseStudies: string;
  /** Portfolio / website URL */
  portfolioUrl?: string;
}

export type JobStatus = 'pending' | 'running' | 'done' | 'error';

export interface BatchJob {
  id: string;
  index: number;
  jobDescription: string;
  status: JobStatus;
  /** Generated proposal text (3 paragraphs) */
  proposal?: string;
  /** Match score 0–100 */
  matchScore?: number;
  /** Core client problem extracted by the LLM */
  clientProblem?: string;
  errorMessage?: string;
}

export interface BatchResult {
  jobs: BatchJob[];
  /** Always false: no client-side BYOK path remains. */
  usedByok: boolean;
  /** Credits deducted by this call (always 0: the client never charges). */
  creditsUsed: number;
}

export interface BatchOptions {
  userId: string;
  jobDescriptions: string[];
  agencyProfile: AgencyProfile;
  /** Called each time a job's status changes — drives the live queue UI */
  onProgress?: (jobs: BatchJob[]) => void;
}

export class BatchProposalsUnavailableError extends Error {
  status = 503;
  constructor(message = BATCH_PROPOSALS_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'BatchProposalsUnavailableError';
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function isBatchProposalsAvailable(): boolean {
  return BATCH_PROPOSALS_ENABLED;
}

/**
 * Refuses to run. Validation errors still surface first so the existing form
 * feedback is unchanged; nothing is generated, no key is read, no request is
 * sent and no credit is touched.
 */
export async function runBatchProposals(options: BatchOptions): Promise<BatchResult> {
  const jds = options.jobDescriptions
    .map((j) => j.trim())
    .filter(Boolean)
    .slice(0, MAX_ITEMS);

  if (jds.length === 0) throw new Error('Please provide at least one job description.');

  throw new BatchProposalsUnavailableError();
}

// ─── CSV export helper ────────────────────────────────────────────────────────

export function exportBatchToCsv(jobs: BatchJob[]): string {
  const header = ['#', 'Status', 'Match Score', 'Client Problem', 'Proposal'].join(',');
  const rows = jobs.map((j) => {
    const esc = (s: string) => csvQuotedCell(s);
    return [
      j.index + 1,
      j.status,
      j.matchScore ?? '',
      esc(j.clientProblem ?? ''),
      esc(j.proposal ?? j.errorMessage ?? ''),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

export function downloadBatchCsv(jobs: BatchJob[], filename = 'batch-proposals.csv'): void {
  const csv = exportBatchToCsv(jobs);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
