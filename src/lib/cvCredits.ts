import { SINGLE_PASS_USD } from '@/config/money';

// CV Generation Credits Tracking
const STORAGE_KEY = 'sovereign_cv_generations';

interface CVCreditState {
  count: number;
  date: string;
}

const getToday = () => new Date().toISOString().slice(0, 10);

export const getCVGenerationsToday = (): number => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const state: CVCreditState = JSON.parse(raw);
    if (state.date !== getToday()) return 0;
    return state.count;
  } catch {
    return 0;
  }
};

export const incrementCVGenerations = (): number => {
  const current = getCVGenerationsToday();
  const next = current + 1;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ count: next, date: getToday() }));
  return next;
};

// Legacy browser counter. The sold CV entitlement is the credit ledger, the free first CV, and Single Pass credits.
// CVBuilder does not use these daily numbers to block generation.
export const CV_LIMITS = {
  free: 1,
  pro: 3,
  elite: Infinity,
} as const;

export const getCVLimit = (plan: string): number => {
  const key = plan.toLowerCase() as keyof typeof CV_LIMITS;
  return CV_LIMITS[key] ?? CV_LIMITS.free;
};

export const canGenerateCV = (plan: string): boolean => {
  const limit = getCVLimit(plan);
  if (limit === Infinity) return true;
  return getCVGenerationsToday() < limit;
};

export const getCVGenerationsRemaining = (plan: string): number | 'unlimited' => {
  const limit = getCVLimit(plan);
  if (limit === Infinity) return 'unlimited';
  return Math.max(0, limit - getCVGenerationsToday());
};

// The "extra CV" offer is sold as the one-time Single Pass (CVBuilder checks out
// planId "single_pass"), so its displayed price is the Single Pass price from the
// pricing source of truth, never a separate hard-coded number.
export const CV_EXTRA_PRICE = SINGLE_PASS_USD;
export const CV_EXTRA_CHECKOUT_URL = '/pricing';
