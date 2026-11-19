/**
 * Feature gates by plan rank.
 * Legacy lifetime plan_type values still map here so existing rows keep access.
 *
 * free (0) < standard (1) < pro (2) < enterprise (3+)
 */

// ─── Core plan rank type ─────────────────────────────────────────────────────

export type AppSumoTier =
  | 'free'
  | 'appsumo_tier1'
  | 'appsumo_tier2'
  | 'appsumo_b2b'
  | 'appsumo_tier3'
  | 'enterprise';

/** Recognised subscription_tier / subscription_plan values → rank */
const TIER_RANK: Record<string, number> = {
  free:           0,
  appsumo_tier1:  1,
  starter:        1,
  // Legacy standard / single_pass map to tier1 capability
  standard:       1,
  single_pass:    1,
  appsumo_tier2:  2,
  // Legacy pro / elite map to tier2 capability
  pro:            2,
  elite:          2,
  // B2B tiers
  appsumo_b2b:    3,
  appsumo_tier3:  3,
  agency:         3,
  b2b:            3,
  B2B_ENTERPRISE: 3,
  enterprise:     4,
};

/** Normalise any profile tier/plan string to a plan rank. */
export function resolveAppSumoTier(
  subscriptionTier?: string | null,
  subscriptionPlan?: string | null,
): AppSumoTier {
  const raw = subscriptionTier ?? subscriptionPlan ?? 'free';
  const rank = TIER_RANK[raw] ?? 0;

  if (rank >= 4) return 'enterprise';
  if (rank >= 3) return 'appsumo_b2b';
  if (rank >= 2) return 'appsumo_tier2';
  if (rank >= 1) return 'appsumo_tier1';
  return 'free';
}

// ─── Profile shape (minimal subset needed for permission checks) ──────────────

export interface TierProfile {
  subscription_tier?: string | null;
  subscription_plan?: string | null;
  plan_tier?: string | null;
  plan_type?: string | null;
  is_appsumo?: boolean | null;
  appsumo_codes_count?: number | null;
  appsumo_tier?: number | null;
  appsumo_plan?: string | null;
}

// ─── Feature gates ────────────────────────────────────────────────────────────

/**
 * B2B Bulk Screening: 100-CV drag-and-drop uploader + ranked applicant table
 * + bulk rejection emailer.
 *
 * Requires: appsumo_b2b or enterprise.
 */
function planRank(profile?: TierProfile | null): number {
  if (!profile) return 0;
  const keys = [profile.plan_tier, profile.subscription_tier, profile.plan_type, profile.subscription_plan];
  let best = 0;
  for (const key of keys) {
    if (!key) continue;
    const rank = TIER_RANK[key] ?? TIER_RANK[key.toLowerCase()];
    if (typeof rank === 'number' && rank > best) best = rank;
  }
  return best;
}

export function canAccessB2BBulkScreening(profile?: TierProfile | null): boolean {
  return planRank(profile) >= 3;
}

/**
 * Advanced B2C features:
 *   - Company DNA Decoder
 *   - 6-Second Recruiter Hook
 *   - Red-Flag Neutralizer
 *   - AI ATS Narrative (gpt-4o-mini gap narrative)
 *
 * Requires: appsumo_tier2, appsumo_b2b, or enterprise.
 */
export function canAccessAdvancedB2C(profile?: TierProfile | null): boolean {
  return planRank(profile) >= 2;
}

/**
 * Basic CV tailoring:
 *   - ATS Gap Analysis (deterministic score)
 *   - 1-Click ATS Fix (bullet rewrite via gpt-4o)
 *
 * Requires: any paid plan.
 */
export function canAccessBasicTailoring(profile?: TierProfile | null): boolean {
  return planRank(profile) >= 1;
}

/**
 * Convenience: checks any tier gate by name.
 */
export function canAccess(
  feature: 'basic_tailoring' | 'advanced_b2c' | 'b2b_bulk_screening',
  profile?: TierProfile | null,
): boolean {
  switch (feature) {
    case 'basic_tailoring':      return canAccessBasicTailoring(profile);
    case 'advanced_b2c':         return canAccessAdvancedB2C(profile);
    case 'b2b_bulk_screening':   return canAccessB2BBulkScreening(profile);
  }
}
