/**
 * Safe client-side handoff for files parsed by QuickNavUpload.
 *
 * Stores parsed plain text briefly in sessionStorage (same-tab only, 5 min TTL,
 * size-bounded) and removes it immediately once consumed by CVBuilder or Dashboard.
 */

export type QuickUploadIntent = 'CV' | 'JOB_POSTINGS';

export interface QuickUploadPayload {
  fileName: string;
  text: string;
  intent: QuickUploadIntent;
  storedAt: number;
}

const STORAGE_KEY = 'sovereign_quick_upload_doc_v1';
const LEGACY_NAME_KEY = 'sovereign_quick_file_name';
const MAX_TEXT_CHARS = 50_000;
const TTL_MS = 5 * 60 * 1000;

export function resolveQuickUploadTarget(input: {
  intent: QuickUploadIntent;
  isAgency: boolean;
}): string {
  if (input.intent === 'JOB_POSTINGS') {
    return input.isAgency ? '/dashboard/proposals' : '/dashboard?source=quick-upload#workspace';
  }
  return input.isAgency ? '/dashboard/evaluator' : '/cv-builder?source=quick-upload';
}

export function saveQuickUploadDocument(
  payload: Omit<QuickUploadPayload, 'storedAt'>,
  storage: Pick<Storage, 'setItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
): QuickUploadPayload {
  const cleanText = String(payload.text || '').trim().slice(0, MAX_TEXT_CHARS);
  const record: QuickUploadPayload = {
    fileName: String(payload.fileName || 'document').slice(0, 200),
    text: cleanText,
    intent: payload.intent,
    storedAt: Date.now(),
  };
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(record));
      storage.setItem(LEGACY_NAME_KEY, record.fileName);
    } catch {
      /* ignore private-mode or quota errors */
    }
  }
  return record;
}

export function consumeQuickUploadDocument(
  expectedIntent?: QuickUploadIntent,
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  now = Date.now(),
): QuickUploadPayload | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  let parsed: Partial<QuickUploadPayload> | null = null;
  try {
    parsed = JSON.parse(raw) as Partial<QuickUploadPayload>;
  } catch {
    try { storage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }

  if (!parsed || typeof parsed.text !== 'string' || !parsed.text.trim()) {
    try { storage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }

  const storedAt = typeof parsed.storedAt === 'number' ? parsed.storedAt : 0;
  if (storedAt <= 0 || now - storedAt > TTL_MS) {
    try { storage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }

  const intent: QuickUploadIntent = parsed.intent === 'JOB_POSTINGS' ? 'JOB_POSTINGS' : 'CV';
  if (expectedIntent && intent !== expectedIntent) return null;

  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }

  return {
    fileName: typeof parsed.fileName === 'string' ? parsed.fileName : 'document',
    text: parsed.text.slice(0, MAX_TEXT_CHARS),
    intent,
    storedAt,
  };
}
