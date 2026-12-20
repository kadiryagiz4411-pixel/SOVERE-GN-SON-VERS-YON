/**
 * Subscription credit quotas. Amounts match src/lib/plans.ts PLAN_CREDITS.
 * Monthly unused credits expire. Annual unused credits roll over, capped at 2×.
 */
import type { BillingPeriod, PlanTier } from './billingTypes.js';

export const PLAN_CREDIT_LIMITS: Record<string, number> = {
  standard: 500,
  pro: 2500,
  elite: 5000,
  B2B_ENTERPRISE: 10000,
};

export function planCreditLimit(plan: string): number {
  return PLAN_CREDIT_LIMITS[plan] ?? 0;
}

export function subscriptionGrantKey(opts: {
  subscriptionId: string;
  periodStart?: string | null;
  plan: string;
  period: BillingPeriod | string;
}): string {
  const start = String(opts.periodStart || '').trim() || 'current';
  return `sub:${opts.subscriptionId}:${start}:${opts.plan}:${opts.period}`;
}

export function pendingGrantKey(opts: {
  saleId: string;
  plan: string;
  period: BillingPeriod | string;
  periodStart?: string | null;
}): string {
  return subscriptionGrantKey({
    subscriptionId: opts.saleId,
    periodStart: opts.periodStart,
    plan: opts.plan,
    period: opts.period,
  });
}

export function isPaidSaasPlan(plan: string | null | undefined): boolean {
  const value = String(plan || '');
  return value === 'standard' || value === 'pro' || value === 'elite' || value === 'B2B_ENTERPRISE' || value === 'PRO_MONTHLY';
}

export type CreditAllocationInput = {
  currentPlan: string;
  currentLimit: number;
  currentRemaining: number;
  nextPlan: PlanTier | string;
  nextPeriod: BillingPeriod | string;
  grantAlreadyApplied: boolean;
};

export type CreditAllocationResult = {
  monthlyCreditLimit: number;
  remainingCredits: number;
  reason: 'duplicate' | 'activation' | 'upgrade' | 'downgrade' | 'monthly_renewal' | 'annual_renewal' | 'unchanged';
};

/**
 * Decide the credit fields for one subscription entitlement write.
 * Duplicate grant keys never change the remaining balance.
 */
export function allocateSubscriptionCredits(input: CreditAllocationInput): CreditAllocationResult {
  const nextLimit = planCreditLimit(String(input.nextPlan));
  const remaining = Math.max(0, Number(input.currentRemaining) || 0);
  const currentLimit = Math.max(0, Number(input.currentLimit) || 0);

  if (input.grantAlreadyApplied) {
    return {
      monthlyCreditLimit: nextLimit || currentLimit,
      remainingCredits: remaining,
      reason: 'duplicate',
    };
  }

  if (!isPaidSaasPlan(input.currentPlan)) {
    return {
      monthlyCreditLimit: nextLimit,
      remainingCredits: Math.max(remaining, nextLimit),
      reason: 'activation',
    };
  }

  if (nextLimit > currentLimit) {
    return {
      monthlyCreditLimit: nextLimit,
      remainingCredits: Math.max(remaining, nextLimit),
      reason: 'upgrade',
    };
  }

  if (nextLimit < currentLimit) {
    return {
      monthlyCreditLimit: nextLimit,
      remainingCredits: Math.min(remaining, nextLimit),
      reason: 'downgrade',
    };
  }

  if (String(input.nextPeriod) === 'yearly' || String(input.nextPeriod) === 'annual') {
    return {
      monthlyCreditLimit: nextLimit,
      remainingCredits: remaining,
      reason: 'annual_renewal',
    };
  }

  return {
    monthlyCreditLimit: nextLimit,
    remainingCredits: nextLimit,
    reason: 'monthly_renewal',
  };
}
