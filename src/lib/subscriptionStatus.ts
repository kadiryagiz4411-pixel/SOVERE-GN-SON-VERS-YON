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
 * Subscription statuses that get no paid subscription benefits (no plan access, no monthly credits). Same rule as the
 * server: server/_lib/subscriptionPolicy.ts. A scheduled cancellation is still `active` until Paddle reports `canceled`.
 * `past_due` keeps access for 7 days from `profiles.past_due_since` (owner decision), then lapses.
 * Callers that have the profile MUST pass `past_due_since`; without it `past_due` counts as lapsed.
 */
export const PAST_DUE_GRACE_DAYS = 7;
export const PAST_DUE_GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000;

/** Statuses that lose subscription benefits immediately. `past_due` is separate: it has a grace period. */
export const LAPSED_STATUSES = ['canceled', 'cancelled', 'unpaid', 'expired'] as const;

function toMillis(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function isPastDueStatus(status: unknown): boolean {
  return String(status ?? '').trim().toLowerCase() === 'past_due';
}

/** The instant the grace period ends, or null when the start is unknown. */
export function pastDueGraceEndsAt(pastDueSince: unknown): Date | null {
  const start = toMillis(pastDueSince);
  return start === null ? null : new Date(start + PAST_DUE_GRACE_MS);
}

/**
 * True when the subscription has lost its paid benefits. `past_due` keeps them for 7 days from
 * `pastDueSince`; an unknown start fails to the stricter side (lapsed). The boundary instant is lapsed.
 * Mirrors server/_lib/subscriptionPolicy.ts and the SQL function billing_subscription_effective_lapsed().
 */
export function isLapsedStatus(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  if ((LAPSED_STATUSES as readonly string[]).includes(value)) return true;
  if (value !== 'past_due') return false;
  const start = toMillis(pastDueSince);
  return start === null || now >= start + PAST_DUE_GRACE_MS;
}

/** past_due and still inside the grace period (access continues, the user should be warned). */
export function isInPastDueGrace(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  return isPastDueStatus(status) && !isLapsedStatus(status, pastDueSince, now);
}

/**
 * Same answer as server/_lib/subscriptionPolicy.ts grantsPaidAccess: active / trialing / scheduled cancellation yes,
 * past_due yes inside the 7-day grace, paused / canceled / unpaid / expired no. Display only; the server decides.
 */
export function grantsPaidAccess(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  return String(status ?? '').trim().toLowerCase() !== 'paused' && !isLapsedStatus(status, pastDueSince, now);
}