/**
 * Client-visible growth flags. These only decide what the UI may offer.
 * The server re-checks its own flags and store readiness before any write.
 * Defaults are off so a missing backend never looks operational.
 */

export type GrowthFlagName =
  | 'shareReports'
  | 'inviteAttribution'
  | 'inviteRewards'
  | 'growthAnalytics'
  | 'emailLifecycle'
  | 'onboardingGuide'
  | 'b2bPilot';

export interface GrowthStatus {
  ok: boolean;
  store: 'memory' | 'supabase' | 'unconfigured';
  flags: Record<GrowthFlagName, boolean>;
  rewardsActive: boolean;
  emailDelivery: 'disabled' | 'not_configured' | 'ready';
  reason?: string;
}

const OFF: Record<GrowthFlagName, boolean> = {
  shareReports: false,
  inviteAttribution: false,
  inviteRewards: false,
  growthAnalytics: false,
  emailLifecycle: false,
  onboardingGuide: true,
  b2bPilot: false,
};

export function defaultGrowthStatus(reason = 'Growth services are not available yet.'): GrowthStatus {
  return {
    ok: false,
    store: 'unconfigured',
    flags: { ...OFF },
    rewardsActive: false,
    emailDelivery: 'disabled',
    reason,
  };
}

export async function fetchGrowthStatus(): Promise<GrowthStatus> {
  try {
    const res = await fetch('/api/growth/status', { headers: { Accept: 'application/json' } });
    if (!res.ok) return defaultGrowthStatus();
    const body = await res.json() as Partial<GrowthStatus>;
    if (!body || typeof body !== 'object' || !body.flags) return defaultGrowthStatus();
    return {
      ok: body.ok === true,
      store: body.store === 'memory' || body.store === 'supabase' ? body.store : 'unconfigured',
      flags: { ...OFF, ...body.flags, inviteRewards: body.flags.inviteRewards === true },
      rewardsActive: false,
      emailDelivery: body.emailDelivery === 'ready' || body.emailDelivery === 'not_configured' ? body.emailDelivery : 'disabled',
      reason: typeof body.reason === 'string' ? body.reason : undefined,
    };
  } catch {
    return defaultGrowthStatus();
  }
}
