/**
 * Client-side helpers for secure cross-origin checkout handoff.
 *
 * - Opt-in only: active when VITE_CHECKOUT_HANDOFF_ORIGIN is explicitly configured.
 * - Never sends Supabase tokens or JWTs in URLs; requests a short-lived signed
 *   single-use handoff token via POST /api/billing/handoff with Authorization header.
 * - Restricts every post-checkout return URL strictly to https://sovereignapp.pro.
 */
import { initializePaddle } from '@paddle/paddle-js';
import { paddleClientConfig } from '@/lib/paddleClient';
import type { CheckoutConsentPayload } from '@/lib/billing/startCheckout';

export const CANONICAL_RETURN_ORIGIN = 'https://sovereignapp.pro';

const SAFE_PLANS = new Set(['standard', 'pro', 'elite', 'enterprise', 'single_pass']);
const SAFE_CYCLES = new Set(['monthly', 'yearly', 'once']);

/**
 * Builds the canonical https://sovereignapp.pro/auth redirect URL when a
 * signed-out visitor initiates checkout while cross-origin handoff is enabled.
 * Preserves only validated planId and billingCycle values and never leaks secrets.
 */
export function buildHandoffAuthRedirectUrl(planId?: string | null, billingCycle?: string | null): string {
  const rawPlan = String(planId || '').trim().toLowerCase();
  const plan = SAFE_PLANS.has(rawPlan) ? rawPlan : 'standard';
  const rawCycle = String(billingCycle || '').trim().toLowerCase();
  const cycle = plan === 'single_pass'
    ? 'once'
    : (SAFE_CYCLES.has(rawCycle) && rawCycle !== 'once' ? rawCycle : 'monthly');

  const returnPath = `/pricing?plan=${encodeURIComponent(plan)}&cycle=${encodeURIComponent(cycle)}`;
  const authUrl = new URL(`${CANONICAL_RETURN_ORIGIN}/auth`);
  authUrl.searchParams.set('redirect', returnPath);
  authUrl.searchParams.set('plan', plan);
  authUrl.searchParams.set('cycle', cycle);
  return authUrl.toString();
}

export interface HandoffMintResponse {
  handoffToken: string;
  handoffUrl: string;
  audienceOrigin: string;
  expiresAt: string;
  expiresInSeconds: number;
  returnUrl: string;
}

export interface HandoffRedeemResponse {
  transactionId: string;
  checkoutUrl: string;
  priceId: string;
  planId: string;
  billingCycle: string;
  currency: string;
  amountCents: number;
  email?: string;
  returnUrls: {
    success: string;
    cancelled: string;
    failed: string;
    abandoned: string;
  };
}

export function configuredHandoffOrigin(): string {
  const raw = String(import.meta.env.VITE_CHECKOUT_HANDOFF_ORIGIN || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function isOnDedicatedCheckoutHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host === 'pay.sovereignapp.pro') return true;
  const target = configuredHandoffOrigin();
  return Boolean(target && target !== CANONICAL_RETURN_ORIGIN && window.location.origin === target);
}

export function isHandoffCheckoutEnabled(): boolean {
  const target = configuredHandoffOrigin();
  if (!target || typeof window === 'undefined') return false;
  return window.location.origin !== target;
}

export function sanitizeCanonicalReturnUrl(raw: string | null | undefined, fallbackPath: '/welcome' | '/pricing' = '/pricing'): string {
  const fallback = `${CANONICAL_RETURN_ORIGIN}${fallbackPath}`;
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.origin !== CANONICAL_RETURN_ORIGIN) return fallback;
    if (parsed.pathname !== '/welcome' && parsed.pathname !== '/pricing') return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export async function requestCheckoutHandoff(opts: {
  planId: string;
  billingCycle: string;
  accessToken: string;
  consent: CheckoutConsentPayload;
  currency?: string;
}): Promise<HandoffMintResponse> {
  const res = await fetch('/api/billing/handoff', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${opts.accessToken}`,
    },
    body: JSON.stringify({
      planId: opts.planId,
      billingCycle: opts.billingCycle,
      currency: opts.currency || 'USD',
      consent: opts.consent,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<HandoffMintResponse> & { error?: string };
  if (!res.ok || !data.handoffUrl || !data.handoffToken) {
    throw new Error(data.error || 'Could not initiate secure payment handoff.');
  }
  return data as HandoffMintResponse;
}

export async function redeemCheckoutHandoff(handoffToken: string): Promise<HandoffRedeemResponse> {
  const res = await fetch('/api/billing/handoff/redeem', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ handoffToken }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<HandoffRedeemResponse> & { error?: string };
  if (!res.ok || !data.transactionId || !data.returnUrls) {
    throw new Error(data.error || 'Payment handoff token is invalid, expired, or already used.');
  }
  return data as HandoffRedeemResponse;
}

/**
 * Opens Paddle.js overlay on the approved checkout host for a server-redeemed
 * transaction and returns the browser strictly to https://sovereignapp.pro on
 * completion, cancellation, error, or abandonment.
 */
export async function launchHandoffCheckoutOverlay(
  redeemed: HandoffRedeemResponse,
  callbacks: {
    onCompleted: (returnUrl: string) => void;
    onCancelled: (returnUrl: string) => void;
    onFailed: (returnUrl: string) => void;
  },
): Promise<boolean> {
  const config = paddleClientConfig();
  if (!config.ok || typeof window === 'undefined') return false;

  const successUrl = sanitizeCanonicalReturnUrl(redeemed.returnUrls.success, '/welcome');
  const cancelledUrl = sanitizeCanonicalReturnUrl(redeemed.returnUrls.cancelled, '/pricing');
  const failedUrl = sanitizeCanonicalReturnUrl(redeemed.returnUrls.failed, '/pricing');

  let completed = false;
  const paddle = await initializePaddle({
    environment: config.env,
    token: config.token,
    eventCallback(event) {
      if (event?.name === 'checkout.completed') {
        completed = true;
        callbacks.onCompleted(successUrl);
      } else if (event?.name === 'checkout.closed' && !completed) {
        callbacks.onCancelled(cancelledUrl);
      } else if (event?.name === 'checkout.error') {
        callbacks.onFailed(failedUrl);
      }
    },
  });
  if (!paddle) return false;

  paddle.Checkout.open({
    transactionId: redeemed.transactionId,
    settings: { displayMode: 'overlay', variant: 'one-page' },
    ...(redeemed.email ? { customer: { email: redeemed.email } } : {}),
  });
  return true;
}
