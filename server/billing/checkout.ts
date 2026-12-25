/**
 * POST /api/billing/checkout
 * Paddle Billing hosted checkout. Price IDs stay server-side.
 * Amounts come from server/_lib/money.ts.
 */
import { preflight, json } from '../_lib/cors.js';
import { CHECKOUT_UNAVAILABLE_MESSAGE, SUPPORT_CONTACT_PATH } from '../_lib/support.js';
import { exposeApi } from '../_lib/http.js';
import { firstEnv } from '../_lib/env.js';
import { createPaddleCheckout, paddleApiKey, paddleConfigured, paddlePriceId } from '../_lib/paddle.js';
import { paddleEnvironmentProblem } from '../_lib/paddleEnv.js';
import { liveSellerCheckoutApproved } from '../_lib/paddleApproval.js';
import { SINGLE_PASS_USD, planAmountCents } from '../_lib/money.js';
import { validateCheckoutRequest } from '../_lib/checkoutRequest.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

/** The single canonical production origin. */
export const CANONICAL_ORIGIN = 'https://sovereignapp.pro';

/**
 * Origin used for links the server hands back (the pricing fallback).
 * In production it is always the canonical origin: never a Host header, an old
 * deployment URL or the www host. Preview and local builds keep the request host.
 */
export function originFrom(req: Request): string {
  if (firstEnv('PADDLE_ENV') === 'production') return CANONICAL_ORIGIN;
  const url = new URL(req.url);
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host).split(',')[0].trim();
  if (host === 'www.sovereignapp.pro' || host === 'sovereignapp.pro') return CANONICAL_ORIGIN;
  const proto = host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https';
  return `${proto}://${host}`;
}

/** Live checkout may be created only for the canonical sales host. Preview hosts are refused. */
export function liveCheckoutHostAllowed(req: Request): boolean {
  if (firstEnv('PADDLE_ENV') !== 'production') return true;
  const url = new URL(req.url);
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host).split(',')[0].trim().toLowerCase().split(':')[0];
  return host === 'sovereignapp.pro' || host === 'www.sovereignapp.pro';
}

function isSinglePass(planId?: string): boolean {
  return /single.?pass|one.?pass|one.?time/.test(String(planId || '').toLowerCase());
}

async function callerIdentity(req: Request): Promise<{ userId?: string; email?: string; rejected?: 'invalid' | 'unconfirmed' | 'unavailable' }> {
  const auth = req.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!token) {
    // Guest checkout: ignore client-supplied user ids and emails. Paddle collects
    // the buyer email; the webhook reads custom_data or the Paddle customer record.
    return {};
  }
  if (!supabaseUrl || !anon) return { rejected: 'unavailable' };
  try {
    const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (res.status >= 500 || res.status === 429) return { rejected: 'unavailable' };
    if (!res.ok) return { rejected: 'invalid' };
    const user = await res.json() as { id?: string; email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
    if (!user.id) return { rejected: 'invalid' };
    if (!user.email_confirmed_at && !user.confirmed_at) return { rejected: 'unconfirmed' };
    return {
      userId: user.id,
      email: (user.email || '').trim().toLowerCase() || undefined,
    };
  } catch (err) {
    console.error('[checkout] auth lookup failed', safeErrorMessage(err));
    return { rejected: 'unavailable' };
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    let body: {
      userId?: string;
      email?: string;
      userEmail?: string;
      planId?: string;
      billingCycle?: string;
      consent?: unknown;
      guestId?: string;
    };
    try {
      body = await req.json();
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid request body' }, 400);
    }

    // Validate plan, billing cycle and policy acceptance before anything else.
    // Invalid requests never reach Paddle and never create a transaction.
    const validated = validateCheckoutRequest(body);
    if (!validated.ok) {
      return json({ error: validated.error, field: validated.field }, 400);
    }
    const { planId, billingCycle, consentCustomData } = validated.value;

    const identity = await callerIdentity(req);
    if (identity.rejected === 'invalid') {
      return json({ error: 'Your session is not valid. Please sign in again.' }, 401);
    }
    if (identity.rejected === 'unconfirmed') {
      return json({ error: 'Confirm your email before checkout.' }, 403);
    }
    if (identity.rejected === 'unavailable') {
      return json({ error: 'Sign-in could not be verified. Please try again.' }, 503);
    }
    const origin = originFrom(req);
    if (!liveCheckoutHostAllowed(req)) {
      return json({
        error: 'Live checkout is available only on https://sovereignapp.pro.',
        fallbackUrl: `${CANONICAL_ORIGIN}/pricing`,
        supportPath: SUPPORT_CONTACT_PATH,
      }, 403);
    }
    const priceId = paddlePriceId(planId, billingCycle);

    if (!paddleConfigured()) {
      // Fixed reason strings only (never a value): tells the operator what to fix.
      const reason = paddleEnvironmentProblem() || (!paddleApiKey() ? 'PADDLE_API_KEY is not set' : 'Paddle is not configured');
      console.error('[checkout] Paddle not configured:', reason);
      return json({
        code: 'checkout_pending_approval',
        error: CHECKOUT_UNAVAILABLE_MESSAGE,
        fallbackUrl: `${origin}/pricing`,
        supportPath: SUPPORT_CONTACT_PATH,
      }, 503);
    }
    if (!priceId) {
      return json({
        error: 'This plan is not available for card checkout yet. You can continue reviewing plans.',
        fallbackUrl: `${origin}/pricing`,
        supportPath: SUPPORT_CONTACT_PATH,
      }, 503);
    }
    if (!(await liveSellerCheckoutApproved())) {
      return json({
        code: 'checkout_pending_approval',
        error: CHECKOUT_UNAVAILABLE_MESSAGE,
        fallbackUrl: `${origin}/pricing`,
        supportPath: SUPPORT_CONTACT_PATH,
      }, 503);
    }

    const paddle = await createPaddleCheckout({
      priceId,
      email: identity.email,
      userId: identity.userId,
      planId,
      billingCycle,
      guestId: body.guestId,
      extraCustomData: consentCustomData,
    });
    if ('url' in paddle) {
      return json({
        checkoutUrl: paddle.url,
        url: paddle.url,
        checkoutId: paddle.id,
        priceId: paddle.priceId,
        provider: 'paddle',
        amountCents: planAmountCents(planId, billingCycle),
        ...(isSinglePass(planId) ? { description: `Single Pass: one AI generation, for example one tailored CV or one proposal. $${SINGLE_PASS_USD.toFixed(2)}, one-time, no subscription. Job match analysis does not use this pass.` } : {}),
      });
    }
    console.error('[checkout] Paddle failed', safeErrorMessage(paddle.error));
    return json({
      // Fixed text: Paddle's own detail goes to the (sanitized) log only, never to the browser.
      error: 'Checkout is temporarily unavailable. Please try again later or review plans.',
      fallbackUrl: `${origin}/pricing`,
      supportPath: SUPPORT_CONTACT_PATH,
    }, 502);
  } catch (err: unknown) {
    console.error('Checkout handler exception:', safeErrorMessage(err));
    return json({
      error: 'Could not start checkout. Please try again later or open the Contact page.',
      fallbackUrl: '/pricing',
      supportPath: SUPPORT_CONTACT_PATH,
    }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
