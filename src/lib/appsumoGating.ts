/**
 * Plan feature rank from Sovereign SaaS / B2B fields.
 * Legacy AppSumo plan_type strings still map to ranks so existing rows keep access,
 * but AppSumo is not an active product (no redemption, no license helpers).
 */

import { isLapsedStatus } from '@/lib/subscriptionStatus';

export type AppSumoFeature =
  | 'ats_optimize'
  | 'single_pitch'
  | 'batch_proposals'
  | 'agency_knowledge'
  | 'byok_setup';

/** @deprecated Name kept for call-site compatibility; values follow SaaS plans. */
export const APPSUMO_STACK_LIMITS = {
  1: { monthlyCredits: 50, label: 'Standard' },
  2: { monthlyCredits: 200, label: 'Pro' },
  3: { monthlyCredits: 1000, label: 'Enterprise' },
} as const;

export const MAX_APPSUMO_CODES = 0;

function saasFeatureRank(row: Record<string, unknown>): number {
  // A canceled / past_due / unpaid / expired subscription keeps no plan features (same rule as the server,
  // server/_lib/subscriptionPolicy.ts). An explicit BYOK unlock and Single Pass credits still count.
  if (isLapsedStatus(row.subscription_status as string | null) || isLapsedStatus(row.b2b_subscription_status as string | null)) {
    if (row.byok_unlocked === true) return 3;
    return Number(row.single_pass_credits || 0) > 0 ? 1 : 0;
  }
  const raw = String(
    row.plan_type ?? row.subscription_tier ?? row.subscription_plan ?? row.plan_tier ?? '',
  ).toLowerCase().replace(/[\s-]/g, '_');

  if (
    raw.includes('enterprise')
    || raw === 'b2b_enterprise'
    || raw === 'agency'
    || raw === 'elite'
    // Legacy AppSumo labels kept for existing paid rows only.
    || raw === 'appsumo_b2b'
    || raw === 'appsumo_tier3'
  ) {
    return 3;
  }
  if (raw === 'pro' || raw === 'appsumo_tier2') return 2;
  if (
    raw === 'standard'
    || raw === 'starter'
    || raw === 'single_pass'
    || raw === 'appsumo_tier1'
  ) {
    return 1;
  }
  if (row.b2b_access === true || row.byok_unlocked === true) return 3;
  return 0;
}

/** Feature rank 0–3 from current Sovereign plan fields (not AppSumo codes). */
export function numericAppSumoTier(row: Record<string, unknown> | null | undefined): number {
  if (!row) return 0;
  return saasFeatureRank(row);
}

export function minTierFor(feature: AppSumoFeature): number {
  switch (feature) {
    case 'ats_optimize':
    case 'single_pitch':
      return 1;
    case 'batch_proposals':
    case 'agency_knowledge':
    case 'byok_setup':
      return 3;
  }
}

export function assertFeatureAccess(planRank: number, feature: AppSumoFeature): void {
  const need = minTierFor(feature);
  if (planRank >= need) return;
  if (feature === 'batch_proposals') {
    throw new Error('Bulk pitch requires Enterprise');
  }
  if (feature === 'agency_knowledge') {
    throw new Error('Agency lead tools require Enterprise');
  }
  if (feature === 'byok_setup') {
    throw new Error('BYOK requires Elite or Enterprise');
  }
  throw new Error('Requires a paid plan');
}

export function canUseFeature(planRank: number, feature: AppSumoFeature): boolean {
  return planRank >= minTierFor(feature);
}
