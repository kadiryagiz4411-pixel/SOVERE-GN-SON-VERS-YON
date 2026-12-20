/**
 * Server-side Supabase session verification.
 * A Bearer header is only a claim: the user comes from Supabase Auth's
 * /auth/v1/user response for that token, never from the request body.
 */
import { createHash } from 'node:crypto';
import { jsonNoStore } from './cors.js';
import { firstEnv } from './env.js';
import { clientIp, rateLimit } from './rateLimit.js';
import { guestLimitPayload, guestPeekHeaders, inspectGuestQuota, type GuestQuota } from './guestQuota.js';

export interface VerifiedUser {
  id: string;
  email: string;
}

const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 2000;
const verified = new Map<string, { user: VerifiedUser; until: number }>();

export function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') || '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

function cacheKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Returns the Supabase user for a valid access token, or null. Fails closed. */
export async function verifyAccessToken(token: string): Promise<VerifiedUser | null> {
  if (!token || token.length < 20 || token.length > 8192) return null;
  const key = cacheKey(token);
  const hit = verified.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  if (hit) verified.delete(key);

  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) {
    console.error('[auth] Supabase URL or anon key is not configured');
    return null;
  }

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null) as { id?: unknown; email?: unknown } | null;
    const id = typeof body?.id === 'string' ? body.id : '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const user = { id, email: typeof body?.email === 'string' ? body.email.toLowerCase() : '' };
    if (verified.size >= CACHE_MAX) verified.clear();
    verified.set(key, { user, until: Date.now() + CACHE_TTL_MS });
    return user;
  } catch {
    return null;
  }
}

export async function verifyRequestUser(req: Request): Promise<VerifiedUser | null> {
  return verifyAccessToken(bearerToken(req));
}

export function unauthorizedResponse(message = 'Sign in to continue.'): Response {
  return jsonNoStore({ error: 'unauthorized', message }, 401);
}

export function rateLimitedResponse(retryAfterSec: number): Response {
  return jsonNoStore(
    { error: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' },
    429,
    { 'Retry-After': String(retryAfterSec) },
  );
}

export type AiCaller =
  | { ok: true; user: VerifiedUser | null; quota: GuestQuota; response?: undefined }
  | { ok: false; user?: undefined; quota?: undefined; response: Response };

export interface AiAccessOptions {
  /** Route label for rate-limit buckets. */
  route: string;
  /** Guests may call this route at all. */
  allowGuests: boolean;
  /** Guests must still have free actions left. */
  guestNeedsRemaining: boolean;
  /** Requests per minute per user (and per IP for guests). */
  perMinute?: number;
  /** Reject bodies larger than this many bytes when Content-Length is sent. */
  maxBodyBytes?: number;
}

const AUTHED_QUOTA: GuestQuota = { authed: true, allowed: true, id: '', used: 0, remaining: 0, state: 'valid' };

/**
 * Gate for AI routes. A request that sends a Bearer token must carry a valid
 * Supabase session; it never falls back to guest access.
 */
export async function authorizeAiRequest(req: Request, opts: AiAccessOptions): Promise<AiCaller> {
  const declared = Number(req.headers.get('content-length') || 0);
  if (opts.maxBodyBytes && Number.isFinite(declared) && declared > opts.maxBodyBytes) {
    return { ok: false, response: jsonNoStore({ error: 'payload_too_large', message: 'Request is too large.' }, 413) };
  }
  const perMinute = opts.perMinute ?? 20;

  if (req.headers.get('authorization')) {
    const user = await verifyRequestUser(req);
    if (!user) return { ok: false, response: unauthorizedResponse('Your session expired. Sign in again.') };
    const limit = rateLimit(`ai:${opts.route}:u:${user.id}`, perMinute, 60_000);
    if (!limit.allowed) return { ok: false, response: rateLimitedResponse(limit.retryAfterSec) };
    return { ok: true, user, quota: AUTHED_QUOTA };
  }

  if (!opts.allowGuests) return { ok: false, response: unauthorizedResponse() };

  const ipLimit = rateLimit(`ai:${opts.route}:ip:${clientIp(req)}`, Math.max(1, Math.floor(perMinute / 2)), 60_000);
  if (!ipLimit.allowed) return { ok: false, response: rateLimitedResponse(ipLimit.retryAfterSec) };

  const quota = inspectGuestQuota(req);
  const refused = quota.state === 'disabled' || quota.state === 'issue_limited' || quota.state === 'invalid';
  if (refused || (opts.guestNeedsRemaining && !quota.allowed)) {
    return { ok: false, response: jsonNoStore(guestLimitPayload(quota), 401, guestPeekHeaders(req, quota)) };
  }
  return { ok: true, user: null, quota };
}
