/**
 * Allowlisted public fields for a user-published analysis summary.
 * Raw documents, files, emails, phones and account identifiers are removed.
 */

export const SHARE_DISCLAIMER =
  'This is a document comparison the owner chose to share. It is not a hiring decision, a ranking of a person, or a prediction of an employer outcome.';

export interface ShareDraftInput {
  tool?: unknown;
  advisoryLabel?: unknown;
  summary?: unknown;
  matched?: unknown;
  missing?: unknown;
  includeExcerpt?: unknown;
  excerpt?: unknown;
}

export interface PublicSharePayload {
  tool: 'document_match';
  advisoryLabel: string;
  summary: string;
  matched: string[];
  missing: string[];
  excerpt: string | null;
  disclaimer: string;
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
/** Match UUIDs even when they touch underscores or other punctuation that `\b` treats as a word character. */
const UUID_RE = /(^|[^0-9a-f])([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-f])/gi;

export function redactPrivateText(value: string, max: number): string {
  return value
    .replace(EMAIL_RE, '[removed]')
    .replace(UUID_RE, '$1[removed]')
    .replace(PHONE_RE, '[removed]')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function shortList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = redactPrivateText(String(item ?? ''), 40);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= 6) break;
  }
  return out;
}

export function sanitizeSharePayload(input: ShareDraftInput): PublicSharePayload {
  const includeExcerpt = input.includeExcerpt === true;
  const excerpt = includeExcerpt ? redactPrivateText(String(input.excerpt ?? ''), 280) : '';
  return {
    tool: 'document_match',
    advisoryLabel: redactPrivateText(String(input.advisoryLabel ?? 'Advisory document comparison'), 120) || 'Advisory document comparison',
    summary: redactPrivateText(String(input.summary ?? ''), 400) || 'The owner shared a document comparison summary.',
    matched: shortList(input.matched),
    missing: shortList(input.missing),
    excerpt: excerpt || null,
    disclaimer: SHARE_DISCLAIMER,
  };
}

export function publicPayloadHasPrivateLeak(payload: PublicSharePayload, secrets: string[]): boolean {
  const blob = JSON.stringify(payload).toLowerCase();
  return secrets.some((secret) => secret && blob.includes(secret.toLowerCase()));
}

/** 128-bit URL-safe public id. Sequential or short values are rejected by callers. */
export function isPublicShareId(value: string): boolean {
  return /^svr_[A-Za-z0-9_-]{22}$/.test(value);
}
