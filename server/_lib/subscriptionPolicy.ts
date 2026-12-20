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
 *   past_due                       NO  (there is no grace period; see NEEDS OWNER DECISION)
 *   canceled / unpaid / expired    NO
 *   paused (app or Paddle pause)   NO, AI actions are refused outright (existing behaviour)
 *
 * What a lapsed account keeps: the remaining balance (nothing is deleted), the one-time free
 * allowance, Single Pass credits and BYOK where the user unlocked it explicitly. Monthly
 * credits are not spendable and are not refilled until the subscription is active again.
 *
 * NEEDS OWNER DECISION: Paddle sets `past_due` while it retries a failed payment. If a grace
 * period during those retries is wanted, remove 'past_due' from LAPSED_STATUSES here, in
 * supabase/functions/_shared/subscriptionPolicy.ts, in src/lib/subscriptionStatus.ts and in
 * the SQL function billing_subscription_is_lapsed(). tests/subscription-policy.test.mjs
 * fails if the four copies drift apart.
 */
export const LAPSED_STATUSES = ['canceled', 'cancelled', 'past_due', 'unpaid', 'expired'] as const;

export function isLapsedStatus(status: unknown): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return (LAPSED_STATUSES as readonly string[]).includes(value);
}

export function isPausedStatus(status: unknown): boolean {
  return String(status ?? '').trim().toLowerCase() === 'paused';
}

/** Statuses Paddle can report for a subscription that the webhook maps to a non-active state. */
export const NON_ACTIVE_PADDLE_STATUSES = ['past_due', 'paused', 'canceled'] as const;
