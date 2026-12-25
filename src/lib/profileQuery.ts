import type { PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';

const LOG = '[Sovereign Load Error]:';

/**
 * profiles.id is the row PK; profiles.user_id is the auth id.
 * Try `id` first (requested schema), then `user_id`, so a mismatch
 * returns empty data instead of a 400/404 crash.
 */
export function profileByAuthId<T>(query: T, userId: string): T {
  const q = query as T & { or: (filter: string) => T };
  return q.or(`id.eq.${userId},user_id.eq.${userId}`);
}

/**
 * Browser reads use explicit non-key columns. `profiles_safe` is preferred
 * once the BYOK migration exists. A `profiles` fallback never requests `*`
 * or the stored OpenAI key columns, because table-level SELECT is revoked
 * by supabase/proposals/20261225010000_byok_and_download_limits.sql.
 */
const KEY_COLUMNS = ['encrypted_openai_key', 'custom_openai_key'] as const;

/** Columns present on the current Production profiles table, excluding stored keys. */
export const PROFILE_SAFE_COLUMNS_LEGACY = [
  'id', 'user_id', 'full_name', 'skills', 'experience', 'hourly_rate', 'bio',
  'subscription_plan', 'plan_type', 'subscription_expires_at', 'subscription_cancelled_at',
  'billing_period', 'daily_proposals_used', 'last_usage_reset',
  'credits_balance', 'free_credits_granted', 'bonus_credits', 'trial_started_at', 'trial_claimed',
  'referred_by', 'onboarding_role', 'onboarding_experience', 'onboarding_goal',
  'onboarding_volume', 'onboarding_completed', 'career_roadmap', 'user_segment', 'platform_type',
  'profession_cluster', 'portfolio_projects', 'org_id', 'org_role', 'created_at', 'updated_at',
  'remaining_credits', 'monthly_credit_limit', 'credit_reset_date', 'subscription_tier',
  'credits_remaining', 'credits_reset_at', 'credits', 'tier', 'is_superadmin',
  'role', 'is_admin', 'subscription_status', 'b2b_access', 'apply_queue_access',
  'subscription_paused_at', 'subscription_pause_until', 'subscription_pause_reason',
  'b2b_subscription_status', 'trial_ends_at',
  'is_trial_active', 'has_used_trial', 'profession', 'platform_preference', 'experience_level',
  'tech_stack', 'hourly_rate_target', 'availability', 'proposal_tone', 'main_pain_point',
  'work_mode', 'primary_goal', 'free_proposals_left', 'free_cvs_left', 'plan_tier', 'credits_limit',
  'referral_reward_at', 'single_pass_credits', 'polar_customer_id',
  'polar_subscription_id', 'auth_provider', 'is_account_paused', 'byok_unlocked',
  'paddle_customer_id', 'paddle_subscription_id', 'paddle_transaction_id', 'b2b_features_enabled',
  'past_due_since', 'legacy_lifetime_tier', 'paddle_subscription_status',
  'paddle_subscription_version', 'app_paused', 'paddle_price_id', 'paddle_product_id',
  'paddle_scheduled_change_action', 'paddle_scheduled_change_at',
].join(', ');

export const PROFILE_SAFE_COLUMNS = `${PROFILE_SAFE_COLUMNS_LEGACY}, has_byok_key, free_premium_downloads_used`;

export const PROFILE_READ_TABLE = 'profiles_safe';
export const PROFILE_SELECT_WITH_TIER = PROFILE_SAFE_COLUMNS;

export const ADMIN_PROFILE_COLUMNS = 'id, user_id, full_name, subscription_plan, daily_proposals_used, created_at';

function stripKeyColumns<Row extends Record<string, unknown>>(row: Row | null): Row | null {
  if (!row) return null;
  const copy = { ...row } as Record<string, unknown>;
  for (const key of KEY_COLUMNS) delete copy[key];
  return copy as Row;
}

function missingRelation(error: PostgrestError | null): boolean {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('profiles_safe') || message.includes('schema cache') || error?.code === 'PGRST205' || error?.code === '42P01';
}

function missingByokColumn(error: PostgrestError | null): boolean {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('has_byok_key') || message.includes('free_premium_downloads_used');
}

function permissionDenied(error: PostgrestError | null): boolean {
  const message = String(error?.message || '').toLowerCase();
  return error?.code === '42501' || message.includes('permission denied');
}

export function resolveProfileSelect(select: string): string {
  const requested = select.trim();
  if (!requested || requested === '*') return PROFILE_SAFE_COLUMNS;
  const parts = requested.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.some((part) => part === '*' || (KEY_COLUMNS as readonly string[]).includes(part))) {
    return PROFILE_SAFE_COLUMNS;
  }
  return parts.join(', ');
}

function withoutPostMigrationColumns(select: string): string {
  return select
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && part !== 'has_byok_key' && part !== 'free_premium_downloads_used')
    .join(', ');
}

export async function fetchProfileByAuthId<Row extends Record<string, unknown> = Record<string, unknown>>(
  userId: string | undefined | null,
  select: string = PROFILE_SELECT_WITH_TIER,
): Promise<{ data: Row | null; error: PostgrestError | null }> {
  if (!userId) {
    return { data: null, error: null };
  }

  const cols = resolveProfileSelect(select);

  const lookup = async (table: 'profiles_safe' | 'profiles', columns: string) => {
    const read = async (column: 'id' | 'user_id') => {
      if (table === 'profiles_safe') {
        return supabase.from('profiles_safe').select(columns).eq(column, userId).maybeSingle();
      }
      return supabase.from('profiles').select(columns).eq(column, userId).maybeSingle();
    };
    const byId = await read('id');
    if (byId.data && !byId.error) {
      return { data: stripKeyColumns(byId.data as unknown as Row), error: null as PostgrestError | null };
    }
    const byUserId = await read('user_id');
    if (byUserId.data && !byUserId.error) {
      return { data: stripKeyColumns(byUserId.data as unknown as Row), error: null as PostgrestError | null };
    }
    return { data: null as Row | null, error: byUserId.error ?? byId.error };
  };

  try {
    const first = await withTimeout((async () => {
      const safe = await lookup('profiles_safe', cols);
      if (safe.data) return safe;
      if (permissionDenied(safe.error)) return safe;
      if (safe.error && !missingRelation(safe.error) && !missingByokColumn(safe.error)) return safe;
      if (!safe.error) return safe;

      const liveColumns = missingByokColumn(safe.error) ? withoutPostMigrationColumns(cols) : cols;
      const live = await lookup('profiles', liveColumns || PROFILE_SAFE_COLUMNS_LEGACY);
      if (live.data || !missingByokColumn(live.error)) return live;
      return lookup('profiles', withoutPostMigrationColumns(liveColumns) || PROFILE_SAFE_COLUMNS_LEGACY);
    })(), STARTUP_TIMEOUT_MS, { data: null, error: null });
    if (first.data) return first;
    if (first.error) {
      console.error(LOG, 'profiles lookup failed', first.error.message);
    }
    return first;
  } catch (err) {
    console.error(LOG, 'profiles fetch threw', err);
    return { data: null, error: null };
  }
}

/** Never throw — a missing/failed reset must not break credit UI. */
export async function resetMonthlyCreditsIfDue(userId: string): Promise<void> {
  if (!userId) return;
  try {
    const first = await supabase.rpc('reset_monthly_credits_if_due', { user_id_input: userId });
    if (!first.error) return;

    // Older databases named the argument user_id.
    const second = await supabase.rpc('reset_monthly_credits_if_due', { user_id: userId } as never);
    if (second.error) {
      console.error(LOG, 'reset_monthly_credits_if_due skipped', second.error.message);
    }
  } catch (err) {
    console.error(LOG, 'reset_monthly_credits_if_due skipped', err);
  }
}
