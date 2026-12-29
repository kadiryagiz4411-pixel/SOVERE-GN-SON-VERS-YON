/**
 * Boot-time session recovery must read only the current Supabase project's
 * auth key. A leftover `sb-<other-project>-auth-token` must not become the
 * visible user, and must not start a profile read for that other account.
 */

export function supabaseProjectRef(supabaseUrl: string): string | null {
  try {
    const host = new URL(String(supabaseUrl || '').trim()).hostname.toLowerCase();
    const match = /^([a-z0-9]+)\.supabase\.co$/.exec(host);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

export function authTokenStorageKey(supabaseUrl: string): string | null {
  const ref = supabaseProjectRef(supabaseUrl);
  return ref ? `sb-${ref}-auth-token` : null;
}

type CachedSessionShape = {
  access_token?: unknown;
  user?: unknown;
  currentSession?: CachedSessionShape;
};

export function readCachedAuthSession(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  supabaseUrl: string,
): CachedSessionShape | null {
  const key = authTokenStorageKey(supabaseUrl);
  if (!storage || !key) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSessionShape;
    const cached = parsed?.currentSession ?? parsed;
    if (cached?.access_token && cached?.user) return cached;
    return null;
  } catch {
    return null;
  }
}
