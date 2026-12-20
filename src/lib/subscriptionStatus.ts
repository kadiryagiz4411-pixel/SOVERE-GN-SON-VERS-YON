/**
 * SaaS subscription statuses stored on profiles.subscription_status.
 * past_due and trialing must stay distinct from active.
 */
export const SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'paused',
  'canceled',
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export function normalizeSubscriptionStatus(raw: string | null | undefined): SubscriptionStatus {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'cancelled') return 'canceled';
  if ((SUBSCRIPTION_STATUSES as readonly string[]).includes(value)) {
    return value as SubscriptionStatus;
  }
  return 'active';
}

export function isLocalPauseActive(
  status: string | null | undefined,
  accountPaused?: boolean | null,
): boolean {
  return normalizeSubscriptionStatus(status) === 'paused' || accountPaused === true;
}

/**
 * Subscription statuses that get no paid subscription benefits (no plan access, no monthly
 * credits). Same rule as the server: server/_lib/subscriptionPolicy.ts. A scheduled cancellation
 * is still `active` until Paddle reports `canceled`. NEEDS OWNER DECISION: whether `past_due`
 * should keep access during Paddle's payment retries (no grace period exists today).
 */
export const LAPSED_STATUSES = ['canceled', 'cancelled', 'past_due', 'unpaid', 'expired'] as const;

export function isLapsedStatus(raw: string | null | undefined): boolean {
  return (LAPSED_STATUSES as readonly string[]).includes(String(raw ?? '').trim().toLowerCase());
}