/**
 * Canonical monthly credit accounting.
 *
 * remaining_credits is the spendable monthly/AppSumo balance.
 * credits_remaining and credits_balance are aliases of that same number.
 * single_pass_credits is a separate one-time balance and is never folded in.
 */
export interface CreditAliasRow {
  remaining_credits?: unknown;
  credits_remaining?: unknown;
  credits_balance?: unknown;
  single_pass_credits?: unknown;
}

function finiteNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Canonical monthly balance. A stored 0 wins over a stale sibling alias. */
export function canonicalMonthlyCredits(row: CreditAliasRow | null | undefined): number {
  const remaining = finiteNumber(row?.remaining_credits);
  if (remaining != null) return Math.max(0, remaining);
  const creditsRemaining = finiteNumber(row?.credits_remaining);
  if (creditsRemaining != null) return Math.max(0, creditsRemaining);
  const balance = finiteNumber(row?.credits_balance);
  if (balance != null) return Math.max(0, balance);
  return 0;
}

export function syncedCreditAliases(balance: number): {
  remaining_credits: number;
  credits_remaining: number;
  credits_balance: number;
} {
  const next = Math.max(0, Math.floor(Number(balance) || 0));
  return {
    remaining_credits: next,
    credits_remaining: next,
    credits_balance: next,
  };
}

export function deductMonthlyCredits(row: CreditAliasRow, amount: number): CreditAliasRow & {
  remaining_credits: number;
  credits_remaining: number;
  credits_balance: number;
  single_pass_credits: number;
} {
  const cost = Math.max(0, Math.floor(Number(amount) || 0));
  const current = canonicalMonthlyCredits(row);
  if (cost < 1 || current < cost) {
    throw new Error('INSUFFICIENT_CREDITS');
  }
  return {
    ...syncedCreditAliases(current - cost),
    single_pass_credits: Math.max(0, finiteNumber(row.single_pass_credits) ?? 0),
  };
}
