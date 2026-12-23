import { env } from '../../_lib/env.js';

export type ServerGrowthFlag =
  | 'shareReports'
  | 'inviteAttribution'
  | 'inviteRewards'
  | 'growthAnalytics'
  | 'emailLifecycle'
  | 'onboardingGuide'
  | 'b2bPilot';

function on(name: string, fallback = false): boolean {
  const raw = env(name).toLowerCase();
  if (!raw) return fallback;
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export function serverGrowthFlags(): Record<ServerGrowthFlag, boolean> {
  return {
    shareReports: on('GROWTH_SHARE_REPORTS'),
    inviteAttribution: on('GROWTH_INVITE_ATTRIBUTION'),
    inviteRewards: on('GROWTH_INVITE_REWARDS'),
    growthAnalytics: on('GROWTH_ANALYTICS'),
    emailLifecycle: on('GROWTH_EMAIL_LIFECYCLE'),
    onboardingGuide: on('GROWTH_ONBOARDING_GUIDE', true),
    b2bPilot: on('GROWTH_B2B_PILOT'),
  };
}

export function memoryStoreAllowed(): boolean {
  if (env('GROWTH_STORE') !== 'memory') return false;
  const vercel = env('VERCEL_ENV').toLowerCase();
  if (vercel === 'production' || vercel === 'preview') return false;
  if (env('NODE_ENV').toLowerCase() === 'production') return false;
  return true;
}
