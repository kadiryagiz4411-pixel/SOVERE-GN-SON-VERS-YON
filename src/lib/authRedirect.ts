/**
 * Open-redirect-safe post-authentication redirect validation and persistence.
 *
 * Allows preserving safe same-origin paths (such as `/pricing?plan=single_pass`)
 * across email-confirmation links that land on `/dashboard`.
 */

const STORAGE_KEY = 'sovereign_post_auth_redirect_v1';
const TTL_MS = 24 * 60 * 60 * 1000;

interface StoredRedirect {
  path: string;
  storedAt: number;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates and normalizes an internal post-auth path.
 * Rejects external URLs, protocol-relative URLs (`//evil.com`), backslashes,
 * control characters, and schemes (`javascript:`, `https://`).
 */
export function sanitizePostAuthRedirect(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let path = raw.trim();
  if (!path) return null;

  try {
    path = decodeURIComponent(path).trim();
  } catch {
    return null;
  }

  // Must start with a single forward slash and never contain protocol markers,
  // backslashes, or ASCII control chars / whitespace injection.
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\') ||
    path.includes('://') ||
    hasControlChar(path)
  ) {
    return null;
  }

  // Verify against a dummy same-origin URL so encoded host tricks cannot escape.
  try {
    const base = 'https://sovereign.invalid';
    const resolved = new URL(path, base);
    if (resolved.origin !== base) return null;
    const normalized = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    if (normalized.startsWith('/redeem')) return '/dashboard';
    if (normalized.startsWith('/auth')) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function rememberPostAuthRedirect(
  rawPath: string | null | undefined,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
  now = Date.now(),
): string | null {
  const safe = sanitizePostAuthRedirect(rawPath);
  if (!safe || safe === '/dashboard') return null;
  if (storage) {
    try {
      const record: StoredRedirect = { path: safe, storedAt: now };
      storage.setItem(STORAGE_KEY, JSON.stringify(record));
    } catch {
      /* ignore private-mode errors */
    }
  }
  return safe;
}

export function consumePostAuthRedirect(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
  now = Date.now(),
): string | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
    if (raw) storage.removeItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredRedirect>;
    if (!parsed || typeof parsed.path !== 'string' || typeof parsed.storedAt !== 'number') {
      return null;
    }
    if (now - parsed.storedAt > TTL_MS) return null;
    return sanitizePostAuthRedirect(parsed.path);
  } catch {
    return null;
  }
}
