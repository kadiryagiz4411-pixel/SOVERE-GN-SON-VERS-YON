/**
 * User-scoped saved CV library (original CVs + separately saved tailored CVs).
 *
 * Isolation & preservation guarantees:
 * - Strictly scoped by authenticated userId (unauthenticated callers cannot read
 *   or access any protected saved CVs).
 * - Never silently replaces or overwrites an existing saved original CV.
 * - Saving a tailored CV always creates a distinct `kind: 'tailored'` entry.
 */

export type SavedCvKind = 'original' | 'tailored';

export interface SavedCvRecord {
  id: string;
  ownerId: string;
  label: string;
  kind: SavedCvKind;
  text: string;
  fileName?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  jobUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_PREFIX = 'sovereign_saved_cvs_v1_';
const MAX_SAVED_CVS_PER_USER = 25;

function opaqueOwnerSuffix(userId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i += 1) {
    hash ^= userId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function keyFor(userId: string): string {
  return `${STORAGE_PREFIX}${opaqueOwnerSuffix(userId)}`;
}

function readRawList(userId: string): SavedCvRecord[] {
  if (!userId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedCvRecord =>
        Boolean(item && typeof item === 'object' && item.ownerId === userId && typeof item.id === 'string' && typeof item.text === 'string'),
    );
  } catch {
    return [];
  }
}

function writeRawList(userId: string, list: SavedCvRecord[]): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(list.slice(0, MAX_SAVED_CVS_PER_USER)));
  } catch {
    /* storage quota / private mode */
  }
}

function newCvId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fallback */ }
  return `cv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** List all saved CVs belonging strictly to `userId`. Returns [] for guests / null userId. */
export function listSavedCvs(userId: string | null | undefined): SavedCvRecord[] {
  if (!userId) return [];
  return readRawList(userId).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** Read a single saved CV only if it belongs to `userId`. Returns null on mismatch. */
export function getSavedCvById(userId: string | null | undefined, cvId: string): SavedCvRecord | null {
  if (!userId || !cvId) return null;
  const record = readRawList(userId).find((item) => item.id === cvId);
  if (!record || record.ownerId !== userId) return null;
  return record;
}

/** Save an uploaded or authored original CV without overwriting any previously saved CV. */
export function saveOriginalCv(
  userId: string | null | undefined,
  input: { label: string; text: string; fileName?: string | null },
): SavedCvRecord | null {
  if (!userId) return null;
  const text = String(input.text || '').trim();
  if (text.length < 20) return null;
  const existing = readRawList(userId);
  const now = new Date().toISOString();
  const label = String(input.label || input.fileName || 'Saved CV').trim().slice(0, 120) || 'Saved CV';

  // Avoid creating exact duplicate copies of the exact same original text
  const identical = existing.find((item) => item.kind === 'original' && item.text.trim() === text);
  if (identical) return identical;

  const record: SavedCvRecord = {
    id: newCvId(),
    ownerId: userId,
    label,
    kind: 'original',
    text,
    fileName: input.fileName || null,
    createdAt: now,
    updatedAt: now,
  };
  writeRawList(userId, [record, ...existing]);
  return record;
}

/** Save a job-tailored CV as a separate record. NEVER overwrites any original CV. */
export function saveTailoredCv(
  userId: string | null | undefined,
  input: {
    text: string;
    jobTitle?: string | null;
    companyName?: string | null;
    jobUrl?: string | null;
    label?: string;
  },
): SavedCvRecord | null {
  if (!userId) return null;
  const text = String(input.text || '').trim();
  if (text.length < 20) return null;
  const existing = readRawList(userId);
  const now = new Date().toISOString();
  const rolePart = String(input.jobTitle || 'Tailored Role').trim();
  const companyPart = input.companyName && input.companyName !== 'Not specified'
    ? ` — ${String(input.companyName).trim()}`
    : '';
  const label = (input.label?.trim() || `${rolePart}${companyPart} (Tailored)`).slice(0, 140);

  const record: SavedCvRecord = {
    id: newCvId(),
    ownerId: userId,
    label,
    kind: 'tailored',
    text,
    jobTitle: input.jobTitle || null,
    companyName: input.companyName || null,
    jobUrl: input.jobUrl || null,
    createdAt: now,
    updatedAt: now,
  };
  writeRawList(userId, [record, ...existing]);
  return record;
}

/** Remove a saved CV strictly owned by `userId`. */
export function deleteSavedCv(userId: string | null | undefined, cvId: string): boolean {
  if (!userId || !cvId) return false;
  const existing = readRawList(userId);
  const next = existing.filter((item) => !(item.id === cvId && item.ownerId === userId));
  if (next.length === existing.length) return false;
  writeRawList(userId, next);
  return true;
}
