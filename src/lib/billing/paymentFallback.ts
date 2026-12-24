/** Graceful checkout / payment-unavailable helpers (no hard 402 UX). */

import {
  CHECKOUT_UNAVAILABLE_DESCRIPTION,
  CHECKOUT_UNAVAILABLE_HEADING,
  CHECKOUT_UNAVAILABLE_MESSAGE,
  SUPPORT_CONTACT_PATH,
} from '@/config/supportChannel';

export {
  CHECKOUT_UNAVAILABLE_DESCRIPTION,
  CHECKOUT_UNAVAILABLE_HEADING,
  CHECKOUT_UNAVAILABLE_MESSAGE,
  SUPPORT_CONTACT_PATH,
};

export const CHECKOUT_SUPPORT_HINT = CHECKOUT_UNAVAILABLE_DESCRIPTION;

export class CheckoutUnavailableError extends Error {
  readonly status: number;
  readonly fallbackPath: string;

  constructor(message: string, status = 503, fallbackPath = '/pricing') {
    super(message);
    this.name = 'CheckoutUnavailableError';
    this.status = status;
    this.fallbackPath = fallbackPath;
  }
}

export function isPaymentBlockedStatus(status: number): boolean {
  return status === 402 || status === 503 || status === 502 || status === 500 || status === 408;
}

export function friendlyCheckoutMessage(status: number, serverMessage?: string): string {
  const trimmed = String(serverMessage || '').trim();
  if (status === 503 || /payment approval|card payments are temporarily unavailable/i.test(trimmed)) {
    return CHECKOUT_UNAVAILABLE_MESSAGE;
  }
  if (status === 402) {
    return trimmed || 'Checkout is temporarily unavailable for this plan.';
  }
  if (status === 502) {
    return trimmed || 'Checkout provider is temporarily unavailable. Please try again later.';
  }
  if (status === 408) {
    return trimmed || 'Checkout timed out. Please try again.';
  }
  return trimmed || 'Could not start checkout. Please try again or open the Contact page.';
}

export function pricingFallbackPath(planId?: string, billingCycle?: string): string {
  const plan = String(planId || '').trim().toLowerCase();
  if (!plan) return '/pricing';
  const params = new URLSearchParams({ plan });
  const cycle =
    plan === 'single_pass'
      ? 'once'
      : billingCycle === 'yearly' || billingCycle === 'annual' || billingCycle === 'year'
        ? 'yearly'
        : billingCycle === 'once' || billingCycle === 'one_time'
          ? 'once'
          : 'monthly';
  params.set('cycle', cycle);
  return `/pricing?${params.toString()}`;
}

export function checkoutSupportHref(): string {
  return SUPPORT_CONTACT_PATH;
}
