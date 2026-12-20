/**
 * src/config/version.ts
 * ──────────────────────────────────────────────────────────────────────────
 * Single source of truth for the app version.
 *
 * Bump APP_VERSION whenever a breaking localStorage schema change is shipped.
 * On the next page load the startup routine in main.tsx will detect the
 * mismatch, wipe stale cached state (while preserving auth), and perform a
 * one-time hard reload so users get a clean slate.
 */

export const APP_VERSION = '2.2.0';
export const VERSION_STORAGE_KEY = 'sovereign_app_version';

/**
 * Keys that must NEVER be wiped during a version-bump cache flush.
 * Add any additional auth / session keys here.
 */
/**
 * Supabase stores the session under `sb-<project-ref>-auth-token` (and a code-verifier key), so an exact-name
 * list can never match it. Everything starting with `sb-` is auth state and survives a version bump.
 */
export function isPreservedKey(key: string): boolean {
  return PRESERVED_KEYS.has(key) || key.startsWith('sb-');
}

export const PRESERVED_KEYS: ReadonlySet<string> = new Set([
  'sb-access-token',
  'sb-refresh-token',
  'supabase.auth.token',
  // Sovereign per-user settings that should survive version bumps
  'sovereign_byok_key',
  'sovereign_onboarding_done',
]);
