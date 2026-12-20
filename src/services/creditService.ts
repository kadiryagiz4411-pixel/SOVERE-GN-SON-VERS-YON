/**
 * creditService.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Monthly credit management engine for Sovereign.
 *
 * Handles:
 *  - Monthly credit checks (remaining_credits / monthly_credit_limit)
 *  - Lazy credit reset when credit_reset_date has passed
 *  - Annual plans: remaining_credits + monthly_credit_limit (capped at 2× limit)
 *  - Monthly plans: unused credits expire (overwrite remaining_credits)
 *  - Paused subscriptions: remaining credits are frozen, not reset
 *  - Credit deduction before AI workflow execution
 *  - Out-of-credits state signalling
 */

import { planFeatureRank } from '@/lib/planRank';
import { supabase } from '@/integrations/supabase/client';
import { COST_PER_ACTION, creditUsagePercentage, resolveRemainingCredits } from '@/lib/credits';
import { fetchProfileByAuthId, resetMonthlyCreditsIfDue } from '@/lib/profileQuery';
import { isOwnerEmail, OWNER_PRIVILEGES } from '@/lib/superadmin';
import { hasByokKey } from '@/services/aiService';
import { resolveOpenAIKey } from '@/lib/apiKeyResolver';

export { COST_PER_ACTION };

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CreditStatus {
  remainingCredits: number;
  monthlyLimit: number;
  resetDate: Date | null;
  subscriptionTier: string;
  /** True when credits are exhausted */
  isExhausted: boolean;
  /** 0–100 percentage of credits remaining */
  usagePct: number;
  /** Visual colour token for UI indicators */
  colorClass: 'text-emerald-400' | 'text-amber-400' | 'text-red-400';
  featureRank: number;
  isByokUnlimited: boolean;
}


// ─── Fetch current credit status ──────────────────────────────────────────────

/**
 * Fetches the user's monthly credit state from Supabase,
 * triggering a lazy reset via RPC if the reset date has passed.
 */
export async function fetchCreditStatus(userId: string): Promise<CreditStatus | null> {
  try {
    const { data: auth } = await supabase.auth.getUser();
    if (isOwnerEmail(auth.user?.email)) {
      return {
        remainingCredits: OWNER_PRIVILEGES.credits_remaining,
        monthlyLimit: OWNER_PRIVILEGES.monthly_credit_limit,
        resetDate: null,
        subscriptionTier: 'enterprise',
        isExhausted: false,
        usagePct: 100,
        colorClass: 'text-emerald-400',
        featureRank: OWNER_PRIVILEGES.plan_rank,
        isByokUnlimited: true,
      };
    }

    // Trigger lazy reset first (no-op if not due). Never fail the UI if RPC is missing.
    await resetMonthlyCreditsIfDue(userId);

    const { data, error } = await fetchProfileByAuthId<{
      remaining_credits?: number;
      credits_remaining?: number;
      monthly_credit_limit?: number;
      credit_reset_date?: string | null;
      credits_reset_at?: string | null;
      subscription_tier?: string;
      byok_unlocked?: boolean;
      encrypted_openai_key?: string;
      custom_openai_key?: string;
      single_pass_credits?: number;
    }>(userId, 'remaining_credits, credits_remaining, credits_balance, credits_limit, monthly_credit_limit, credit_reset_date, credits_reset_at, subscription_tier, plan_type, plan_tier, encrypted_openai_key, single_pass_credits');

    if (error || !data) return null;

    const passCredits = Number((data as any).single_pass_credits ?? 0) || 0;
    const remaining = resolveRemainingCredits(data as any) + (passCredits > 0 ? COST_PER_ACTION * passCredits : 0);
    const rawLimit = Number((data as any).credits_limit ?? (data as any).monthly_credit_limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0;
    const usagePct  = creditUsagePercentage(remaining, limit);
    const featureRank = planFeatureRank(data as Record<string, unknown>);
    const hasKey = Boolean(String((data as any).encrypted_openai_key ?? '').trim());
    const isByokUnlimited = featureRank >= 3 && hasKey;

    return {
      remainingCredits: remaining,
      monthlyLimit:     limit,
      resetDate:        ((data as any).credits_reset_at || (data as any).credit_reset_date)
        ? new Date((data as any).credits_reset_at || (data as any).credit_reset_date)
        : null,
      subscriptionTier: (data as any).subscription_tier ?? 'free',
      isExhausted:      !isByokUnlimited && remaining <= 0,
      usagePct,
      colorClass:
        remaining <= 0          ? 'text-red-400'
        : usagePct <= 20        ? 'text-amber-400'
        : 'text-emerald-400',
      featureRank,
      isByokUnlimited,
    };
  } catch {
    return null;
  }
}

// ─── Credit check (read-only) ─────────────────────────────────────────────────

/**
 * Returns true when the user has at least `amount` credits available.
 * Triggers a lazy reset before checking.
 *
 * Short-circuits to `true` for:
 *   • Owner email (the configured owner (VITE_OWNER_EMAILS))
 *   • Users with a BYOK key stored in localStorage
 *   • Users whose fetchCreditStatus marks them as BYOK unlimited
 */
export async function hasEnoughCredits(userId: string, amount = COST_PER_ACTION): Promise<boolean> {
  // ── Instant bypasses (no DB needed) ─────────────────────────────────────────
  try {
    const { data: auth } = await supabase.auth.getUser();
    if (isOwnerEmail(auth.user?.email)) return true;
  } catch { /* owner check is best-effort */ }
  // BYOK localStorage key → unlimited
  if (hasByokKey()) return true;

  const status = await fetchCreditStatus(userId);
  if (!status) return false;
  // isByokUnlimited is also set for Enterprise + encrypted DB key
  if (status.isByokUnlimited) return true;
  return status.remainingCredits >= amount;
}

// ─── Credit deduction ─────────────────────────────────────────────────────────

export interface DeductResult {
  success: boolean;
  remaining: number;
  reason?: 'insufficient' | 'db_error';
}

/**
 * Atomically deducts credits via the `deduct_monthly_credit` RPC.
 * Always call `hasEnoughCredits` first (or catch the failure here).
 */
export async function deductCredit(userId: string, amount = COST_PER_ACTION): Promise<DeductResult> {
  try {
    const { data: auth } = await supabase.auth.getUser();
    if (isOwnerEmail(auth.user?.email)) {
      return { success: true, remaining: OWNER_PRIVILEGES.credits_remaining };
    }

    const { data, error } = await supabase.rpc('deduct_monthly_credit', {
      user_id_input: userId,
      amount_input:  amount,
    });

    if (error) return { success: false, remaining: 0, reason: 'db_error' };
    if (!data)  return { success: false, remaining: 0, reason: 'insufficient' };

    // Fetch updated balance
    const status = await fetchCreditStatus(userId);
    try {
      const { requestQueueRefill } = await import('@/lib/queueRefill');
      requestQueueRefill();
    } catch {
      /* refill is best-effort */
    }
    return { success: true, remaining: status?.remainingCredits ?? 0 };
  } catch {
    return { success: false, remaining: 0, reason: 'db_error' };
  }
}

// ─── BYOK enforcement ────────────────────────────────────────────────────────

export interface ByokStatus {
  /** True when credits should be bypassed entirely */
  isByokActive: boolean;
  /** The resolved OpenAI key to use (custom key or platform key) */
  apiKey: string;
  /** Where the key came from */
  source: 'custom_key' | 'byok_unlocked' | 'dev_simulate' | 'platform';
}

/**
 * Resolves BYOK status for a user.
 * Priority:
 *   1. Dev sandbox simulation (localStorage dev_byok_simulate=true)
 *   2. profile.custom_openai_key present
 *   3. profile.byok_unlocked === true
 *   4. Platform VITE_OPENAI_API_KEY (credits apply)
 */
export async function resolveByokStatus(userId: string): Promise<ByokStatus> {
  const { data: auth } = await supabase.auth.getUser();
  const platformKey = resolveOpenAIKey();
  if (isOwnerEmail(auth.user?.email)) {
    return { isByokActive: true, apiKey: platformKey, source: 'byok_unlocked' };
  }

  // Local development simulation only. This is decided at build time
  // (import.meta.env.DEV is false in every production build), so no URL
  // parameter or browser storage value can switch it on in a deployed app.
  // It only changes this client-side display/routing choice: the API routes
  // decide on the server whether a request is free, and never trust this flag.
  if (import.meta.env.DEV && localStorage.getItem('dev_byok_simulate') === 'true') {
    return { isByokActive: true, apiKey: platformKey, source: 'dev_simulate' };
  }

  try {
    const { data } = await fetchProfileByAuthId<Record<string, unknown>>(
      userId,
      'encrypted_openai_key, plan_tier, plan_type, subscription_tier',
    );

    const customKey = String(data?.encrypted_openai_key ?? '').trim();
    const agency = planFeatureRank(data) >= 3;

    if (customKey && agency) {
      return { isByokActive: true, apiKey: resolveOpenAIKey(customKey), source: 'custom_key' };
    }
  } catch { /* fall through */ }

  return { isByokActive: false, apiKey: platformKey, source: 'platform' };
}

/**
 * Deducts credits OR short-circuits when BYOK is active.
 * Use this instead of `deductCredit` in all AI generation flows.
 */
export async function deductCreditOrBypass(
  userId: string,
  amount = COST_PER_ACTION,
): Promise<DeductResult & { bypassedViaByok: boolean }> {
  const { data: auth } = await supabase.auth.getUser();
  if (isOwnerEmail(auth.user?.email)) {
    return { success: true, remaining: OWNER_PRIVILEGES.credits_remaining, bypassedViaByok: true };
  }
  const byok = await resolveByokStatus(userId);
  if (byok.isByokActive) {
    return { success: true, remaining: -1, bypassedViaByok: true };
  }
  const result = await deductCredit(userId, amount);
  return { ...result, bypassedViaByok: false };
}

// ─── UI helpers ───────────────────────────────────────────────────────────────

/** Returns human-readable days-until-reset string. */
export function daysUntilReset(resetDate: Date | null): string {
  if (!resetDate) return '30 days';
  const ms = resetDate.getTime() - Date.now();
  const days = Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
  return days === 1 ? '1 day' : `${days} days`;
}

/** Tier display label. */
export function tierLabel(tier: string): string {
  const map: Record<string, string> = {
    free:           'Free',
    pro_monthly:    'Pro Plan',
    enterprise:     'Enterprise',
    standard:       'Standard',
    pro:            'Pro Plan',
    elite:          'Elite',
    B2B_ENTERPRISE: 'Enterprise B2B',
  };
  if (tier === 'tier_1' || tier === 'tier1') return 'Standard';
  if (tier === 'tier_2' || tier === 'tier2') return 'Pro Plan';
  if (tier === 'tier_3' || tier === 'tier3') return 'Elite';
  return map[tier] ?? 'Free';
}
