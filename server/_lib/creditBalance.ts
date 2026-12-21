/**
 * Canonical monthly credit balance for server code.
 *
 * Same rule as src/lib/creditAccounting.ts and the SQL function billing_canonical_monthly_credits():
 *   remaining_credits is the spendable monthly balance and always wins when it is stored (a stored 0 included);
 *   credits_remaining and credits_balance are only fallbacks for a missing (NULL / non-numeric) remaining_credits.
 * single_pass_credits is a separate balance and is never folded in here.
 *
 * tests/credit-alias-consistency.test.mjs keeps this file, the Edge copy and the browser copy identical.
 */
export interface CreditAliasRow {
  remaining_credits?: unknown;
  credits_remaining?: unknown;
  credits_balance?: unknown;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function canonicalMonthlyCredits(row: CreditAliasRow | null | undefined): number {
  const remaining = finiteNumber(row?.remaining_credits);
  if (remaining != null) return Math.max(0, remaining);
  const creditsRemaining = finiteNumber(row?.credits_remaining);
  if (creditsRemaining != null) return Math.max(0, creditsRemaining);
  const balance = finiteNumber(row?.credits_balance);
  if (balance != null) return Math.max(0, balance);
  return 0;
}
