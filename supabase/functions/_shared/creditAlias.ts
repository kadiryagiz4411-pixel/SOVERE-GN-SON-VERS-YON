/**
 * Canonical monthly credit balance for Edge Functions.
 *
 * Same rule as src/lib/creditAccounting.ts, server/_lib/creditBalance.ts and the SQL function
 * billing_canonical_monthly_credits(): remaining_credits wins whenever it is stored (a stored 0 included);
 * credits_remaining and credits_balance are only fallbacks for a missing remaining_credits.
 * tests/credit-alias-consistency.test.mjs keeps the three copies identical.
 */
export interface CreditAliasRow {
  remaining_credits?: unknown;
  credits_remaining?: unknown;
  credits_balance?: unknown;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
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
