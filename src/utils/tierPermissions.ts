/**
 * Feature gates by plan rank.
 * Discontinued programs (AppSumo) are not mapped and grant nothing.
 *
 * free (0) < standard (1) < pro (2) < enterprise (3+)
 */

// ─── Core plan rank type ─────────────────────────────────────────────────────

/** Recognised subscription_tier / subscription_plan values → rank */
const TIER_RANK: Record<string, number> = {
  free:           0,
  starter:        1,
  // Legacy standard / single_pass map to tier1 capability
  standard:       1,
  single_pass:    1,
  // Legacy pro / elite map to tier2 capability
  pro:            2,
  elite:          2,
  // B2B tiers
  agency:         3,
  b2b:            3,
  B2B_ENTERPRISE: 3,
  enterprise:     4,
};

// ─── Profile shape (minimal subset needed for permission checks) ──────────────

export interface TierProfile {
  subscription_tier?: string | null;
  subscription_plan?: string | null;
  plan_tier?: string | null;
  plan_type?: string | null;
}

// ─── Feature gates ────────────────────────────────────────────────────────────

/**
 * B2B document evidence analysis for an Enterprise / Agency organization.
 * Reports describe documents. They do not rank, shortlist, or reject people.
 *
 * Requires: an Enterprise / B2B plan.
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
 * Requires: Pro or higher.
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
