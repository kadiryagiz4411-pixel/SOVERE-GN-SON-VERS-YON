/**
 * Plan feature rank (0-3) from Sovereign plan fields: plan_type / subscription_tier, an explicit B2B grant,
 * BYOK unlock, and Single Pass credits. The server re-checks every paid action from the database;
 * this rank only decides what the interface shows.
 *
 * Discontinued programs (AppSumo and similar legacy plan labels) grant nothing.
 */

import { isLapsedStatus } from '@/lib/subscriptionStatus';

export type PlanFeature =
  | 'ats_optimize'
  | 'single_pitch'
  | 'batch_proposals'
  | 'agency_knowledge'
  | 'byok_setup';

/**
 * Registry-verified legacy AppSumo lifetime tier (profiles.legacy_lifetime_tier, written only by the database from redeemed
 * codes). The only AppSumo signal honoured: plan labels and appsumo_* flags grant nothing. 1 = Standard, 2 = Pro, 3 = Elite.
 */
function lifetimeRank(row: Record<string, unknown>): number {
  const n = Math.trunc(Number(row.legacy_lifetime_tier));
  return n >= 3 ? 3 : n === 2 ? 2 : n === 1 ? 1 : 0;
}

function saasFeatureRank(row: Record<string, unknown>): number {
  return Math.max(lifetimeRank(row), paidFeatureRank(row));
}

function paidFeatureRank(row: Record<string, unknown>): number {
  // A canceled / unpaid / expired subscription (or past_due beyond its 7-day grace) keeps no plan features (same rule as the server,
  // server/_lib/subscriptionPolicy.ts). An explicit BYOK unlock and Single Pass credits still count.
  if (isLapsedStatus(row.subscription_status, row.past_due_since) || isLapsedStatus(row.b2b_subscription_status, row.past_due_since)) {
    if (row.byok_unlocked === true) return 3;
    return Number(row.single_pass_credits || 0) > 0 ? 1 : 0;
  }
  const raw = String(
    row.plan_type ?? row.subscription_tier ?? row.subscription_plan ?? row.plan_tier ?? '',
  ).toLowerCase().replace(/[\s-]/g, '_');

  if (raw.includes('enterprise') || raw === 'b2b_enterprise' || raw === 'agency' || raw === 'elite') return 3;
  if (raw === 'pro') return 2;
  if (raw === 'standard' || raw === 'starter' || raw === 'single_pass') return 1;
  if (row.b2b_access === true || row.byok_unlocked === true) return 3;
  return 0;
}

/** Feature rank 0-3 from the current Sovereign plan fields. */
export function planFeatureRank(row: Record<string, unknown> | null | undefined): number {
  if (!row) return 0;
  return saasFeatureRank(row);
}

export function minRankFor(feature: PlanFeature): number {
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

export function assertFeatureAccess(planRank: number, feature: PlanFeature): void {
  const need = minRankFor(feature);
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

export function canUseFeature(planRank: number, feature: PlanFeature): boolean {
  return planRank >= minRankFor(feature);
}