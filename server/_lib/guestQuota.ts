import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { env } from './env.js';

/**
 * Guest allowance: every guest gets exactly one CV and one proposal. The two
 * counters are independent: spending one never touches the other.
 *
 * The server is the only authority. A guest is identified by a random id held in
 * a signed token (cookie `sovereign_guest`, mirrored in the `x-sovereign-guest`
 * header). The token carries both counters and is signed with HMAC-SHA256 under
 * GUEST_QUOTA_SECRET, so a visitor cannot lower a counter, switch kinds, or mint
 * a token of their own. The client-side copy in localStorage is display only.
 * The IP address is never the identity; it only feeds the flood limits.
 */
export type GuestKind = 'cv' | 'proposal';
export const GUEST_KINDS: readonly GuestKind[] = ['cv', 'proposal'];
export const GUEST_LIMITS: Readonly<Record<GuestKind, number>> = { cv: 1, proposal: 1 };
/** Total free guest creations (display only). */
export const GUEST_ACTION_LIMIT = GUEST_LIMITS.cv + GUEST_LIMITS.proposal;
export type GuestUsage = Record<GuestKind, number>;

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

const zeroUsage = (): GuestUsage => ({ cv: 0, proposal: 0 });

function clampUsage(usage: GuestUsage): GuestUsage {
  return {
    cv: Math.min(GUEST_LIMITS.cv, Math.max(0, usage.cv)),
    proposal: Math.min(GUEST_LIMITS.proposal, Math.max(0, usage.proposal)),
  };
}

function signPayload(payload: string): string {
  const key = secret();
  if (!key) throw new Error('GUEST_QUOTA_SECRET is not configured');
  return createHmac('sha256', key).update(payload).digest('hex').slice(0, 32);
}

/** Token body segment for the current format: `c<cv>p<proposal>`. */
const usageSegment = (usage: GuestUsage) => `c${usage.cv}p${usage.proposal}`;
const currentPayload = (id: string, usage: GuestUsage) => `v2:${id}:${usage.cv}:${usage.proposal}`;
const legacyPayload = (id: string, used: number) => `${id}.${used}`;

function safeEqual(a: string, b: string): boolean {
  try {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  } catch {
    return false;
  }
}

type ParsedToken = { id: string; usage: GuestUsage; signed: boolean };

/**
 * Verify a token. Returns `signed: true` only for a token whose signature
 * matches. Two shapes are accepted:
 *   id.c<cv>p<proposal>.sig  (current)
 *   id.<used>.sig            (legacy single counter: a fully used legacy token
 *                             maps to both allowances used; anything lower maps
 *                             to nothing used, which the old counter could not
 *                             distinguish)
 */
function verifyToken(value: string): ParsedToken | null {
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const [id, body, sig] = parts;
  if (!id || !body || !sig || !GUEST_ID_RE.test(id)) return null;

  const current = /^c(\d{1,3})p(\d{1,3})$/.exec(body);
  if (current) {
    const usage = { cv: Number(current[1]), proposal: Number(current[2]) };
    if (!safeEqual(sig, signPayload(currentPayload(id, usage)))) return { id, usage: zeroUsage(), signed: false };
    return { id, usage: clampUsage(usage), signed: true };
  }

  if (/^\d{1,3}$/.test(body)) {
    const used = Number(body);
    if (!safeEqual(sig, signPayload(legacyPayload(id, used)))) return { id, usage: zeroUsage(), signed: false };
    return {
      id,
      usage: used >= GUEST_ACTION_LIMIT ? { cv: GUEST_LIMITS.cv, proposal: GUEST_LIMITS.proposal } : zeroUsage(),
      signed: true,
    };
  }
  return null;
}

const GUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

function parseCookie(req: Request): { id: string; usage: GuestUsage } | null {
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
  const parsed = verifyToken(value);
  // A cookie whose signature does not verify is discarded outright.
  if (!parsed || !parsed.signed) return null;
  return { id: parsed.id, usage: parsed.usage };
}

function parseGuestHeader(raw: string): { id: string; usage: GuestUsage } | null {
  const value = String(raw || '').trim();
  if (!value || value.length > 200) return null;
  if (!GUEST_ID_RE.test(value.split('.')[0] || '')) return null;
  // Unsigned ids are ignored. A caller who drops the signed cookie gets a new
  // server-issued identity, still bounded by the per-address daily cap.
  if (value.split('.').length < 3) return null;
  const parsed = verifyToken(value);
  if (!parsed) return null;
  // A forged or modified token keeps its id but earns nothing: usage is not
  // lowered by it either, because the usage of every source is merged with max().
  return { id: parsed.id, usage: parsed.signed ? parsed.usage : zeroUsage() };
}

export function guestToken(id: string, usage: GuestUsage): string {
  const clean = clampUsage(usage);
  return `${id}.${usageSegment(clean)}.${signPayload(currentPayload(id, clean))}`;
}

function cookieHeader(id: string, usage: GuestUsage, secure: boolean): string {
  return [
    `${COOKIE}=${encodeURIComponent(guestToken(id, usage))}`,
    'Path=/',
    `Max-Age=${60 * 60 * 24 * 400}`,
    'SameSite=Lax',
    secure ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}

export type GuestQuota = {
  authed: boolean;
  /** True while at least one allowance is left. Use guestCanUse() for a specific kind. */
  allowed: boolean;
  id: string;
  /** Total used across both kinds. */
  used: number;
  /** Total remaining across both kinds. */
  remaining: number;
  usage: GuestUsage;
  remainingByKind: GuestUsage;
  misconfigured?: boolean;
  secretStatus?: GuestSecretStatus;
};

const remainingOf = (usage: GuestUsage): GuestUsage => ({
  cv: Math.max(0, GUEST_LIMITS.cv - usage.cv),
  proposal: Math.max(0, GUEST_LIMITS.proposal - usage.proposal),
});

/**
 * Guest quota for an anonymous caller. `authenticated` must come from a server
 * verified identity (see authenticateRequest); the mere presence of an
 * Authorization header never skips the guest quota.
 */
export function inspectGuestQuota(req: Request, authenticated = false): GuestQuota {
  if (authenticated) {
    return {
      authed: true, allowed: true, id: '', used: 0, remaining: GUEST_ACTION_LIMIT,
      usage: zeroUsage(), remainingByKind: remainingOf(zeroUsage()),
    };
  }
  const secretStatus = guestSecretStatus();
  if (secretStatus !== 'ok') {
    return {
      authed: false, allowed: false, id: '', used: 0, remaining: 0,
      usage: zeroUsage(), remainingByKind: zeroUsage(), misconfigured: true, secretStatus,
    };
  }
  const existing = parseCookie(req);
  const header = parseGuestHeader(req.headers.get('x-sovereign-guest') || '');
  const id = existing?.id || header?.id || randomUUID();
  // Every source can only raise a counter; none can lower one.
  const usage = clampUsage({
    cv: Math.max(existing?.usage.cv ?? 0, header?.usage.cv ?? 0),
    proposal: Math.max(existing?.usage.proposal ?? 0, header?.usage.proposal ?? 0),
  });
  const remainingByKind = remainingOf(usage);
  const used = usage.cv + usage.proposal;
  return {
    authed: false,
    allowed: remainingByKind.cv > 0 || remainingByKind.proposal > 0,
    id,
    used,
    remaining: GUEST_ACTION_LIMIT - used,
    usage,
    remainingByKind,
  };
}

/** True when this guest still has the allowance for `kind`. */
export function guestCanUse(quota: GuestQuota, kind: GuestKind): boolean {
  return quota.authed || quota.remainingByKind[kind] > 0;
}

function usageAfter(quota: GuestQuota, kind: GuestKind | null): GuestUsage {
  if (!kind) return quota.usage;
  return clampUsage({ ...quota.usage, [kind]: quota.usage[kind] + 1 });
}

export function guestPublicFields(quota: GuestQuota, kind: GuestKind | null = null) {
  if (quota.authed) return {};
  const usage = usageAfter(quota, kind);
  const remainingByKind = remainingOf(usage);
  return {
    guestRemaining: remainingByKind.cv + remainingByKind.proposal,
    guestRemainingByKind: remainingByKind,
    guestToken: guestToken(quota.id, usage),
  };
}

export const GUEST_LIMIT_MESSAGES: Record<GuestKind, string> = {
  cv: 'You have used your free CV. Sign in or upgrade to create more CVs. Your free proposal is separate and is not affected.',
  proposal: 'You have used your free proposal. Sign in or upgrade to create more proposals. Your free CV is separate and is not affected.',
};

export function guestLimitPayload(quota: GuestQuota, kind: GuestKind) {
  return {
    error: 'guest_limit',
    gate: true,
    kind,
    guestUsed: quota.used,
    guestRemaining: quota.remaining,
    guestRemainingByKind: quota.remainingByKind,
    message: GUEST_LIMIT_MESSAGES[kind],
  };
}

const CONFIG_DETAIL: Record<Exclude<GuestSecretStatus, 'ok'>, string> = {
  missing: 'GUEST_QUOTA_SECRET is not set on the server',
  too_short: `GUEST_QUOTA_SECRET is shorter than the required ${GUEST_QUOTA_SECRET_MIN_LENGTH} characters`,
  reused_credential: 'GUEST_QUOTA_SECRET must be its own random value and must not reuse another credential',
};

/**
 * Response body for a server that cannot serve guests because the signing secret
 * is not usable. It names the variable but never its value, and it does not tell
 * the visitor to sign in: this is a deployment problem, not a quota decision.
 */
export function guestConfigErrorPayload(status: GuestSecretStatus | undefined) {
  const reason: Exclude<GuestSecretStatus, 'ok'> = status && status !== 'ok' ? status : 'missing';
  return {
    error: 'guest_unavailable',
    code: 'guest_quota_not_configured',
    configError: true,
    reason,
    message: `Guest access is temporarily unavailable because of a server configuration problem (${CONFIG_DETAIL[reason]}). `
      + 'This is not caused by your request or your allowance. The site operator must fix it; signed-in accounts are not affected.',
  };
}

let configErrorLogged: string | null = null;
/** Log the misconfiguration once per reason per instance. Never logs the secret. */
export function logGuestConfigError(status: GuestSecretStatus | undefined): void {
  const reason = status && status !== 'ok' ? status : 'missing';
  if (configErrorLogged === reason) return;
  configErrorLogged = reason;
  console.error(`[guest-quota] ${CONFIG_DETAIL[reason]}. Guest access is disabled until the server environment is fixed.`);
}
export function __resetGuestConfigLog(): void { configErrorLogged = null; }

const isSecure = (req: Request) => !String(req.headers.get('host') || '').includes('localhost');

export function guestSuccessHeaders(req: Request, quota: GuestQuota, kind: GuestKind | null): Record<string, string> {
  if (quota.authed || !quota.id) return {};
  return { 'Set-Cookie': cookieHeader(quota.id, usageAfter(quota, kind), isSecure(req)) };
}

export function guestPeekHeaders(req: Request, quota: GuestQuota): Record<string, string> {
  if (quota.authed || !quota.id) return {};
  return { 'Set-Cookie': cookieHeader(quota.id, quota.usage, isSecure(req)) };
}

/**
 * Per-instance guard against one guest spending the same allowance twice with
 * two requests in flight at once. A stateless signed token cannot see a request
 * that has not finished yet, so the first request claims `id:kind` until it
 * finishes (or the claim expires) and a concurrent second one is refused.
 * Across separate serverless instances this is best effort only.
 */
const CLAIM_TTL_MS = 70_000;
const claims = new Map<string, number>();

export function claimGuestAction(id: string, kind: GuestKind, now = Date.now()): (() => void) | null {
  const key = `${id}:${kind}`;
  const held = claims.get(key);
  if (held !== undefined && now - held < CLAIM_TTL_MS) return null;
  if (claims.size > 5000) {
    for (const [k, at] of claims) if (now - at >= CLAIM_TTL_MS) claims.delete(k);
  }
  claims.set(key, now);
  return () => { if (claims.get(key) === now) claims.delete(key); };
}
export function __resetGuestClaims(): void { claims.clear(); }

/** Clone a Response so Set-Cookie can be attached even when headers are immutable. */
export function withGuestHeaders(res: Response, extra: Record<string, string>): Response {
  if (!extra || Object.keys(extra).length === 0) return res;
  const headers = new Headers(res.headers);
  Object.entries(extra).forEach(([key, value]) => headers.set(key, value));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
