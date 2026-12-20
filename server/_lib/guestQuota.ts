import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { env } from './env.js';

export const GUEST_ACTION_LIMIT = 2;
const COOKIE = 'sovereign_guest';

export const GUEST_QUOTA_SECRET_MIN_LENGTH = 32;

export type GuestSecretStatus = 'ok' | 'missing' | 'too_short' | 'reused_credential';

/**
 * State of the dedicated guest-quota signing secret. Only GUEST_QUOTA_SECRET is
 * ever used: no other credential (service role key, OpenAI key) is a fallback,
 * because a signing key must not double as a privileged secret. A missing, short
 * or reused value fails guest quota closed (see inspectGuestQuota). Never returns the value.
 */
export function guestSecretStatus(): GuestSecretStatus {
  const value = env('GUEST_QUOTA_SECRET');
  if (!value) return 'missing';
  if (value.length < GUEST_QUOTA_SECRET_MIN_LENGTH) return 'too_short';
  const reused = ['SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET']
    .some((name) => env(name) === value);
  return reused ? 'reused_credential' : 'ok';
}

function secret(): string {
  return guestSecretStatus() === 'ok' ? env('GUEST_QUOTA_SECRET') : '';
}

function sign(id: string, used: number): string {
  const key = secret();
  if (!key) throw new Error('GUEST_QUOTA_SECRET is not configured');
  return createHmac('sha256', key).update(`${id}.${used}`).digest('hex').slice(0, 32);
}

function parseCookie(req: Request): { id: string; used: number } | null {
  const raw = req.headers.get('cookie') || '';
  const match = raw.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
  if (!match) return null;
  let value: string;
  try {
    value = decodeURIComponent(match.slice(COOKIE.length + 1));
  } catch {
    // A malformed cookie is treated as no cookie, never as a server error.
    return null;
  }
  const [id, usedStr, sig] = value.split('.');
  if (!id || !usedStr || !sig) return null;
  const used = Number(usedStr);
  if (!Number.isFinite(used) || used < 0) return null;
  const expected = sign(id, used);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  return { id, used };
}

function cookieHeader(id: string, used: number, secure: boolean): string {
  const token = `${id}.${used}.${sign(id, used)}`;
  return [
    `${COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${60 * 60 * 24 * 400}`,
    'SameSite=Lax',
    secure ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}

const GUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

function parseGuestHeader(raw: string): { id: string; used: number } | null {
  const value = String(raw || '').trim();
  if (!value || value.length > 200) return null;
  if (!GUEST_ID_RE.test(value.split('.')[0] || '')) return null;
  const parts = value.split('.');
  if (parts.length >= 3) {
    const [id, usedStr, sig] = parts;
    const used = Number(usedStr);
    if (!id || !Number.isFinite(used) || used < 0) return null;
    const expected = sign(id, used);
    try {
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return { id, used: 0 };
    } catch {
      return { id, used: 0 };
    }
    return { id, used };
  }
  return { id: value, used: 0 };
}

export function guestToken(id: string, used: number): string {
  return `${id}.${used}.${sign(id, used)}`;
}

/**
 * Guest quota for an anonymous caller. `authenticated` must come from a server
 * verified identity (see authenticateRequest); the mere presence of an
 * Authorization header never skips the guest quota.
 */
export function inspectGuestQuota(req: Request, authenticated = false): {
  authed: boolean;
  allowed: boolean;
  id: string;
  used: number;
  remaining: number;
  misconfigured?: boolean;
  secretStatus?: GuestSecretStatus;
} {
  if (authenticated) {
    return { authed: true, allowed: true, id: '', used: 0, remaining: GUEST_ACTION_LIMIT };
  }
  const secretStatus = guestSecretStatus();
  if (secretStatus !== 'ok') {
    return { authed: false, allowed: false, id: '', used: 0, remaining: 0, misconfigured: true, secretStatus };
  }
  const existing = parseCookie(req);
  const header = parseGuestHeader(req.headers.get('x-sovereign-guest') || '');
  const id = existing?.id || header?.id || randomUUID();
  const used = Math.max(existing?.used ?? 0, header?.used ?? 0);
  return {
    authed: false,
    allowed: used < GUEST_ACTION_LIMIT,
    id,
    used,
    remaining: Math.max(0, GUEST_ACTION_LIMIT - used),
  };
}

export function guestPublicFields(quota: ReturnType<typeof inspectGuestQuota>, incremented = true) {
  if (quota.authed) return {};
  const used = incremented
    ? Math.min(GUEST_ACTION_LIMIT, quota.used + 1)
    : quota.used;
  return {
    guestRemaining: Math.max(0, GUEST_ACTION_LIMIT - used),
    guestToken: guestToken(quota.id, used),
  };
}

export function guestLimitPayload(quota: ReturnType<typeof inspectGuestQuota>) {
  return {
    error: 'guest_limit',
    gate: true,
    guestUsed: quota.used,
    guestRemaining: 0,
    message: 'You used your 2 free generations. Sign in to continue.',
  };
}

export function guestSuccessHeaders(req: Request, quota: ReturnType<typeof inspectGuestQuota>): Record<string, string> {
  if (quota.authed) return {};
  const used = Math.min(GUEST_ACTION_LIMIT, quota.used + 1);
  const secure = !String(req.headers.get('host') || '').includes('localhost');
  return { 'Set-Cookie': cookieHeader(quota.id, used, secure) };
}

export function guestPeekHeaders(req: Request, quota: ReturnType<typeof inspectGuestQuota>): Record<string, string> {
  if (quota.authed || !quota.id) return {};
  const secure = !String(req.headers.get('host') || '').includes('localhost');
  return { 'Set-Cookie': cookieHeader(quota.id, quota.used, secure) };
}

/** Clone a Response so Set-Cookie can be attached even when headers are immutable. */
export function withGuestHeaders(res: Response, extra: Record<string, string>): Response {
  if (!extra || Object.keys(extra).length === 0) return res;
  const headers = new Headers(res.headers);
  Object.entries(extra).forEach(([key, value]) => headers.set(key, value));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
