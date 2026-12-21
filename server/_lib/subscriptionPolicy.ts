/**
 * Subscription access policy: ONE rule used by the AI gate, the credit ledger, the monthly
 * credit reset, B2B entitlement and the frontend paywall.
 *
 * This is not a new commercial policy. It is the rule the product already applies in the
 * browser (`src/lib/paywall.ts` EXPIRED_STATUSES) and in the extension (`server/extension/me.ts`):
 * a subscription that is canceled, past_due, unpaid or expired is "lapsed" and gets no paid
 * subscription benefits. Before this change the server-side gates did not enforce it.
 *
 *   status                         subscription benefits (plan access, monthly credits)
 *   -----------------------------  ------------------------------------------------------
 *   active, trialing, (empty)      yes
 *   scheduled cancellation         yes, until Paddle moves the subscription to `canceled`
 *                                  (Paddle keeps `status: active` + `scheduled_change`)
 *   past_due                       YES for 7 days from profiles.past_due_since (owner decision, 2026-12-20),
 *                                  then NO. No new monthly credits are granted while past_due (refill needs a paid period).
 *   canceled / unpaid / expired    NO
 *   paused (app or Paddle pause)   NO, AI actions are refused outright (existing behaviour)
 *
 * What a lapsed account keeps: the remaining balance (nothing is deleted), the one-time free
 * allowance, Single Pass credits and BYOK where the user unlocked it explicitly. Monthly
 * credits are not spendable and are not refilled until the subscription is active again.
 *
 * Grace period: Paddle sets `past_due` while it retries a failed payment. Access continues for PAST_DUE_GRACE_DAYS (7)
 * from the moment the subscription first became past_due (`profiles.past_due_since`, set by a database trigger and never
 * by a client). It ends on its own: no job is needed, every check compares the clock. A recovered payment clears it.
 * Copies of this rule: supabase/functions/_shared/subscriptionPolicy.ts, src/lib/subscriptionStatus.ts and the SQL function
 * billing_subscription_effective_lapsed(). tests/subscription-policy.test.mjs and tests/past-due-grace.test.mjs fail if they drift.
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
 * Mirrors the SQL function billing_subscription_effective_lapsed().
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
 * Legacy AppSumo lifetime tier (0 = none, 1..3) from profiles.legacy_lifetime_tier. That column is a trusted copy of
 * the registry public.appsumo_legacy_holders (seeded only from redeemed codes, never writable by a user), so it is the
 * ONLY AppSumo signal the application honours. Plan labels and appsumo_* flags on the profile grant nothing.
 * Tier 1 = Standard level, 2 = Pro, 3 = Elite / Enterprise level. Lifetime rights are not subject to subscription lapse.
 */
export function legacyLifetimeTier(value: unknown): 0 | 1 | 2 | 3 {
  const n = Math.trunc(Number(value));
  return n >= 3 ? 3 : n === 2 ? 2 : n === 1 ? 1 : 0;
}

export function isPausedStatus(status: unknown): boolean {
  return String(status ?? '').trim().toLowerCase() === 'paused';
}

/**
 * The one answer to "does a paid plan's subscription status grant paid access right now?".
 * active / trialing (and a scheduled cancellation, which Paddle reports as `active` + scheduled_change): yes.
 * past_due: yes inside the 7-day grace, then no. paused, canceled, unpaid, expired: no.
 * Only the actual status decides; a pending cancellation or pause never revokes access by itself.
 */
export function grantsPaidAccess(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  return !isPausedStatus(status) && !isLapsedStatus(status, pastDueSince, now);
}

/** Statuses Paddle can report for a subscription that the webhook maps to a non-active state. */
export const NON_ACTIVE_PADDLE_STATUSES = ['past_due', 'paused', 'canceled'] as const;
