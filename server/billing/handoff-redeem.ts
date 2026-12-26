/**
 * POST /api/billing/handoff/redeem
 *
 * Runs exclusively on the mutable, Paddle-approved checkout host configured in
 * CHECKOUT_HANDOFF_ORIGIN.
 *
 * Validates:
 * - Host and CSRF Origin strictly match CHECKOUT_HANDOFF_ORIGIN.
 * - HMAC-SHA256 signature, short TTL (<= 120s), issuer, audience, plan, currency and server Price ID.
 * - Cross-user isolation (rejects mismatched userId/email or foreign Bearer session).
 * - Supabase Auth admin verification that the subject still exists with confirmed email.
 * - Atomic single-use replay prevention (jti consumed once; replays return HTTP 409).
 * - Live Paddle approval for the exact checkout host (fail closed).
 * - Creates the Paddle transaction strictly server-side. Never grants credits on redirect.
 */
import { exposeApi } from '../_lib/http.js';
import { firstEnv } from '../_lib/env.js';
import { createPaddleCheckout, isPaddleTransactionId, paddleConfigured, paddlePriceId } from '../_lib/paddle.js';
import { liveSellerCheckoutApprovedForHost } from '../_lib/paddleApproval.js';
import { adminUser } from '../_lib/billingFulfill.js';
import { planAmountCents } from '../_lib/money.js';
import {
  CANONICAL_APP_ORIGIN,
  buildCanonicalReturnUrl,
  createSupabaseReplayStore,
  handoffJson,
  handoffPreflight,
  handoffSigningSecret,
  isAllowedHandoffOriginHeader,
  requestHostname,
  resolveCheckoutHandoffOrigin,
  verifyCheckoutHandoffToken,
  type HandoffReplayStore,
} from '../_lib/checkoutHandoff.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

async function verifyOptionalBearerMatches(
  req: Request,
  expectedUserId: string,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return { ok: true };
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) {
    return { ok: false, status: 503, error: 'Authentication verification is unavailable.' };
  }
  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (!res.ok) return { ok: false, status: 401, error: 'Invalid session presented with handoff token.' };
    const user = (await res.json()) as { id?: string };
    if (!user.id || user.id !== expectedUserId) {
      return { ok: false, status: 403, error: 'Cross-user handoff redemption rejected.' };
    }
    return { ok: true };
  } catch (err) {
    console.error('[handoff-redeem] optional auth verification failed', safeErrorMessage(err));
    return { ok: false, status: 503, error: 'Session verification unavailable.' };
  }
}

export async function handleHandoffRedeemRequest(
  req: Request,
  deps?: {
    replayStore?: HandoffReplayStore;
    isHostApproved?: (hostname: string) => Promise<boolean>;
    lookupAdminUser?: typeof adminUser;
    createTransaction?: typeof createPaddleCheckout;
    nowSeconds?: number;
  },
): Promise<Response> {
  const handoffOrigin = resolveCheckoutHandoffOrigin();
  const allowedOrigins = handoffOrigin.ok && handoffOrigin.origin ? [handoffOrigin.origin] : [];

  if (req.method === 'OPTIONS') return handoffPreflight(req, allowedOrigins);
  if (req.method !== 'POST') return handoffJson(req, allowedOrigins, { error: 'Method not allowed' }, 405);

  if (!handoffOrigin.ok || !handoffOrigin.origin || !handoffOrigin.hostname) {
    return handoffJson(
      req,
      allowedOrigins,
      {
        code: handoffOrigin.immutableDeployment ? 'immutable_checkout_host' : 'handoff_unconfigured',
        error: handoffOrigin.reason || 'Checkout handoff host is not configured.',
      },
      503,
    );
  }

  // CSRF & host lock: redemption must run on the exact configured checkout origin.
  const originHeader = req.headers.get('origin');
  if (originHeader && !isAllowedHandoffOriginHeader(originHeader, allowedOrigins)) {
    return handoffJson(req, allowedOrigins, { error: 'Cross-origin handoff redemption is not allowed.' }, 403);
  }
  const host = requestHostname(req);
  if (firstEnv('PADDLE_ENV') === 'production' && host !== handoffOrigin.hostname) {
    return handoffJson(req, allowedOrigins, { error: 'Handoff redemption must run on the approved checkout host.' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return handoffJson(req, allowedOrigins, { error: 'Invalid request body.' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return handoffJson(req, allowedOrigins, { error: 'Invalid JSON.' }, 400);
  }

  const secret = handoffSigningSecret();
  if (!secret) {
    return handoffJson(req, allowedOrigins, { code: 'handoff_unconfigured', error: 'Checkout handoff secret is not configured.' }, 503);
  }

  const verified = verifyCheckoutHandoffToken(body.handoffToken, {
    expectedAudienceOrigin: handoffOrigin.origin,
    nowSeconds: deps?.nowSeconds,
    secret,
    checkConfiguredPrice: true,
  });
  if (!verified.ok) {
    const status = verified.code === 'misconfigured' ? 503 : verified.code === 'wrong_audience' ? 403 : 401;
    return handoffJson(req, allowedOrigins, { code: verified.code, error: verified.error }, status);
  }
  const claims = verified.claims;

  // Cross-user isolation checks before consuming the token.
  if (typeof body.userId === 'string' && body.userId.trim() && body.userId.trim() !== claims.sub) {
    return handoffJson(req, allowedOrigins, { error: 'Cross-user handoff redemption rejected.' }, 403);
  }
  if (typeof body.email === 'string' && body.email.trim() && body.email.trim().toLowerCase() !== claims.email) {
    return handoffJson(req, allowedOrigins, { error: 'Cross-user handoff email mismatch rejected.' }, 403);
  }
  const bearerCheck = await verifyOptionalBearerMatches(req, claims.sub);
  if (!bearerCheck.ok) {
    return handoffJson(req, allowedOrigins, { error: bearerCheck.error }, bearerCheck.status);
  }

  if (!paddleConfigured()) {
    return handoffJson(req, allowedOrigins, { code: 'checkout_pending_approval', error: 'Checkout is not configured.' }, 503);
  }

  const approvalCheck = deps?.isHostApproved ?? liveSellerCheckoutApprovedForHost;
  if (!(await approvalCheck(handoffOrigin.hostname))) {
    return handoffJson(
      req,
      allowedOrigins,
      {
        code: 'checkout_pending_approval',
        error: 'Configured checkout domain is not approved in Paddle Live.',
      },
      503,
    );
  }

  // Re-verify the user server-side against Supabase Auth Admin.
  const lookupUser = deps?.lookupAdminUser ?? adminUser;
  let userRecord: { id: string; email: string; emailConfirmed: boolean } | null;
  try {
    userRecord = await lookupUser(claims.sub);
  } catch (err) {
    console.error('[handoff-redeem] user lookup failed', safeErrorMessage(err));
    return handoffJson(req, allowedOrigins, { error: 'User verification is temporarily unavailable.' }, 503);
  }
  if (!userRecord || !userRecord.emailConfirmed || userRecord.email.toLowerCase() !== claims.email) {
    return handoffJson(req, allowedOrigins, { error: 'User account is invalid or email is not confirmed.' }, 403);
  }

  // Re-resolve the Paddle Price ID strictly server-side; client price overrides are impossible.
  const serverPriceId = paddlePriceId(claims.planId, claims.billingCycle);
  if (!serverPriceId || serverPriceId !== claims.priceId) {
    return handoffJson(req, allowedOrigins, { error: 'Plan price configuration mismatch.' }, 400);
  }

  // Atomic single-use replay protection: consume jti before creating a Paddle transaction.
  const replayStore = deps?.replayStore ?? createSupabaseReplayStore();
  let consumeResult: 'consumed' | 'replay';
  try {
    consumeResult = await replayStore.consume({
      jti: claims.jti,
      userId: userRecord.id,
      email: userRecord.email,
      exp: claims.exp,
    });
  } catch (err) {
    console.error('[handoff-redeem] replay store unavailable', safeErrorMessage(err));
    return handoffJson(req, allowedOrigins, { error: 'Replay protection service is unavailable.' }, 503);
  }
  if (consumeResult === 'replay') {
    return handoffJson(req, allowedOrigins, { code: 'token_replayed', error: 'Handoff token has already been used.' }, 409);
  }

  const createTxn = deps?.createTransaction ?? createPaddleCheckout;
  const checkoutUrl = `${handoffOrigin.origin}/pay`;
  const paddle = await createTxn({
    priceId: serverPriceId,
    email: userRecord.email,
    userId: userRecord.id,
    planId: claims.planId,
    billingCycle: claims.billingCycle,
    checkoutUrl,
    extraCustomData: {
      consent_terms: 'accepted',
      consent_refund: 'accepted',
      consent_version: claims.consentVersion,
      consent_source: 'checkout_handoff_server_verified',
      handoff_jti: claims.jti,
      handoff_origin: CANONICAL_APP_ORIGIN,
    },
  });

  if ('error' in paddle || !isPaddleTransactionId(paddle.id)) {
    const detail = 'error' in paddle ? paddle.error : 'Paddle transaction id missing or invalid';
    console.error('[handoff-redeem] Paddle transaction creation failed', safeErrorMessage(detail));
    return handoffJson(
      req,
      allowedOrigins,
      {
        error: 'Could not initialize payment transaction. Please return to sovereignapp.pro and try again.',
        returnUrls: {
          failed: buildCanonicalReturnUrl({ outcome: 'failed', planId: claims.planId }),
        },
      },
      502,
    );
  }

  return handoffJson(req, allowedOrigins, {
    transactionId: paddle.id,
    checkoutUrl: paddle.url || '',
    priceId: paddle.priceId,
    planId: claims.planId,
    billingCycle: claims.billingCycle,
    currency: claims.currency,
    amountCents: planAmountCents(claims.planId, claims.billingCycle),
    email: userRecord.email,
    returnUrls: {
      success: buildCanonicalReturnUrl({ outcome: 'success', checkoutId: paddle.id, planId: claims.planId }),
      cancelled: buildCanonicalReturnUrl({ outcome: 'cancelled', planId: claims.planId }),
      failed: buildCanonicalReturnUrl({ outcome: 'failed', planId: claims.planId }),
      abandoned: buildCanonicalReturnUrl({ outcome: 'abandoned', planId: claims.planId }),
    },
  });
}

const api = exposeApi((req) => handleHandoffRedeemRequest(req));
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
