/**
 * Ask the server to mint a hosted checkout that carries user_id.
 */
import {
  CheckoutUnavailableError,
  friendlyCheckoutMessage,
  pricingFallbackPath,
} from '@/lib/billing/paymentFallback';

export async function createHostedCheckout(opts: {
  userId?: string | null;
  email?: string | null;
  planId?: string;
  billingCycle?: string;
  accessToken?: string | null;
  guestId?: string | null;
}): Promise<string> {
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
      }),
    });

    const data = await res.json().catch(() => ({})) as {
      checkoutUrl?: string;
      url?: string;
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
    return checkoutUrl;
  } catch (err) {
    if (err instanceof CheckoutUnavailableError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new CheckoutUnavailableError(
        friendlyCheckoutMessage(408),
        408,
        fallback,
      );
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
