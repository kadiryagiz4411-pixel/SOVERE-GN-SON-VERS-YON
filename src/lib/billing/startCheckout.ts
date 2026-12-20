/**
 * Ask the server to mint a hosted checkout that carries user_id.
 */
import {
  CheckoutUnavailableError,
  friendlyCheckoutMessage,
  pricingFallbackPath,
} from '@/lib/billing/paymentFallback';

export interface CheckoutSession {
  url: string;
  priceId?: string;
  /** Paddle transaction created by the server (txn_...). */
  transactionId?: string;
}

/** Policy acceptance collected by the checkout consent dialog. The server validates it. */
export interface CheckoutConsentPayload {
  termsAccepted: boolean;
  refundPolicyAccepted: boolean;
  version: string;
}

export async function requestCheckoutSession(opts: {
  userId?: string | null;
  email?: string | null;
  planId?: string;
  billingCycle?: string;
  accessToken?: string | null;
  guestId?: string | null;
  /** Required by the server; a request without accepted consent is rejected with HTTP 400. */
  consent?: CheckoutConsentPayload;
}): Promise<CheckoutSession> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const fallback = pricingFallbackPath(opts.planId, opts.billingCycle);

  try {
    const res = await fetch('/api/billing/checkout', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        userId: opts.userId || undefined,
        email: opts.email || undefined,
        userEmail: opts.email || undefined,
        planId: opts.planId,
        billingCycle: opts.billingCycle,
        guestId: opts.guestId || undefined,
        consent: opts.consent,
      }),
    });

    const data = await res.json().catch(() => ({})) as {
      checkoutUrl?: string;
      url?: string;
      priceId?: string;
      checkoutId?: string;
      error?: string;
      fallbackUrl?: string;
    };
    const checkoutUrl = data.checkoutUrl || data.url;
    if (!res.ok || !checkoutUrl) {
      throw new CheckoutUnavailableError(
        friendlyCheckoutMessage(res.status, data.error),
        res.status || 503,
        data.fallbackUrl || fallback,
      );
    }
    return { url: checkoutUrl, priceId: data.priceId, transactionId: data.checkoutId || undefined };
  } catch (err) {
    if (err instanceof CheckoutUnavailableError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new CheckoutUnavailableError(friendlyCheckoutMessage(408), 408, fallback);
    }
    throw new CheckoutUnavailableError(
      err instanceof Error ? err.message : 'Could not create checkout',
      503,
      fallback,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function createHostedCheckout(opts: {
  userId?: string | null;
  email?: string | null;
  planId?: string;
  billingCycle?: string;
  accessToken?: string | null;
  guestId?: string | null;
  consent?: CheckoutConsentPayload;
}): Promise<string> {
  const session = await requestCheckoutSession(opts);
  return session.url;
}
