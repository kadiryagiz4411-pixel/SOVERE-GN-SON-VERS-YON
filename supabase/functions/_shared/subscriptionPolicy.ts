/**
 * Edge Function copy of server/_lib/subscriptionPolicy.ts (see that file for the policy table and the 7-day past_due grace).
 * tests/subscription-policy.test.mjs and tests/past-due-grace.test.mjs fail if the copies drift apart.
 */
export const PAST_DUE_GRACE_DAYS = 7;
export const PAST_DUE_GRACE_MS = PAST_DUE_GRACE_DAYS * 24 * 60 * 60 * 1000;

/** Statuses that lose subscription benefits immediately. `past_due` is separate: it has a grace period. */
export const LAPSED_STATUSES = ["canceled", "cancelled", "unpaid", "expired"] as const;

function toMillis(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const ms = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function isPastDueStatus(status: unknown): boolean {
  return String(status ?? "").trim().toLowerCase() === "past_due";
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
  const value = String(status ?? "").trim().toLowerCase();
  if ((LAPSED_STATUSES as readonly string[]).includes(value)) return true;
  if (value !== "past_due") return false;
  const start = toMillis(pastDueSince);
  return start === null || now >= start + PAST_DUE_GRACE_MS;
}

/** past_due and still inside the grace period (access continues, the user should be warned). */
export function isInPastDueGrace(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  return isPastDueStatus(status) && !isLapsedStatus(status, pastDueSince, now);
}
export function isPausedStatus(status: unknown): boolean {
  return String(status ?? "").trim().toLowerCase() === "paused";
}

/** Same answer as server/_lib/subscriptionPolicy.ts grantsPaidAccess (paused, canceled, unpaid, expired: no; past_due only inside the grace). */
export function grantsPaidAccess(status: unknown, pastDueSince?: unknown, now: number = Date.now()): boolean {
  return !isPausedStatus(status) && !isLapsedStatus(status, pastDueSince, now);
}
