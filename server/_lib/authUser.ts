import { firstEnv } from './env.js';

/**
 * Server-side identity for AI routes.
 *
 * The presence of an Authorization header proves nothing. A bearer token is only
 * trusted after Supabase Auth itself has verified it (signature, expiry, revoked
 * session) via GET /auth/v1/user. The user id and email used for every later
 * authorization or credit decision come from that verified response, never from
 * the request body, query string or any other client-supplied field.
 *
 * Outcomes are deliberately explicit so a caller can never downgrade a rejected
 * token to "guest":
 *   none         no Authorization header at all (guest flows may apply)
 *   invalid      malformed, expired, forged, revoked or non-user token -> 401
 *   unavailable  Supabase Auth could not be reached or is not configured -> 503
 *   user         verified user
 */
export type AuthResult =
  | { kind: 'none' }
  | { kind: 'invalid'; reason: 'malformed' | 'expired' | 'rejected' }
  | { kind: 'unavailable'; reason: 'not_configured' | 'unreachable' }
  | {
    kind: 'user';
    userId: string;
    email: string;
    emailConfirmed: boolean;
    appMetadata: Record<string, unknown>;
  };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWT_RE = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const MAX_TOKEN_LENGTH = 4096;
const AUTH_TIMEOUT_MS = 6000;

function supabaseUrl(): string {
  return firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
}

function anonKey(): string {
  return firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
}

/** Extract the raw token from the Authorization header, or null when it is not a well-formed Bearer value. */
export function readBearerToken(req: Request): { present: boolean; token: string | null } {
  const header = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  if (!header.trim()) return { present: false, token: null };
  const match = header.trim().match(/^Bearer\s+(\S+)$/i);
  if (!match) return { present: true, token: null };
  const token = match[1];
  if (token.length > MAX_TOKEN_LENGTH || !JWT_RE.test(token)) return { present: true, token: null };
  return { present: true, token };
}

/**
 * Cheap local pre-check on the (still untrusted) `exp` claim. It is only used to
 * skip a network round trip for obviously expired tokens; acceptance is never
 * decided from it. Supabase Auth makes the real decision.
 */
function looksExpired(token: string): boolean {
  try {
    const payload = token.split('.')[1];
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown };
    const exp = Number(json.exp);
    return Number.isFinite(exp) && exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

export async function authenticateRequest(req: Request): Promise<AuthResult> {
  const { present, token } = readBearerToken(req);
  if (!present) return { kind: 'none' };
  if (!token) return { kind: 'invalid', reason: 'malformed' };
  if (looksExpired(token)) return { kind: 'invalid', reason: 'expired' };

  const base = supabaseUrl();
  const anon = anonKey();
  if (!base || !anon) return { kind: 'unavailable', reason: 'not_configured' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/auth/v1/user`, {
      method: 'GET',
      headers: { apikey: anon, Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) return { kind: 'invalid', reason: 'rejected' };
    if (res.status >= 500 || res.status === 429) return { kind: 'unavailable', reason: 'unreachable' };
    if (!res.ok) return { kind: 'invalid', reason: 'rejected' };

    const user = await res.json().catch(() => null) as {
      id?: unknown;
      email?: unknown;
      email_confirmed_at?: unknown;
      confirmed_at?: unknown;
      app_metadata?: unknown;
      is_anonymous?: unknown;
    } | null;
    const userId = String(user?.id || '');
    if (!user || !UUID_RE.test(userId)) return { kind: 'invalid', reason: 'rejected' };
    return {
      kind: 'user',
      userId: userId.toLowerCase(),
      email: String(user.email || '').trim().toLowerCase(),
      emailConfirmed: Boolean(user.email_confirmed_at || user.confirmed_at),
      appMetadata: user.app_metadata && typeof user.app_metadata === 'object'
        ? user.app_metadata as Record<string, unknown>
        : {},
    };
  } catch {
    return { kind: 'unavailable', reason: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}
