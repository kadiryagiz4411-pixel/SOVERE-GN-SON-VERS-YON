const RECOVERY_PENDING = 'sovereign_pw_recovery';
const RECOVERY_VERIFIED = 'sovereign_pw_recovery_verified';

let capturedThisLoad = false;

function readParams(raw: string): URLSearchParams {
  return new URLSearchParams(raw.startsWith('#') || raw.startsWith('?') ? raw.slice(1) : raw);
}

function storageGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function storageRemove(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function hasPkceRecoveryVerifier(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.endsWith('-code-verifier')) continue;
      const value = localStorage.getItem(key) || '';
      if (value.includes('PASSWORD_RECOVERY')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** True when the current URL is a Supabase password-recovery callback, not Google OAuth. */
export function isPasswordRecoveryUrl(href = typeof window === 'undefined' ? '' : window.location.href): boolean {
  if (!href) return false;
  try {
    const url = new URL(href);
    const search = url.searchParams;
    const hash = readParams(url.hash);
    const type = (search.get('type') || hash.get('type') || '').toLowerCase();
    const path = url.pathname.replace(/\/$/, '') || '/';
    const hasCode = Boolean(search.get('code') || hash.get('code'));
    const hasAccessToken = Boolean(search.get('access_token') || hash.get('access_token'));
    const hasTokenHash = Boolean(search.get('token_hash') || hash.get('token_hash'));

    // Google OAuth returns to /auth — only treat it as recovery if type=recovery is explicit.
    if (path === '/auth' && type !== 'recovery' && !hasTokenHash) return false;

    if (type === 'recovery') return true;
    if (hasTokenHash && (type === 'recovery' || path === '/reset-password' || !type)) return true;
    if (path === '/reset-password' && (hasCode || hasAccessToken || hasTokenHash)) return true;

    // PKCE recovery marks the stored code verifier before the email is sent.
    if (hasCode && hasPkceRecoveryVerifier()) return true;

    return false;
  } catch {
    return false;
  }
}

export function capturePasswordRecoveryFromUrl(): void {
  if (typeof window === 'undefined') return;
  if (!isPasswordRecoveryUrl()) return;
  capturedThisLoad = true;
  storageSet(RECOVERY_PENDING, '1');
}

export function wasPasswordRecoveryCapturedThisLoad(): boolean {
  return capturedThisLoad || isPasswordRecoveryUrl();
}

export function markPasswordRecoveryVerified(): void {
  storageSet(RECOVERY_PENDING, '1');
  storageSet(RECOVERY_VERIFIED, '1');
}

export function hasPasswordRecoveryPending(): boolean {
  if (typeof window === 'undefined') return false;
  if (isPasswordRecoveryUrl()) return true;
  return storageGet(RECOVERY_PENDING) === '1';
}

export function hasPasswordRecoveryVerified(): boolean {
  return storageGet(RECOVERY_VERIFIED) === '1';
}

export function clearPasswordRecoveryState(): void {
  storageRemove(RECOVERY_PENDING);
  storageRemove(RECOVERY_VERIFIED);
}

export function passwordRecoveryPath(): string {
  if (typeof window === 'undefined') return '/reset-password';
  return `/reset-password${window.location.search}${window.location.hash}`;
}
