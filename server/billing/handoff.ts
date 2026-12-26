/**
 * POST /api/billing/handoff
 *
 * Runs on https://sovereignapp.pro for signed-in, email-confirmed users.
 * Issues a short-lived (120s), single-use, HMAC-signed checkout handoff token
 * targeted strictly at a mutable, Paddle-approved checkout origin configured in
 * CHECKOUT_HANDOFF_ORIGIN.
 *
 * Never places Supabase JWTs, access tokens, refresh tokens or passwords in URLs
 * or handoff tokens. Fails closed when CHECKOUT_HANDOFF_ORIGIN is unset,
 * points to an immutable deployment URL, or is not approved in Paddle Live.
 */
import { exposeApi } from '../_lib/http.js';
import { firstEnv } from '../_lib/env.js';
import { validateCheckoutRequest } from '../_lib/checkoutRequest.js';
import { paddleConfigured, paddlePriceId } from '../_lib/paddle.js';
import { liveSellerCheckoutApprovedForHost } from '../_lib/paddleApproval.js';
import {
  CANONICAL_APP_ORIGIN,
  HANDOFF_TOKEN_TTL_SECONDS,
  buildCanonicalReturnUrl,
  handoffJson,
  handoffPreflight,
  handoffSigningSecret,
  isAllowedHandoffOriginHeader,
  requestHostname,
  resolveCheckoutHandoffOrigin,
  signCheckoutHandoffToken,
  validateHandoffCurrency,
} from '../_lib/checkoutHandoff.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

export const config = { runtime: 'nodejs', maxDuration: 20 };

const ALLOWED_ISSUER_ORIGINS = [CANONICAL_APP_ORIGIN] as const;

async function verifyAuthenticatedCaller(
  req: Request,
): Promise<{ ok: boolean; userId?: string; email?: string; status?: number; error?: string }> {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Sign in on sovereignapp.pro before starting checkout.' };
  }
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) {
    return { ok: false, status: 503, error: 'Authentication verification is unavailable.' };
  }
  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (res.status >= 500 || res.status === 429) {
      return { ok: false, status: 503, error: 'Sign-in could not be verified. Please try again.' };
    }
    if (!res.ok) {
      return { ok: false, status: 401, error: 'Your session is not valid. Please sign in again.' };
    }
    const user = (await res.json()) as {
      id?: string;
      email?: string;
      email_confirmed_at?: string | null;
      confirmed_at?: string | null;
    };
    const email = String(user.email || '').trim().toLowerCase();
    if (!user.id || !email) {
      return { ok: false, status: 401, error: 'Your session is not valid. Please sign in again.' };
    }
    if (!user.email_confirmed_at && !user.confirmed_at) {
      return { ok: false, status: 403, error: 'Confirm your email before checkout.' };
    }
    return { ok: true, userId: user.id, email };
  } catch (err) {
    console.error('[handoff] auth lookup failed', safeErrorMessage(err));
    return { ok: false, status: 503, error: 'Sign-in could not be verified. Please try again.' };
  }
}

export async function handleHandoffRequest(
  req: Request,
  deps?: {
    isHostApproved?: (hostname: string) => Promise<boolean>;
    nowSeconds?: number;
  },
): Promise<Response> {
  if (req.method === 'OPTIONS') return handoffPreflight(req, ALLOWED_ISSUER_ORIGINS);
  if (req.method !== 'POST') return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Method not allowed' }, 405);

  const originHeader = req.headers.get('origin');
  if (originHeader && !isAllowedHandoffOriginHeader(originHeader, ALLOWED_ISSUER_ORIGINS)) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Cross-site handoff origin is not allowed.' }, 403);
  }

  if (firstEnv('PADDLE_ENV') === 'production') {
    const host = requestHostname(req);
    if (host !== 'sovereignapp.pro' && host !== 'www.sovereignapp.pro') {
      return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Checkout handoff must be initiated from sovereignapp.pro.' }, 403);
    }
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Invalid request body.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Invalid JSON.' }, 400);
  }

  const validated = validateCheckoutRequest({
    planId: body.planId,
    billingCycle: body.billingCycle,
    consent: body.consent,
  });
  if (!validated.ok || !validated.value) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: validated.error, field: validated.field }, 400);
  }

  const currencyCheck = validateHandoffCurrency(body.currency);
  if (!currencyCheck.ok) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: currencyCheck.error, field: 'currency' }, 400);
  }

  const caller = await verifyAuthenticatedCaller(req);
  if (!caller.ok) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: caller.error }, caller.status);
  }

  // Prevent cross-user spoofing if a caller explicitly supplies another user's identity.
  if (typeof body.userId === 'string' && body.userId.trim() && body.userId.trim() !== caller.userId) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Cross-user handoff request rejected.' }, 403);
  }
  if (typeof body.email === 'string' && body.email.trim() && body.email.trim().toLowerCase() !== caller.email) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'Cross-user handoff email mismatch rejected.' }, 403);
  }

  const handoffOrigin = resolveCheckoutHandoffOrigin();
  if (!handoffOrigin.ok || !handoffOrigin.origin || !handoffOrigin.hostname) {
    return handoffJson(
      req,
      ALLOWED_ISSUER_ORIGINS,
      {
        code: handoffOrigin.immutableDeployment ? 'immutable_checkout_host' : 'handoff_unconfigured',
        error: handoffOrigin.reason || 'Checkout handoff host is not configured.',
      },
      503,
    );
  }

  const secret = handoffSigningSecret();
  if (!secret) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { code: 'handoff_unconfigured', error: 'Checkout handoff secret is not configured.' }, 503);
  }

  if (!paddleConfigured()) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { code: 'checkout_pending_approval', error: 'Checkout is not configured.' }, 503);
  }

  const { planId, billingCycle } = validated.value;
  const priceId = paddlePriceId(planId, billingCycle);
  if (!priceId) {
    return handoffJson(req, ALLOWED_ISSUER_ORIGINS, { error: 'This plan is not available for checkout yet.' }, 503);
  }

  const approvalCheck = deps?.isHostApproved ?? liveSellerCheckoutApprovedForHost;
  const approved = await approvalCheck(handoffOrigin.hostname);
  if (!approved) {
    return handoffJson(
      req,
      ALLOWED_ISSUER_ORIGINS,
      {
        code: 'checkout_pending_approval',
        error: 'Configured checkout domain is not approved in Paddle Live.',
      },
      503,
    );
  }

  const { token, claims } = signCheckoutHandoffToken(
    {
      audienceOrigin: handoffOrigin.origin,
      userId: caller.userId,
      email: caller.email,
      planId,
      billingCycle,
      priceId,
      currency: currencyCheck.currency,
      consentVersion: validated.value.consentCustomData.consent_version,
      nowSeconds: deps?.nowSeconds,
    },
    secret,
  );

  const handoffUrl = `${handoffOrigin.origin}/pay?handoff=${encodeURIComponent(token)}`;
  return handoffJson(req, ALLOWED_ISSUER_ORIGINS, {
    handoffToken: token,
    handoffUrl,
    audienceOrigin: handoffOrigin.origin,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    expiresInSeconds: HANDOFF_TOKEN_TTL_SECONDS,
    returnUrl: buildCanonicalReturnUrl({ outcome: 'success', planId }),
  });
}

const api = exposeApi((req) => handleHandoffRequest(req));
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
