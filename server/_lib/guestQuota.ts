import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { env } from './env.js';
import { clientIp, rateLimit } from './rateLimit.js';

export const GUEST_ACTION_LIMIT = 2;
const COOKIE = 'sovereign_guest';
const MIN_SECRET_LENGTH = 32;
/** New guest identities one IP may receive per hour, per function instance. */
const FRESH_GUESTS_PER_HOUR = 5;

export type GuestTokenState =
  /** Signed by this server. */
  | 'valid'
  /** No token was sent; a new server-signed identity was issued. */
  | 'fresh'
  /** A token was sent but its signature does not verify. */
  | 'invalid'
  /** GUEST_QUOTA_SECRET is missing or too short. Guests are refused. */
  | 'disabled'
  /** Too many new identities from this IP. */
  | 'issue_limited';

export interface GuestQuota {
  authed: boolean;
  allowed: boolean;
  id: string;
  used: number;
  remaining: number;
  state: GuestTokenState;
}

function secret(): string {
  const value = env('GUEST_QUOTA_SECRET');
  return value.length >= MIN_SECRET_LENGTH ? value : '';
}

export function guestQuotaConfigured(): boolean {
  return Boolean(secret());
}

function sign(key: string, id: string, used: number): string {
  return createHmac('sha256', key).update(`${id}.${used}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

type ParsedToken = { id: string; used: number; valid: boolean };

function parseToken(raw: string, key: string): ParsedToken | null {
  const value = String(raw || '').trim();
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, usedStr, sig] = parts;
  const used = Number(usedStr);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id) || !Number.isInteger(used) || used < 0 || !sig) return null;
  return { id, used, valid: safeEqual(sig, sign(key, id, used)) };
}

function cookieValue(req: Request): string {
  const raw = req.headers.get('cookie') || '';
  const match = raw.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
  if (!match) return '';
  try {
    return decodeURIComponent(match.slice(COOKIE.length + 1));
  } catch {
    return '';
  }
}

function cookieHeader(id: string, used: number, secure: boolean): string {
  return [
    `${COOKIE}=${encodeURIComponent(guestToken(id, used))}`,
    'Path=/',
    `Max-Age=${60 * 60 * 24 * 400}`,
    'SameSite=Lax',
    'HttpOnly',
    secure ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}

function newGuestId(): string {
  return `g${randomUUID().replace(/-/g, '')}`;
}

export function guestToken(id: string, used: number): string {
  const key = secret();
  if (!key) return '';
  return `${id}.${used}.${sign(key, id, used)}`;
}

function quota(id: string, used: number, state: GuestTokenState, allowed: boolean): GuestQuota {
  return {
    authed: false,
    allowed,
    id,
    used,
    remaining: Math.max(0, GUEST_ACTION_LIMIT - used),
    state,
  };
}

/**
 * Guest usage comes only from tokens this server signed. Unsigned IDs and
 * client-side counters are ignored. A token with a bad signature is rejected;
 * its claimed count is only used to raise, never lower, the reissued count.
 */
export function inspectGuestQuota(req: Request): GuestQuota {
  const key = secret();
  if (!key) return quota('', GUEST_ACTION_LIMIT, 'disabled', false);

  const candidates = [cookieValue(req), req.headers.get('x-sovereign-guest') || '']
    .map((raw) => parseToken(raw, key))
    .filter((item): item is ParsedToken => Boolean(item));
  const valid = candidates.filter((item) => item.valid).sort((a, b) => b.used - a.used)[0];
  if (valid) {
    return quota(valid.id, valid.used, 'valid', valid.used < GUEST_ACTION_LIMIT);
  }

  const forged = candidates.find((item) => !item.valid);
  if (!rateLimit(`guest-issue:${clientIp(req)}`, FRESH_GUESTS_PER_HOUR, 60 * 60 * 1000).allowed) {
    return quota('', GUEST_ACTION_LIMIT, 'issue_limited', false);
  }
  if (forged) {
    const floor = Math.min(GUEST_ACTION_LIMIT, forged.used);
    return quota(newGuestId(), floor, 'invalid', false);
  }
  return quota(newGuestId(), 0, 'fresh', true);
}

export function guestPublicFields(q: GuestQuota, incremented = true) {
  if (q.authed || !q.id) return {};
  const used = incremented ? Math.min(GUEST_ACTION_LIMIT, q.used + 1) : q.used;
  return {
    guestRemaining: Math.max(0, GUEST_ACTION_LIMIT - used),
    guestToken: guestToken(q.id, used),
  };
}

export function guestLimitPayload(q: GuestQuota) {
  if (q.state === 'invalid') {
    return {
      error: 'guest_token_invalid',
      guestUsed: q.used,
      guestRemaining: q.remaining,
      ...(q.remaining > 0 ? { guestToken: guestToken(q.id, q.used) } : { gate: true }),
      message: q.remaining > 0
        ? 'Your free session was refreshed. Please try again.'
        : 'You used your 2 free generations. Sign in to continue.',
    };
  }
  if (q.state === 'disabled' || q.state === 'issue_limited') {
    return {
      error: 'guest_unavailable',
      gate: true,
      guestRemaining: 0,
      message: 'Sign in to continue.',
    };
  }
  return {
    error: 'guest_limit',
    gate: true,
    guestUsed: q.used,
    guestRemaining: 0,
    message: 'You used your 2 free generations. Sign in to continue.',
  };
}

function isSecure(req: Request): boolean {
  return !String(req.headers.get('host') || '').includes('localhost');
}

export function guestSuccessHeaders(req: Request, q: GuestQuota): Record<string, string> {
  if (q.authed || !q.id) return {};
  const used = Math.min(GUEST_ACTION_LIMIT, q.used + 1);
  return { 'Set-Cookie': cookieHeader(q.id, used, isSecure(req)) };
}

export function guestPeekHeaders(req: Request, q: GuestQuota): Record<string, string> {
  if (q.authed || !q.id) return {};
  return { 'Set-Cookie': cookieHeader(q.id, q.used, isSecure(req)) };
}

/** Clone a Response so Set-Cookie can be attached even when headers are immutable. */
export function withGuestHeaders(res: Response, extra: Record<string, string>): Response {
  if (!extra || Object.keys(extra).length === 0) return res;
  const headers = new Headers(res.headers);
  Object.entries(extra).forEach(([key, value]) => headers.set(key, value));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
