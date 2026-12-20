import { isLapsedStatus } from '@/lib/subscriptionStatus';
import { OWNER_EMAIL, isOwnerEmail, isSuperAdminUser } from '@/lib/superadmin';
import { createCheckout } from '@/config/plans';
import { sanitizeCheckoutUrl } from '@/lib/checkout';

export type B2BSubscriptionStatus = 'none' | 'trialing' | 'active' | 'past_due' | 'canceled';

export const B2B_ENTERPRISE_ROUTES = [
  '/batch-upload',
  '/team',
  '/talent-pool',
  '/organization',
  '/b2b',
  '/b2b/talent-pool',
] as const;

/** Enterprise upgrade prompts check out annually; any price shown next to them must be the annual total. */
export const ENTERPRISE_CHECKOUT_CYCLE = 'yearly' as const;

export function enterpriseCheckoutUrl(): string {
  const yearly = createCheckout('enterprise', ENTERPRISE_CHECKOUT_CYCLE);
  if (yearly && yearly !== '#') return sanitizeCheckoutUrl(yearly);
  return sanitizeCheckoutUrl(createCheckout('enterprise', 'monthly'));
}

export function trialDaysRemaining(trialEndsAt: string | null | undefined): number {
  if (!trialEndsAt) return 0;
  const end = new Date(trialEndsAt).getTime();
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - Date.now()) / 86_400_000));
}

export function isTrialWindowOpen(
  isTrialActive: boolean | null | undefined,
  trialEndsAt: string | null | undefined,
): boolean {
  if (!isTrialActive || !trialEndsAt) return false;
  return Date.now() < new Date(trialEndsAt).getTime();
}

export type TrialProfileSlice = {
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  is_trial_active?: boolean | null;
  has_used_trial?: boolean | null;
  trial_claimed?: boolean | null;
  b2b_subscription_status?: string | null;
  subscription_status?: string | null;
  /** When the subscription first became past_due; the 7-day grace period runs from here. */
  past_due_since?: string | null;
  plan_type?: string | null;
  subscription_plan?: string | null;
  subscription_tier?: string | null;
  plan_tier?: string | null;
  tier?: string | null;
  b2b_access?: boolean | null;
  apply_queue_access?: boolean | null;
  is_admin?: boolean | null;
  role?: string | null;
};

export function resolveB2BAccess(input: {
  email?: string | null;
  user?: {
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
    app_metadata?: Record<string, unknown> | null;
  } | null;
  profile?: TrialProfileSlice | null;
}): {
  isSuperAdmin: boolean;
  b2bStatus: B2BSubscriptionStatus;
  isTrialActive: boolean;
  hasUsedTrial: boolean;
  daysRemaining: number;
  hasEnterpriseAccess: boolean;
  trialExpiredUnpaid: boolean;
} {
  const profileRole = String(input.profile?.role || '').toLowerCase();
  const isSuperAdmin =
    input.user?.email === OWNER_EMAIL ||
    isOwnerEmail(input.email) ||
    isSuperAdminUser(input.user) ||
    input.profile?.is_admin === true ||
    profileRole === 'admin' ||
    profileRole === 'superadmin';

  const statusRaw = (input.profile?.b2b_subscription_status ?? 'none') as string;
  const b2bStatus: B2BSubscriptionStatus =
    statusRaw === 'trialing' ||
    statusRaw === 'active' ||
    statusRaw === 'past_due' ||
    statusRaw === 'canceled'
      ? statusRaw
      : 'none';

  const liveTrial = isTrialWindowOpen(Boolean(input.profile?.is_trial_active), input.profile?.trial_ends_at);
  const paid = b2bStatus === 'active';
  const hasUsedTrial = Boolean(input.profile?.has_used_trial || input.profile?.trial_claimed);
  const daysRemaining = isSuperAdmin
    ? 999
    : liveTrial
      ? trialDaysRemaining(input.profile?.trial_ends_at)
      : 0;

  const planBlob = `${input.profile?.plan_type || ''} ${input.profile?.subscription_plan || ''} ${input.profile?.subscription_tier || ''} ${input.profile?.plan_tier || ''} ${input.profile?.tier || ''}`.toLowerCase();
  const planTypeIsEnterprise =
    planBlob.includes('enterprise') ||
    planBlob.includes('agency') ||
    planBlob.includes('b2b_enterprise') ||
    input.profile?.b2b_access === true;

  // Canceled / unpaid / expired subscriptions (and past_due beyond its 7-day grace) keep no B2B access through the plan name.
  // Same rule as the server (server/_lib/subscriptionPolicy.ts). A scheduled cancellation is still active.
  const lapsed =
    !isSuperAdmin &&
    (isLapsedStatus(statusRaw, input.profile?.past_due_since) || isLapsedStatus(input.profile?.subscription_status, input.profile?.past_due_since) || String(input.profile?.subscription_status || '').toLowerCase() === 'paused');
  const hasEnterpriseAccess = isSuperAdmin || (!lapsed && (paid || liveTrial || planTypeIsEnterprise));
  const trialExpiredUnpaid =
    !isSuperAdmin &&
    !paid &&
    hasUsedTrial &&
    !liveTrial;

  return {
    isSuperAdmin,
    b2bStatus: isSuperAdmin ? 'active' : b2bStatus,
    isTrialActive: isSuperAdmin ? true : liveTrial,
    hasUsedTrial: isSuperAdmin ? false : hasUsedTrial,
    daysRemaining,
    hasEnterpriseAccess,
    trialExpiredUnpaid,
  };
}

export function fallbackPlanAfterTrial(profile?: TrialProfileSlice | null): string {
  const raw = String(profile?.plan_type ?? profile?.subscription_plan ?? 'free');
  if (raw === 'B2B_ENTERPRISE' || raw === 'enterprise') return 'free';
  return raw || 'free';
}

export function isB2BEnterprisePath(pathname: string): boolean {
  return B2B_ENTERPRISE_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}
