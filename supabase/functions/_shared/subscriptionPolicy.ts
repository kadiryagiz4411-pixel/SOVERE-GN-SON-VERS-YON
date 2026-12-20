/**
 * Edge Function copy of server/_lib/subscriptionPolicy.ts (see that file for the policy table).
 * tests/subscription-policy.test.mjs fails if the copies drift apart.
 */
export const LAPSED_STATUSES = ["canceled", "cancelled", "past_due", "unpaid", "expired"] as const;

export function isLapsedStatus(status: unknown): boolean {
  const value = String(status ?? "").trim().toLowerCase();
  return (LAPSED_STATUSES as readonly string[]).includes(value);
}

export function isPausedStatus(status: unknown): boolean {
  return String(status ?? "").trim().toLowerCase() === "paused";
}
