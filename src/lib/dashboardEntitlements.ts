/**
 * One place that turns "what the database and the session say" into what the Dashboard may show.
 *
 * Rules (each one fixes a bug that put wrong numbers in front of users):
 *  - "Unlimited" is shown only for the owner / administrator. A paid plan, a trial, B2B access or a stored personal
 *    API key never turns a balance into "unlimited" on screen.
 *  - A personal API key is never named or displayed on the Dashboard.
 *  - While the profile has not been read, or the read failed, no number is shown at all (no 0, no default limit).
 *  - The limit shown is the real monthly limit from the profile; when it is unknown only the balance is shown.
 *  - Invented "daily limits" (never enforced by the server) are not shown. What the server really spends is credits
 *    (20 per proposal or CV) after one free proposal and one free CV per account.
 */
import { COST_PER_ACTION } from './credits.ts';

export type ProfileLoadState = 'loading' | 'ready' | 'error';

/**
 * Older migrations stored 999,999 in the balance of accounts that were meant to be unlimited (the discontinued AppSumo
 * stacking engine). It is a marker, not credits: it is never displayed as a balance.
 */
export const LEGACY_UNLIMITED_MARKER = 999_999;

export type CreditLevel = 'empty' | 'low' | 'ok';

export type CreditMeter =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'owner' }
  /** The stored value is the old unlimited marker (999,999), not a count of credits. Never shown as a number. */
  | { kind: 'legacy_marker' }
  | {
      kind: 'limited';
      balance: number;
      /** Real monthly limit from the profile, or null when it is not known. */
      limit: number | null;
      /** 0-100, or null when the limit is unknown. */
      percent: number | null;
      level: CreditLevel;
      /** Whole AI actions the balance still pays for. */
      actionsLeft: number;
    };

/** A balance that pays for fewer than this many actions is flagged as low. */
export const LOW_CREDIT_ACTIONS = 3;

export function resolveCreditMeter(input: {
  state: ProfileLoadState;
  isOwner: boolean;
  balance: number | null | undefined;
  limit: number | null | undefined;
}): CreditMeter {
  if (input.isOwner) return { kind: 'owner' };
  if (input.state === 'loading') return { kind: 'loading' };
  if (input.state === 'error') return { kind: 'unavailable' };

  const rawBalance = Number(input.balance);
  if (!Number.isFinite(rawBalance)) return { kind: 'unavailable' };
  const balance = Math.max(0, Math.floor(rawBalance));
  if (balance >= LEGACY_UNLIMITED_MARKER) return { kind: 'legacy_marker' };

  const rawLimit = Number(input.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : null;
  const percent = limit ? Math.min(100, Math.max(0, Math.round((balance / limit) * 100))) : null;
  const actionsLeft = Math.floor(balance / COST_PER_ACTION);
  const level: CreditLevel = actionsLeft < 1 ? 'empty' : actionsLeft < LOW_CREDIT_ACTIONS ? 'low' : 'ok';
  return { kind: 'limited', balance, limit, percent, level, actionsLeft };
}

export type FreeAllowances = { proposals: number; cvs: number };

function wholeCount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/** The per-account free proposal and CV left, read from the profile (never invented). */
export function resolveFreeAllowances(profile: Record<string, unknown> | null | undefined): FreeAllowances | null {
  if (!profile) return null;
  return {
    proposals: wholeCount(profile.free_proposals_left),
    cvs: wholeCount(profile.free_cvs_left),
  };
}

/**
 * Single Pass credits stored on the profile (each pass funds one AI generation = COST_PER_ACTION).
 */
export function resolveSinglePassCount(profile: Record<string, unknown> | null | undefined): number {
  if (!profile) return 0;
  return wholeCount(profile.single_pass_credits);
}

/**
 * Total spendable credits on the profile: canonical monthly balance plus Single Pass allowance.
 * Preserves the legacy unlimited marker (>= 999,999) unchanged.
 */
export function resolveSpendableCredits(
  monthlyBalance: number,
  profile: Record<string, unknown> | null | undefined,
): number {
  const base = Number.isFinite(monthlyBalance) ? Math.max(0, Math.floor(monthlyBalance)) : 0;
  if (base >= LEGACY_UNLIMITED_MARKER) return base;
  const passes = resolveSinglePassCount(profile);
  return base + passes * COST_PER_ACTION;
}

export type BillingCycleLabel = 'monthly' | 'yearly' | 'none';

/** The billing cycle is known only from a real value; an unset value is "none", never "yearly". */
export function resolveBillingCycle(billingPeriod: unknown, isPaid: boolean): BillingCycleLabel {
  if (!isPaid) return 'none';
  const value = String(billingPeriod ?? '').trim().toLowerCase();
  if (value === 'monthly' || value === 'month') return 'monthly';
  if (value === 'yearly' || value === 'annual' || value === 'year' || value === 'annually') return 'yearly';
  return 'none';
}

export type PlanStatusKind = 'active' | 'trial' | 'past_due' | 'paused' | 'canceled' | 'free';

/**
 * The status chip. "Active" is only claimed for a paid plan whose subscription status really is active.
 * A free account is "free", not "active".
 */
export function resolvePlanStatus(input: {
  isOwner: boolean;
  isPaid: boolean;
  subscriptionStatus: string | null | undefined;
  isTrialActive: boolean;
}): PlanStatusKind {
  if (input.isOwner) return 'active';
  const status = String(input.subscriptionStatus ?? '').trim().toLowerCase();
  if (status === 'past_due' || status === 'unpaid') return 'past_due';
  if (status === 'paused') return 'paused';
  if (status === 'canceled' || status === 'cancelled' || status === 'expired') return 'canceled';
  if (input.isTrialActive && !input.isPaid) return 'trial';
  if (!input.isPaid) return 'free';
  return 'active';
}
