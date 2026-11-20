/**
 * Provider agnostic billing facade for the client.
 * Checkout is minted by POST /api/billing/checkout. The active processor
 * is configured server side; this module never names a vendor in UI copy.
 */

import { createHostedCheckout } from '@/lib/billing/startCheckout';
import { pollBillingActivation } from '@/lib/billing/pollActivation';
import {
  attachAffiliateTracking,
  attachCheckoutIdentity,
  getBillingFallbackUrl,
  isBrokenCheckoutUrl,
  sanitizeCheckoutUrl,
} from '@/lib/checkout';

export type BillingCycle = 'monthly' | 'yearly' | 'once' | string;

export interface StartCheckoutOptions {
  userId?: string | null;
  email?: string | null;
  planId?: string;
  billingCycle?: BillingCycle;
  accessToken?: string | null;
  guestId?: string | null;
}

export interface OpenCheckoutOptions {
  checkoutUrl: string;
  email?: string | null;
  userId?: string | null;
}

/** Mint a hosted checkout URL for the given plan. */
export async function startCheckout(opts: StartCheckoutOptions): Promise<string> {
  return createHostedCheckout(opts);
}

/** Open a sanitized hosted checkout URL in a new tab. */
export function openCheckout(opts: OpenCheckoutOptions): string {
  const safeBase = isBrokenCheckoutUrl(opts.checkoutUrl)
    ? getBillingFallbackUrl()
    : sanitizeCheckoutUrl(opts.checkoutUrl);
  const enriched = attachAffiliateTracking(
    attachCheckoutIdentity(safeBase, opts.email, opts.userId),
  );
  const finalUrl = /^https?:\/\//i.test(enriched)
    ? enriched
    : (enriched.startsWith('/') ? enriched : getBillingFallbackUrl());

  try {
    window.open(finalUrl, '_blank', 'noopener,noreferrer');
  } catch (err) {
    console.error('[Billing] Open checkout failed', err, { finalUrl });
    throw err;
  }
  return finalUrl;
}

/** Mint and open checkout in one step. Falls back to /pricing on failure. */
export async function startAndOpenCheckout(opts: StartCheckoutOptions): Promise<string> {
  try {
    const url = await startCheckout(opts);
    return openCheckout({ checkoutUrl: url, email: opts.email, userId: opts.userId });
  } catch (err) {
    const fallback = getBillingFallbackUrl(opts.planId, opts.billingCycle);
    openCheckout({ checkoutUrl: fallback, email: opts.email, userId: opts.userId });
    throw err;
  }
}

/** Poll entitlement activation after a successful checkout return. */
export async function waitForActivation(params: Parameters<typeof pollBillingActivation>[0]) {
  return pollBillingActivation(params);
}

export const billing = {
  startCheckout,
  openCheckout,
  startAndOpenCheckout,
  waitForActivation,
  getBillingFallbackUrl,
} as const;

export default billing;
