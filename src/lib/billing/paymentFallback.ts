/** Graceful checkout / payment-unavailable helpers (no hard 402 UX). */

import { SELLER_PROFILE } from '@/config/legal';

export const BILLING_SUPPORT_EMAIL: string = SELLER_PROFILE.supportEmail;

export const BANK_TRANSFER_HINT =
  `If hosted checkout is unavailable, email ${BILLING_SUPPORT_EMAIL} with your plan and account email for a manual invoice or bank transfer.`;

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
  if (status === 402) {
    return trimmed || 'Checkout is temporarily unavailable for this plan.';
  }
  if (status === 503) {
    return trimmed || 'Checkout is not configured yet. You can still review plans or request a manual invoice.';
  }
  if (status === 502) {
    return trimmed || 'Checkout provider is temporarily unavailable. Please try again or request a manual invoice.';
  }
  if (status === 408) {
    return trimmed || 'Checkout timed out. Please try again or request a manual invoice.';
  }
  return trimmed || 'Could not start checkout. Please try again or contact support.';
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

export function checkoutSupportMailto(planId?: string): string {
  const subject = encodeURIComponent(
    planId ? `Manual invoice request: ${planId}` : 'Manual invoice / bank transfer request',
  );
  const body = encodeURIComponent(
    [
      'Hello Sovereign support,',
      '',
      'Hosted checkout was unavailable. Please send a manual invoice or bank transfer instructions.',
      planId ? `Plan: ${planId}` : '',
      'Account email:',
      '',
      'Thank you.',
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return `mailto:${BILLING_SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
}
