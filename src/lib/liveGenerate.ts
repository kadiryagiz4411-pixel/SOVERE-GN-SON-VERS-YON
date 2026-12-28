import { supabase } from '@/integrations/supabase/client';
import { resolveOpenAIKey } from '@/lib/apiKeyResolver';
import { guestHeaderValue, persistGuestToken } from '@/lib/guestMode';

export type LiveJsonResult<T> = {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
};

/** Relative API path on the live origin. Never localhost, never a trailing slash. */
export function liveApiPath(path: string): string {
  const raw = String(path || '').trim();
  if (!raw) return '/api';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (/localhost|127\.0\.0\.1/i.test(url.hostname)) {
        return url.pathname.replace(/\/$/, '') || '/api';
      }
      return `${url.origin}${url.pathname}`.replace(/\/$/, '');
    } catch {
      return raw.startsWith('/') ? raw : `/${raw}`;
    }
  }
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  return withSlash.replace(/\/$/, '') || '/api';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function readGeneratedText(payload: unknown, keys: string[]): string {
  const rec = asRecord(payload);
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  const nested = asRecord(rec.data);
  for (const key of keys) {
    const value = nested[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

async function resolveAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token) return data.session.access_token;
  const { data: refreshed } = await supabase.auth.refreshSession();
  return refreshed.session?.access_token || '';
}

export function newRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through */ }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`.padEnd(16, '0');
}

export type PostLiveOptions = {
  /**
   * Reuse a request id. Only for a user-initiated retry of the SAME request
   * against the SAME endpoint: the server refuses a replayed id instead of
   * charging twice. A new id is generated when omitted.
   */
  requestId?: string;
  /**
   * Only for postLiveProposal: 'multi-job' posts to /api/multi-job-proposal, the Elite workspace route that the server
   * guards with a plan check. Every other caller keeps the ordinary /api/proposal.
   */
  route?: 'multi-job';
};

/** Network failure vs. an abort/timeout, so the UI can say the right thing. */
function describeTransportFailure(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const raw = err instanceof Error ? err.message : 'Network error';
  if (name === 'AbortError' || name === 'TimeoutError' || /aborted|timed? ?out/i.test(raw)) {
    return 'The request timed out. Please try again.';
  }
  return /Failed to fetch|NetworkError|CORS|preflight|TypeError/i.test(raw)
    ? 'Connection timeout. Please try again.'
    : raw;
}

const PAID_LIVE_PATHS = new Set(['/api/generate-cv', '/api/proposal', '/api/multi-job-proposal']);
const ambiguousPaidIds = new Map<string, string>();
const inflightPaidKeys = new Set<string>();

function paidFingerprint(path: string, body: Record<string, unknown>): string {
  return `${liveApiPath(path)}\n${JSON.stringify(body)}`;
}

export async function postLiveJson<T>(
  path: string,
  body: Record<string, unknown>,
  options: PostLiveOptions = {},
): Promise<LiveJsonResult<T>> {
  const url = `${liveApiPath(path)}?t=${Date.now()}`;
  const paid = PAID_LIVE_PATHS.has(liveApiPath(path));
  const fingerprint = paid ? paidFingerprint(path, body) : '';

  // A second click of the same paid request must not open a second charge.
  // Claim the slot before any await so two clicks cannot both pass this check.
  if (paid && inflightPaidKeys.has(fingerprint)) {
    return {
      ok: false,
      status: 409,
      data: { error: 'duplicate_request', message: 'This request is already being processed. Please wait a moment before trying again.' } as T,
      error: 'duplicate_request',
    };
  }
  if (paid) inflightPaidKeys.add(fingerprint);

  // Reuse the previous id only when the last attempt never received an HTTP
  // answer. A refunded id is still a replay, so a definite server refusal
  // starts a new id on the next user action.
  const requestId = options.requestId
    || (paid ? ambiguousPaidIds.get(fingerprint) : undefined)
    || newRequestId();

  const token = await resolveAccessToken();
  const customApiKey = resolveOpenAIKey();
  const payload = customApiKey ? { ...body, customApiKey } : { ...body };

  try {
    const response = await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(70_000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        // One id per call. The server uses it to refuse a replay and never to
        // decide a price; credits are charged by the server only.
        'Idempotency-Key': requestId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(!token ? { 'x-sovereign-guest': guestHeaderValue() } : {}),
      },
      body: JSON.stringify(payload),
    });
    const json = await response.json().catch(() => null) as T & { error?: string; guestToken?: string } | null;
    if (json && typeof json === 'object' && 'guestToken' in json) {
      persistGuestToken((json as { guestToken?: string }).guestToken);
    }
    if (paid) ambiguousPaidIds.delete(fingerprint);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        data: json,
        error: String(json?.error || `HTTP ${response.status}`),
      };
    }
    return { ok: true, status: response.status, data: json, error: null };
  } catch (err) {
    if (paid) ambiguousPaidIds.set(fingerprint, requestId);
    return {
      ok: false,
      status: 0,
      data: null,
      error: describeTransportFailure(err),
    };
  } finally {
    if (paid) inflightPaidKeys.delete(fingerprint);
  }
}

export function postLiveCv(body: Record<string, unknown>, options?: PostLiveOptions) {
  return postLiveJson<{ cv?: string; proposal?: string; error?: string }>('/api/generate-cv', body, options);
}

export function postLiveProposal(body: Record<string, unknown>, options?: PostLiveOptions) {
  const path = options?.route === 'multi-job' ? '/api/multi-job-proposal' : '/api/proposal';
  return postLiveJson<{ proposal?: string; proposalText?: string; error?: string }>(path, body, options);
}

export function postLiveSmartMatch(body: Record<string, unknown>) {
  return postLiveJson<Record<string, unknown>>('/api/smart-match', {
    ...body,
    intent: 'smart-match',
  });
}

export function postLiveOptimizeProposal(body: Record<string, unknown>) {
  return postLiveJson<{
    type?: string;
    result?: unknown;
    error?: string;
    message?: string;
    fallback?: boolean;
    aiGenerated?: boolean;
    source?: 'ai' | 'template' | 'heuristic';
  }>('/api/optimize-proposal', {
    ...body,
    intent: 'optimize-proposal',
  });
}

export function postLiveFollowup(body: Record<string, unknown>) {
  return postLiveJson<{
    followUp3?: string;
    followUp7?: string;
    questions?: Array<{ question?: string; suggestedAnswer?: string; tip?: string }>;
    error?: string;
    message?: string;
    fallback?: boolean;
    /** 'template' means canned text, not a model result. */
    source?: 'ai' | 'template';
    aiGenerated?: boolean;
    fallbackReason?: 'ai_unavailable' | 'ai_error' | 'ai_empty_output';
  }>('/api/generate-followup', body);
}
