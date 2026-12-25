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
 * Browser reads prefer `profiles_safe`, which never contains the stored OpenAI key.
 * Until that view exists, the profile row is read and the key fields are removed
 * before any caller sees them. The database grant that blocks the key columns is
 * the proposal in supabase/proposals/20261225010000_byok_and_download_limits.sql.
 */
export const PROFILE_READ_TABLE = 'profiles_safe';
export const PROFILE_SELECT_WITH_TIER = '*';

const KEY_COLUMNS = ['encrypted_openai_key', 'custom_openai_key'] as const;

function usableKey(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 10;
}

function stripKeyColumns<Row extends Record<string, unknown>>(row: Row | null): Row | null {
  if (!row) return null;
  const copy = { ...row } as Record<string, unknown>;
  const stored = usableKey(copy.encrypted_openai_key) || usableKey(copy.custom_openai_key);
  for (const key of KEY_COLUMNS) delete copy[key];
  if (copy.has_byok_key !== true && stored) copy.has_byok_key = true;
  return copy as Row;
}

function missingRelation(error: PostgrestError | null): boolean {
  const message = String(error?.message || '').toLowerCase();
  return message.includes('profiles_safe') || message.includes('schema cache') || error?.code === 'PGRST205' || error?.code === '42P01';
}

function missingByokColumn(error: PostgrestError | null): boolean {
  return String(error?.message || '').toLowerCase().includes('has_byok_key');
}

export async function fetchProfileByAuthId<Row extends Record<string, unknown> = Record<string, unknown>>(
  userId: string | undefined | null,
  select: string = PROFILE_SELECT_WITH_TIER,
): Promise<{ data: Row | null; error: PostgrestError | null }> {
  if (!userId) {
    return { data: null, error: null };
  }

  const cols = select === '*' ? '*' : select;

  const lookupSafe = async () => {
    const byId = await supabase.from('profiles_safe').select(cols).eq('id', userId).maybeSingle();
    if (byId.data && !byId.error) {
      return { data: stripKeyColumns(byId.data as unknown as Row), error: null as PostgrestError | null };
    }
    const byUserId = await supabase.from('profiles_safe').select(cols).eq('user_id', userId).maybeSingle();
    if (byUserId.data && !byUserId.error) {
      return { data: stripKeyColumns(byUserId.data as unknown as Row), error: null as PostgrestError | null };
    }
    return { data: null as Row | null, error: byUserId.error ?? byId.error };
  };

  const lookupLive = async (columns: string) => {
    const byId = await supabase.from('profiles').select(columns).eq('id', userId).maybeSingle();
    if (byId.data && !byId.error) {
      return { data: stripKeyColumns(byId.data as unknown as Row), error: null as PostgrestError | null };
    }
    const byUserId = await supabase.from('profiles').select(columns).eq('user_id', userId).maybeSingle();
    if (byUserId.data && !byUserId.error) {
      return { data: stripKeyColumns(byUserId.data as unknown as Row), error: null as PostgrestError | null };
    }
    return { data: null as Row | null, error: byUserId.error ?? byId.error };
  };

  try {
    const first = await withTimeout((async () => {
      const safe = await lookupSafe();
      if (safe.data) return safe;
      // Production may not have profiles_safe or has_byok_key yet. A named select
      // of that flag must not fail the credit and BYOK reads. Fall back to the
      // live row, strip the key columns, and derive has_byok_key from the stored key.
      if (safe.error && !missingRelation(safe.error) && !missingByokColumn(safe.error)) return safe;
      if (!safe.error) return safe;
      const live = await lookupLive(cols);
      if (live.data || cols === '*' || !missingByokColumn(live.error)) return live;
      return lookupLive('*');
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
