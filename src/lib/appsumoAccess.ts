/**
 * AppSumo product path is deactivated.
 * Helpers remain only so legacy imports compile; they never grant a license.
 * Feature access must use plan_type / subscription / B2B / BYOK (see appsumoGating).
 */

export type AppsumoProductTier = 'starter' | 'pro' | 'agency';

export interface AppsumoLicenseGate {
  licensed: boolean;
  rank: 0 | 1 | 2 | 3;
  planTier: AppsumoProductTier | null;
  credits: number;
  gatePlan: string;
}

const EMPTY: AppsumoLicenseGate = {
  licensed: false,
  rank: 0,
  planTier: null,
  credits: 0,
  gatePlan: 'free',
};

export function creditsForAppsumoRank(_rank: number): number {
  return 0;
}

export function productTierForRank(_rank: number): AppsumoProductTier | null {
  return null;
}

export function gatePlanForRank(_rank: number): string {
  return 'free';
}

/** Always empty — AppSumo redemption and lifetime licensing are disabled. */
export function readAppsumoLicense(_row?: Record<string, unknown> | null): AppsumoLicenseGate {
  return EMPTY;
}
