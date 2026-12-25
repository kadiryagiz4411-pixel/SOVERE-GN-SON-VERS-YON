/**
 * Client-side owner/admin hints. These only decide what the UI shows; every server
 * route re-checks identity itself (server/_lib/ownerIdentity.ts), so nothing here
 * grants real access.
 *
 * The owner list comes from VITE_OWNER_EMAILS (comma separated, set at build time).
 * No address is hard-coded. When it is unset nobody is treated as owner.
 * `user_metadata` is writable by the signed-in user and is never trusted.
 */
function readOwnerEmails(): string[] {
  let raw = '';
  try {
    raw = String(import.meta.env.VITE_OWNER_EMAILS ?? '');
  } catch {
    raw = '';
  }
  return raw
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry));
}

const OWNER_EMAILS = readOwnerEmails();

/** First configured owner address, or a value that can never equal a real email. */
export const OWNER_EMAIL: string = OWNER_EMAILS[0] ?? '__owner_not_configured__';
export const SUPERADMIN_PLAN_LABEL = 'Enterprise B2B (SuperAdmin)';
export const SUPERADMIN_PLAN_TYPE = 'B2B_ENTERPRISE';

export const OWNER_PRIVILEGES = {
  plan_rank: 3,
  hasB2BAccess: true,
  hasBYOKAccess: true,
  planType: SUPERADMIN_PLAN_TYPE,
  planLabel: SUPERADMIN_PLAN_LABEL,
} as const;

type AuthLike = {
  email?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
} | null | undefined;

/** The verified Auth email only. user_metadata.email is user-editable and is never used. */
export function resolveAuthEmail(user: AuthLike): string {
  return (user?.email ?? '').trim().toLowerCase();
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  const value = (email ?? '').trim().toLowerCase();
  return value !== '' && OWNER_EMAILS.includes(value);
}

function flagTrue(value: unknown): boolean {
  return value === true || String(value ?? '').trim().toLowerCase() === 'true';
}

export function isSuperAdminUser(user: AuthLike): boolean {
  const confirmed = Boolean(user?.email_confirmed_at || user?.confirmed_at);
  if (confirmed && isOwnerEmail(user?.email)) return true;
  // app_metadata is service-role only. user_metadata is user-writable and must never grant admin.
  const app = user?.app_metadata ?? {};
  const roles = String(app.role ?? '').toLowerCase().split(/[\s,|]+/).filter(Boolean);
  return flagTrue(app.is_admin) || roles.includes('superadmin') || roles.includes('admin');
}

/**
 * Local/dev override: set VITE_UNLOCK_AUTHENTICATED=true to treat any signed-in
 * email as full access. Production users are NOT unlocked by default.
 */
export function isAuthenticatedUnlock(email?: string | null): boolean {
  if (!email) return false;
  try {
    // Development convenience only; a production build can never unlock every signed-in user.
    return Boolean(import.meta.env.DEV) && String(import.meta.env.VITE_UNLOCK_AUTHENTICATED ?? '') === 'true';
  } catch {
    return false;
  }
}

export function hasFullWorkspaceAccess(user: AuthLike): boolean {
  return isSuperAdminUser(user) || isAuthenticatedUnlock(user?.email);
}
