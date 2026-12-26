/**
 * Secure cross-origin checkout handoff tokens and origin/return URL controls.
 *
 * Security invariants:
 * - Short-lived (120s max), HMAC-SHA256 signed, single-use (jti) tokens.
 * - Never embeds Supabase access tokens, refresh tokens, JWTs or passwords.
 * - Return URLs are strictly locked to https://sovereignapp.pro (/welcome or /pricing).
 * - Rejects immutable per-deployment hostnames that cannot receive new handoff code.
 * - Fails closed when signing secret, checkout origin or replay protection is missing.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env, firstEnv } from './env.js';
import { CHECKOUT_CONSENT_VERSION, type CheckoutCycle, type CheckoutPlan } from './checkoutRequest.js';
import { isPaddlePriceId, paddlePriceId } from './paddle.js';

export const CANONICAL_APP_ORIGIN = 'https://sovereignapp.pro';
export const HANDOFF_TOKEN_VERSION = 1;
export const HANDOFF_TOKEN_TTL_SECONDS = 120;
export const HANDOFF_MAX_CLOCK_SKEW_SECONDS = 15;
export const HANDOFF_ALLOWED_CURRENCIES: ReadonlySet<string> = new Set(['USD']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JTI_RE = /^[0-9a-f]{32}$/;
const TXN_ID_RE = /^txn_[a-z0-9]{10,64}$/i;
const VALID_PLANS: ReadonlySet<string> = new Set(['standard', 'pro', 'elite', 'enterprise', 'single_pass']);
const VALID_CYCLES: ReadonlySet<string> = new Set(['monthly', 'yearly', 'once']);
// Unique per-deployment hostnames end with a 9-char deployment hash before the team/projects suffix.
const IMMUTABLE_DEPLOYMENT_HOST_RE = /-[a-z0-9]{9}-[a-z0-9-]+-projects\.[a-z0-9.-]+$/i;

export type HandoffOutcome = 'success' | 'cancelled' | 'failed' | 'abandoned';

export interface CheckoutHandoffClaims {
  v: 1;
  jti: string;
  iss: typeof CANONICAL_APP_ORIGIN;
  aud: string;
  sub: string;
  email: string;
  planId: CheckoutPlan;
  billingCycle: CheckoutCycle;
  priceId: string;
  currency: string;
  consentVersion: string;
  iat: number;
  exp: number;
}

export interface HandoffOriginResolution {
  ok: boolean;
  origin?: string;
  hostname?: string;
  immutableDeployment?: boolean;
  reason?: string;
}

export interface HandoffReplayStore {
  consume(entry: { jti: string; userId: string; email: string; exp: number }): Promise<'consumed' | 'replay'>;
}

export function isImmutableDeploymentHost(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase().split(':')[0];
  if (!host) return false;
  return IMMUTABLE_DEPLOYMENT_HOST_RE.test(host);
}

/**
 * Validates CHECKOUT_HANDOFF_ORIGIN from environment.
 * Requires HTTPS (or http://localhost in non-production), no path/query/hash/credentials,
 * and refuses immutable per-deployment hostnames that cannot accept new deployments.
 */
export function resolveCheckoutHandoffOrigin(rawOverride?: string): HandoffOriginResolution {
  const raw = String(rawOverride ?? firstEnv('CHECKOUT_HANDOFF_ORIGIN')).trim();
  if (!raw) {
    return { ok: false, reason: 'CHECKOUT_HANDOFF_ORIGIN is not configured.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: 'CHECKOUT_HANDOFF_ORIGIN is not a valid URL.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'CHECKOUT_HANDOFF_ORIGIN must not contain credentials.' };
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return { ok: false, reason: 'CHECKOUT_HANDOFF_ORIGIN must be an origin without path, query or hash.' };
  }
  const isProd = firstEnv('PADDLE_ENV') === 'production';
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal && !isProd)) {
    return { ok: false, reason: 'CHECKOUT_HANDOFF_ORIGIN must use HTTPS.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isImmutableDeploymentHost(hostname)) {
    return {
      ok: false,
      immutableDeployment: true,
      hostname,
      reason: 'Configured checkout handoff host is an immutable deployment hostname and cannot receive handoff code.',
    };
  }
  return { ok: true, origin: parsed.origin, hostname };
}

export function handoffSigningSecret(): string {
  const secret = env('CHECKOUT_HANDOFF_SECRET').trim();
  return secret.length >= 32 ? secret : '';
}

export function validateHandoffCurrency(raw?: unknown): { ok: boolean; currency?: string; error?: string } {
  const currency = String(raw ?? 'USD').trim().toUpperCase() || 'USD';
  if (!HANDOFF_ALLOWED_CURRENCIES.has(currency)) {
    return { ok: false, error: 'Unsupported checkout currency. Only USD is supported.' };
  }
  return { ok: true, currency };
}

function b64urlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function b64urlDecode(input: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    return Buffer.from(input, 'base64url');
  } catch {
    return null;
  }
}

function hmacSign(data: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(data).digest();
}

export function signCheckoutHandoffToken(
  input: {
    audienceOrigin: string;
    userId: string;
    email: string;
    planId: CheckoutPlan;
    billingCycle: CheckoutCycle;
    priceId: string;
    currency: string;
    consentVersion: string;
    ttlSeconds?: number;
    nowSeconds?: number;
    jti?: string;
  },
  secret = handoffSigningSecret(),
): { token: string; claims: CheckoutHandoffClaims } {
  if (!secret || secret.length < 32) {
    throw new Error('CHECKOUT_HANDOFF_SECRET must be at least 32 characters.');
  }
  if (!UUID_RE.test(input.userId)) throw new Error('Invalid userId for checkout handoff.');
  const cleanEmail = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail)) throw new Error('Invalid email for checkout handoff.');
  if (!VALID_PLANS.has(input.planId)) throw new Error('Invalid planId for checkout handoff.');
  if (!VALID_CYCLES.has(input.billingCycle)) throw new Error('Invalid billingCycle for checkout handoff.');
  if (!isPaddlePriceId(input.priceId)) throw new Error('Invalid priceId for checkout handoff.');
  const currencyCheck = validateHandoffCurrency(input.currency);
  if (!currencyCheck.ok) throw new Error(currencyCheck.error);
  if (input.consentVersion !== CHECKOUT_CONSENT_VERSION) throw new Error('Invalid consent version for checkout handoff.');

  const ttl = Math.max(10, Math.min(HANDOFF_TOKEN_TTL_SECONDS, Math.floor(input.ttlSeconds ?? HANDOFF_TOKEN_TTL_SECONDS)));
  const iat = Math.floor(input.nowSeconds ?? Date.now() / 1000);
  const jti = input.jti && JTI_RE.test(input.jti) ? input.jti : randomBytes(16).toString('hex');

  const claims: CheckoutHandoffClaims = {
    v: HANDOFF_TOKEN_VERSION,
    jti,
    iss: CANONICAL_APP_ORIGIN,
    aud: input.audienceOrigin,
    sub: input.userId,
    email: cleanEmail,
    planId: input.planId,
    billingCycle: input.billingCycle,
    priceId: input.priceId.trim(),
    currency: currencyCheck.currency,
    consentVersion: input.consentVersion,
    iat,
    exp: iat + ttl,
  };

  const payload = b64urlEncode(JSON.stringify(claims));
  const signingInput = `v1.${payload}`;
  const sig = b64urlEncode(hmacSign(signingInput, secret));
  return { token: `${signingInput}.${sig}`, claims };
}

export interface VerifyHandoffResult {
  ok: boolean;
  claims?: CheckoutHandoffClaims;
  code?: 'invalid_token' | 'expired' | 'wrong_audience' | 'invalid_plan' | 'misconfigured';
  error?: string;
}

export function verifyCheckoutHandoffToken(
  token: unknown,
  opts: {
    expectedAudienceOrigin: string;
    nowSeconds?: number;
    secret?: string;
    checkConfiguredPrice?: boolean;
  },
): VerifyHandoffResult {
  const secret = opts.secret ?? handoffSigningSecret();
  if (!secret || secret.length < 32) {
    return { ok: false, code: 'misconfigured', error: 'Checkout handoff signing secret is not configured.' };
  }
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff token.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    return { ok: false, code: 'invalid_token', error: 'Malformed handoff token.' };
  }
  const [, payloadB64, sigB64] = parts;
  const sigBuf = b64urlDecode(sigB64);
  if (!sigBuf || b64urlEncode(sigBuf) !== sigB64) {
    return { ok: false, code: 'invalid_token', error: 'Malformed handoff signature.' };
  }

  const expectedSig = hmacSign(`v1.${payloadB64}`, secret);
  if (sigBuf.length !== expectedSig.length || !timingSafeEqual(sigBuf, expectedSig)) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff signature.' };
  }

  const payloadBuf = b64urlDecode(payloadB64);
  if (!payloadBuf) return { ok: false, code: 'invalid_token', error: 'Malformed handoff payload.' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return { ok: false, code: 'invalid_token', error: 'Unreadable handoff payload.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff claims.' };
  }

  const c = parsed as Record<string, unknown>;
  if (c.v !== HANDOFF_TOKEN_VERSION || c.iss !== CANONICAL_APP_ORIGIN) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff issuer or version.' };
  }
  if (typeof c.aud !== 'string' || c.aud !== opts.expectedAudienceOrigin) {
    return { ok: false, code: 'wrong_audience', error: 'Handoff token audience does not match this checkout host.' };
  }
  if (typeof c.jti !== 'string' || !JTI_RE.test(c.jti)) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff token id.' };
  }
  if (typeof c.sub !== 'string' || !UUID_RE.test(c.sub)) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff subject.' };
  }
  if (typeof c.email !== 'string' || !EMAIL_RE.test(c.email.trim().toLowerCase())) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff email.' };
  }
  if (typeof c.iat !== 'number' || typeof c.exp !== 'number' || !Number.isFinite(c.iat) || !Number.isFinite(c.exp)) {
    return { ok: false, code: 'invalid_token', error: 'Invalid handoff timestamps.' };
  }
  if (c.exp <= c.iat || c.exp - c.iat > HANDOFF_TOKEN_TTL_SECONDS) {
    return { ok: false, code: 'invalid_token', error: 'Handoff token lifetime exceeds maximum allowed TTL.' };
  }
  const now = Math.floor(opts.nowSeconds ?? Date.now() / 1000);
  if (c.iat > now + HANDOFF_MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, code: 'invalid_token', error: 'Handoff token issued in the future.' };
  }
  if (now >= c.exp) {
    return { ok: false, code: 'expired', error: 'Handoff token has expired. Please start checkout again.' };
  }
  if (typeof c.planId !== 'string' || !VALID_PLANS.has(c.planId)) {
    return { ok: false, code: 'invalid_plan', error: 'Unknown plan in handoff token.' };
  }
  if (typeof c.billingCycle !== 'string' || !VALID_CYCLES.has(c.billingCycle)) {
    return { ok: false, code: 'invalid_plan', error: 'Unknown billing cycle in handoff token.' };
  }
  if (c.planId === 'single_pass' && c.billingCycle !== 'once') {
    return { ok: false, code: 'invalid_plan', error: 'Single pass must use billingCycle once.' };
  }
  if (c.planId !== 'single_pass' && c.billingCycle === 'once') {
    return { ok: false, code: 'invalid_plan', error: 'Subscription plans must use monthly or yearly.' };
  }
  if (typeof c.priceId !== 'string' || !isPaddlePriceId(c.priceId)) {
    return { ok: false, code: 'invalid_plan', error: 'Invalid Paddle Price ID in handoff token.' };
  }
  if (opts.checkConfiguredPrice !== false) {
    const serverPriceId = paddlePriceId(c.planId, c.billingCycle);
    if (!serverPriceId || serverPriceId !== c.priceId) {
      return { ok: false, code: 'invalid_plan', error: 'Handoff Price ID does not match the server-configured plan price.' };
    }
  }
  const currencyCheck = validateHandoffCurrency(c.currency);
  if (!currencyCheck.ok) {
    return { ok: false, code: 'invalid_plan', error: currencyCheck.error };
  }
  if (c.consentVersion !== CHECKOUT_CONSENT_VERSION) {
    return { ok: false, code: 'invalid_token', error: 'Outdated consent version in handoff token.' };
  }

  return {
    ok: true,
    claims: {
      v: HANDOFF_TOKEN_VERSION,
      jti: c.jti,
      iss: CANONICAL_APP_ORIGIN,
      aud: c.aud,
      sub: c.sub,
      email: c.email.trim().toLowerCase(),
      planId: c.planId as CheckoutPlan,
      billingCycle: c.billingCycle as CheckoutCycle,
      priceId: c.priceId,
      currency: currencyCheck.currency,
      consentVersion: c.consentVersion,
      iat: c.iat,
      exp: c.exp,
    },
  };
}

/**
 * In-memory atomic single-use store for local tests and single-process verification.
 */
export function createMemoryReplayStore(): HandoffReplayStore {
  const seen = new Map<string, number>();
  return {
    async consume(entry) {
      const now = Math.floor(Date.now() / 1000);
      for (const [k, exp] of seen.entries()) {
        if (exp <= now) seen.delete(k);
      }
      if (seen.has(entry.jti)) return 'replay';
      seen.set(entry.jti, entry.exp);
      return 'consumed';
    },
  };
}

/**
 * Production replay store backed by public.billing_events UNIQUE (provider, event_id).
 * Fails closed when Supabase service-role credentials are missing or unreachable.
 */
export function createSupabaseReplayStore(): HandoffReplayStore {
  return {
    async consume(entry) {
      const url = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
      const key = env('SUPABASE_SERVICE_ROLE_KEY');
      if (!url || !key) {
        throw new Error('Replay protection store is not configured.');
      }
      const res = await fetch(`${url}/rest/v1/billing_events`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          provider: 'checkout_handoff',
          event_id: entry.jti,
          event_type: 'checkout.handoff.redeemed',
          user_id: entry.userId,
          email: entry.email,
        }),
      });
      if (res.status === 409) return 'replay';
      if (res.ok) return 'consumed';
      throw new Error(`Replay protection store failed with HTTP ${res.status}`);
    },
  };
}

export function isAllowedCanonicalReturnUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.origin !== CANONICAL_APP_ORIGIN) return false;
  if (parsed.pathname !== '/welcome' && parsed.pathname !== '/pricing') return false;
  return true;
}

export function buildCanonicalReturnUrl(opts: {
  outcome: HandoffOutcome;
  checkoutId?: string | null;
  planId?: string | null;
}): string {
  const path = opts.outcome === 'success' ? '/welcome' : '/pricing';
  const url = new URL(`${CANONICAL_APP_ORIGIN}${path}`);
  url.searchParams.set('payment', opts.outcome);
  if (opts.planId && VALID_PLANS.has(opts.planId)) {
    url.searchParams.set('plan', opts.planId);
  }
  const cleanTxn = String(opts.checkoutId || '').trim();
  if (opts.outcome === 'success' && TXN_ID_RE.test(cleanTxn)) {
    url.searchParams.set('checkout_id', cleanTxn);
  }
  return url.toString();
}

export function requestHostname(req: Request): string {
  const url = new URL(req.url);
  return (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host)
    .split(',')[0]
    .trim()
    .toLowerCase()
    .split(':')[0];
}

export function isAllowedHandoffOriginHeader(originHeader: string | null, allowedOrigins: readonly string[]): boolean {
  if (!originHeader) return true;
  const clean = originHeader.trim();
  if (allowedOrigins.includes(clean)) return true;
  if (firstEnv('PADDLE_ENV') !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean)) {
    return true;
  }
  return false;
}

export function handoffCorsHeaders(originHeader: string | null, allowedOrigins: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Origin',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    'CDN-Cache-Control': 'no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
    Pragma: 'no-cache',
    Expires: '0',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
  if (originHeader && isAllowedHandoffOriginHeader(originHeader, allowedOrigins)) {
    headers['Access-Control-Allow-Origin'] = originHeader.trim();
  }
  return headers;
}

export function handoffJson(
  req: Request,
  allowedOrigins: readonly string[],
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...handoffCorsHeaders(req.headers.get('origin'), allowedOrigins),
      'Content-Type': 'application/json',
    },
  });
}

export function handoffPreflight(req: Request, allowedOrigins: readonly string[]): Response {
  const origin = req.headers.get('origin');
  if (origin && !isAllowedHandoffOriginHeader(origin, allowedOrigins)) {
    return handoffJson(req, allowedOrigins, { error: 'Origin not allowed.' }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: handoffCorsHeaders(origin, allowedOrigins),
  });
}
