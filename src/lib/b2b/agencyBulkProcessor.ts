/**
 * Safe, deduplicated batch processor for Agency Job-URL Bulk CV Intelligence.
 *
 * Guarantees:
 * - Zero duplicate candidate_evaluations records during reprocessing or retries.
 * - Strict organization isolation: Talent Pool CVs must belong to `orgId` and
 *   any storage path outside `${orgId}/...` is refused via pathBelongsToOrganization.
 * - Enforces MAX_BULK_UPLOAD_FILES from src/config/b2bLimits.ts via admitBulkFiles.
 * - Supports automatic retry/backoff on transient 429 rate-limit responses and
 *   partial-failure recovery so one failed document never aborts the batch.
 */
import { MAX_BULK_UPLOAD_FILES } from '@/config/b2bLimits';
import { admitBulkFiles } from '@/lib/bulkQueueLimit';
import { pathBelongsToOrganization } from '@/services/b2b/documentDeletion';
import type { EvidenceReport } from '@/lib/b2b/evidenceReport';
import type { DocumentRecord, JobPosting } from '@/services/b2bEvaluationEngine';

export type AgencyBatchItemKind = 'upload' | 'talent_pool';

export type AgencyBatchItemStatus =
  | 'queued'
  | 'uploading'
  | 'extracting'
  | 'analyzing'
  | 'retrying'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export interface AgencyBatchItem {
  /** Stable idempotency key within the queue (prevents duplicate queueing & reprocessing). */
  key: string;
  kind: AgencyBatchItemKind;
  label: string;
  file?: File;
  sourceRecord?: DocumentRecord;
  status: AgencyBatchItemStatus;
  progress: number;
  evaluationId?: string;
  storagePath?: string | null;
  error?: string;
  attempts: number;
}

export interface ExistingEvalMatch {
  id: string;
  processing_status: DocumentRecord['processing_status'];
  cv_storage_path: string | null;
}

export interface AgencyBatchPorts {
  findExisting: (params: {
    orgId: string;
    jobId: string;
    storagePath?: string | null;
    label: string;
  }) => Promise<ExistingEvalMatch | null>;
  uploadFile: (file: File, orgId: string, jobId: string) => Promise<string>;
  createRecord: (params: {
    orgId: string;
    jobId: string;
    storagePath: string | null;
    label: string;
  }) => Promise<string>;
  resetRecordForRetry: (evaluationId: string, orgId: string) => Promise<void>;
  extractFileText: (file: File) => Promise<string>;
  downloadStoredText: (storagePath: string, orgId: string) => Promise<string>;
  evaluateDocument: (params: {
    evaluationId: string;
    cvText: string;
    jobPosting: JobPosting;
    requirements: string[];
    orgId: string;
  }) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

export function normalizeDocumentLabel(name: string): string {
  return String(name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140) || 'Document';
}

export function buildUploadItemKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `upload:${file.name.toLowerCase()}::${file.size}::${file.lastModified}`;
}

export function buildPoolItemKey(record: Pick<DocumentRecord, 'id' | 'cv_storage_path' | 'candidate_name'>): string {
  if (record.cv_storage_path) return `pool:path:${record.cv_storage_path}`;
  return `pool:id:${record.id}:${normalizeDocumentLabel(record.candidate_name).toLowerCase()}`;
}

/**
 * Deduplicates organization Talent Pool records so the same stored CV does not
 * appear multiple times in the picker when it was previously analyzed for several jobs.
 */
export function deduplicateTalentPoolRecords(records: DocumentRecord[], orgId: string): DocumentRecord[] {
  const seen = new Set<string>();
  const out: DocumentRecord[] = [];
  for (const record of records) {
    if (!record || record.organization_id !== orgId) continue;
    const key = record.cv_storage_path
      ? `path:${record.cv_storage_path}`
      : `name:${normalizeDocumentLabel(record.candidate_name).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(record);
  }
  return out;
}

/**
 * Reconstructs strictly factual text from a verified EvidenceReport when an
 * older Talent Pool document has no downloadable original file in storage.
 * Never invents facts or skills beyond what the verified report states.
 */
export function reconstructFactualTextFromReport(report: EvidenceReport): string {
  const lines: string[] = [];
  if (report.documentLabel) lines.push(report.documentLabel);
  if (report.skills.length > 0) {
    lines.push(`Skills: ${report.skills.map((s) => s.name).join(', ')}`);
    for (const skill of report.skills) {
      if (skill.excerpt) lines.push(skill.excerpt);
    }
  }
  if (report.experience.length > 0) {
    lines.push('Experience:');
    for (const role of report.experience) {
      const heading = [role.role, role.organization, role.period].filter(Boolean).join(' — ');
      if (heading) lines.push(heading);
      if (role.excerpt) lines.push(role.excerpt);
    }
  }
  if (report.qualifications.length > 0) {
    lines.push('Qualifications:');
    for (const q of report.qualifications) {
      if (q.item) lines.push(q.item);
      if (q.excerpt) lines.push(q.excerpt);
    }
  }
  for (const req of report.requirements) {
    if (req.status === 'no_evidence_found') continue;
    for (const ev of req.evidence) {
      if (ev.excerpt) lines.push(ev.excerpt);
    }
  }
  return [...new Set(lines.map((l) => l.trim()).filter(Boolean))].join('\n').slice(0, 12_000);
}

/**
 * Admits newly dropped files and Talent Pool selections into an existing batch
 * without duplicating keys or exceeding MAX_BULK_UPLOAD_FILES.
 */
export function mergeBatchItems(
  existing: AgencyBatchItem[],
  incoming: AgencyBatchItem[],
  maxItems: number = MAX_BULK_UPLOAD_FILES,
): { items: AgencyBatchItem[]; added: number; duplicatesSkipped: number; capRejected: number } {
  const existingKeys = new Set(existing.map((item) => item.key));
  const uniqueIncoming: AgencyBatchItem[] = [];
  let duplicatesSkipped = 0;

  for (const item of incoming) {
    if (existingKeys.has(item.key)) {
      duplicatesSkipped += 1;
      continue;
    }
    existingKeys.add(item.key);
    uniqueIncoming.push(item);
  }

  const admitted = admitBulkFiles(existing.length, uniqueIncoming, maxItems);
  return {
    items: [...existing, ...admitted.accepted],
    added: admitted.accepted.length,
    duplicatesSkipped,
    capRejected: admitted.rejected,
  };
}

function isRateLimitError(message: string): boolean {
  return /\b429\b|too many analyses|rate limit|please wait a minute/i.test(message);
}

export interface RunAgencyBatchOptions {
  items: AgencyBatchItem[];
  jobPosting: JobPosting;
  requirements: string[];
  orgId: string;
  concurrency?: number;
  maxRateLimitRetries?: number;
  reprocessCompleted?: boolean;
  signal?: AbortSignal;
  ports: AgencyBatchPorts;
  readReportFallback?: (record: DocumentRecord) => EvidenceReport | null;
  onUpdate: (key: string, patch: Partial<AgencyBatchItem>) => void;
}

/**
 * Processes all queued/failed items in the batch with bounded concurrency,
 * zero DB row duplication, strict org isolation, and partial-failure recovery.
 */
export async function runAgencyBatch(options: RunAgencyBatchOptions): Promise<{
  completed: number;
  skipped: number;
  failed: number;
  cancelled: number;
}> {
  const {
    items,
    jobPosting,
    requirements,
    orgId,
    concurrency = 3,
    maxRateLimitRetries = 1,
    reprocessCompleted = false,
    signal,
    ports,
    readReportFallback,
    onUpdate,
  } = options;

  const sleep = ports.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const targets = items.filter((it) => it.status === 'queued' || it.status === 'failed' || it.status === 'cancelled');

  let completed = 0;
  let skipped = 0;
  let failed = 0;
  let cancelled = 0;
  let cursor = 0;

  async function processOne(item: AgencyBatchItem): Promise<void> {
    if (signal?.aborted) {
      cancelled += 1;
      onUpdate(item.key, { status: 'cancelled' });
      return;
    }

    const attempts = (item.attempts || 0) + 1;
    onUpdate(item.key, { attempts, error: undefined });

    try {
      // Cross-org isolation check for Talent Pool items
      if (item.kind === 'talent_pool') {
        if (!item.sourceRecord || item.sourceRecord.organization_id !== orgId) {
          throw new Error('Document does not belong to the active organization.');
        }
        if (
          item.sourceRecord.cv_storage_path
          && !pathBelongsToOrganization(item.sourceRecord.cv_storage_path, orgId)
        ) {
          throw new Error('Document storage path is outside the active organization.');
        }
      }

      // 1. Resolve storage path & check for existing evaluation row (zero duplication)
      let storagePath: string | null = item.storagePath ?? item.sourceRecord?.cv_storage_path ?? null;
      let evaluationId: string | undefined = item.evaluationId;

      if (!evaluationId) {
        const existing = await ports.findExisting({
          orgId,
          jobId: jobPosting.id,
          storagePath,
          label: item.label,
        });
        if (existing) {
          evaluationId = existing.id;
          storagePath = existing.cv_storage_path ?? storagePath;
          if (existing.processing_status === 'completed' && !reprocessCompleted) {
            skipped += 1;
            onUpdate(item.key, {
              status: 'skipped',
              progress: 100,
              evaluationId,
              storagePath,
            });
            return;
          }
          await ports.resetRecordForRetry(evaluationId, orgId);
        }
      } else {
        await ports.resetRecordForRetry(evaluationId, orgId);
      }

      if (signal?.aborted) {
        cancelled += 1;
        onUpdate(item.key, { status: 'cancelled' });
        return;
      }

      // 2. Upload only if new file without an existing storagePath
      if (item.kind === 'upload' && !storagePath) {
        if (!item.file) throw new Error('Missing file for upload.');
        onUpdate(item.key, { status: 'uploading', progress: 15 });
        storagePath = await ports.uploadFile(item.file, orgId, jobPosting.id);
        onUpdate(item.key, { storagePath, progress: 35 });
      }

      // 3. Create DB record only if not already existing for this (org, job, document)
      if (!evaluationId) {
        evaluationId = await ports.createRecord({
          orgId,
          jobId: jobPosting.id,
          storagePath,
          label: item.label,
        });
        onUpdate(item.key, { evaluationId, progress: 45 });
      }

      if (signal?.aborted) {
        cancelled += 1;
        onUpdate(item.key, { status: 'cancelled', evaluationId, storagePath });
        return;
      }

      // 4. Extract CV text (strictly from the org's own file or verified stored report)
      onUpdate(item.key, { status: 'extracting', progress: 55, evaluationId, storagePath });
      let cvText = '';
      if (item.kind === 'upload' && item.file) {
        cvText = await ports.extractFileText(item.file);
      } else if (item.kind === 'talent_pool' && item.sourceRecord) {
        if (storagePath && pathBelongsToOrganization(storagePath, orgId)) {
          try {
            cvText = await ports.downloadStoredText(storagePath, orgId);
          } catch {
            cvText = '';
          }
        }
        if (cvText.trim().length < 20 && readReportFallback) {
          const prevReport = readReportFallback(item.sourceRecord);
          if (prevReport) {
            cvText = reconstructFactualTextFromReport(prevReport);
          }
        }
      }

      if (cvText.trim().length < 20) {
        throw new Error('Could not extract readable text from this CV.');
      }

      // 5. Evaluate with bounded retry on transient 429 rate limits
      let evalAttempt = 0;
      while (true) {
        if (signal?.aborted) {
          cancelled += 1;
          onUpdate(item.key, { status: 'cancelled', evaluationId, storagePath });
          return;
        }
        onUpdate(item.key, {
          status: evalAttempt > 0 ? 'retrying' : 'analyzing',
          progress: evalAttempt > 0 ? 70 : 75,
          evaluationId,
          storagePath,
        });
        try {
          await ports.evaluateDocument({
            evaluationId,
            cvText,
            jobPosting,
            requirements,
            orgId,
          });
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (isRateLimitError(msg) && evalAttempt < maxRateLimitRetries) {
            evalAttempt += 1;
            await sleep(2500 * evalAttempt);
            continue;
          }
          throw err;
        }
      }

      completed += 1;
      onUpdate(item.key, {
        status: 'done',
        progress: 100,
        evaluationId,
        storagePath,
        error: undefined,
      });
    } catch (err) {
      failed += 1;
      onUpdate(item.key, {
        status: 'failed',
        progress: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, targets.length || 1));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < targets.length) {
      const idx = cursor;
      cursor += 1;
      await processOne(targets[idx]);
    }
  });

  await Promise.all(workers);
  return { completed, skipped, failed, cancelled };
}
