export type DisplayTierId =
  | 'superadmin'
  | 'enterprise'
  | 'tier_3'
  | 'tier_2'
  | 'tier_1'
  | 'elite'
  | 'pro'
  | 'standard'
  | 'free';

export interface DisplayTier {
  id: DisplayTierId;
  label: string;
  className: string;
  isPaid: boolean;
}

const TIER3 =
  'bg-gradient-to-r from-violet-500/30 to-amber-400/30 text-amber-200 border border-amber-400/40 shadow-[0_0_20px_-8px_rgba(251,191,36,0.55)]';
const TIER2 = 'bg-violet-500/20 text-violet-200 border border-violet-400/30';
const TIER1 = 'bg-sky-500/15 text-sky-200 border border-sky-400/25';
const FREE = 'bg-white/5 text-slate-400 border border-white/10';

const UNPAID = new Set(['', 'free', 'none', 'basic', 'null', 'undefined', '0']);

/** Skip placeholder "free" so a later paid `plan_type` is not shadowed. */
export function firstPaidPlanLabel(...values: Array<unknown>): string {
  const paid = values
    .map((v) => String(v ?? '').trim().toLowerCase())
    .find((v) => v && !UNPAID.has(v));
  return paid ?? 'free';
}

export function resolveDisplayTier(input: {
  isSuperAdmin?: boolean;
  hasB2BAccess?: boolean;
  planType?: string | null;
  subscriptionPlan?: string | null;
  subscriptionTier?: string | null;
}): DisplayTier {
  if (input.isSuperAdmin) {
    return { id: 'superadmin', label: 'UNLIMITED', className: TIER3, isPaid: true };
  }

  if (input.hasB2BAccess) {
    return { id: 'enterprise', label: 'Enterprise B2B', className: TIER3, isPaid: true };
  }

  const raw = firstPaidPlanLabel(
    input.planType,
    input.subscriptionPlan,
    input.subscriptionTier,
  );

  // Discontinued AppSumo labels (appsumo_b2b contains 'b2b') are never a paid Sovereign tier.
  if (raw.includes('appsumo')) {
    return { id: 'free', label: 'Free', className: FREE, isPaid: false };
  }

  if (raw.includes('enterprise') || raw.includes('b2b') || raw.includes('agency')) {
    return { id: 'enterprise', label: 'Enterprise B2B', className: TIER3, isPaid: true };
  }
  if (raw.includes('elite')) {
    return { id: 'elite', label: 'Elite', className: TIER3, isPaid: true };
  }
  if (raw === 'pro' || raw.includes('pro')) {
    return { id: 'pro', label: 'Pro Plan', className: TIER2, isPaid: true };
  }
  if (raw === 'standard' || raw.includes('standard') || raw.includes('single_pass')) {
    return { id: 'standard', label: 'Standard', className: TIER1, isPaid: true };
  }
  if (raw === 'tier_3' || raw === 'tier3') {
    return { id: 'elite', label: 'Elite', className: TIER3, isPaid: true };
  }
  if (raw === 'tier_2' || raw === 'tier2') {
    return { id: 'pro', label: 'Pro Plan', className: TIER2, isPaid: true };
  }
  if (raw === 'tier_1' || raw === 'tier1') {
    return { id: 'standard', label: 'Standard', className: TIER1, isPaid: true };
  }

  return { id: 'free', label: 'Free', className: FREE, isPaid: false };
}
