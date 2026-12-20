import { env } from './env.js';

/**
 * Single server-side source of truth for owner/admin identity.
 *
 * The owner list comes only from the OWNER_EMAILS environment variable
 * (comma separated). No address is hard-coded. With the variable unset nobody
 * is an owner, so the failure mode is "no special privileges", never "everyone".
 *
 * Privilege never comes from `user_metadata`: signed-in users can write it
 * themselves through `supabase.auth.updateUser`. Only a confirmed email match, the
 * service-role-only `app_metadata`, or the database profile row can grant it.
 */
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function ownerEmails(): string[] {
  return env('OWNER_EMAILS')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => EMAIL_RE.test(entry));
}

/** True when the address is on the owner list. This alone is not proof of identity; see isVerifiedOwner. */
export function isOwnerEmail(email: string | null | undefined): boolean {
  const value = String(email ?? '').trim().toLowerCase();
  return value !== '' && ownerEmails().includes(value);
}

/** Owner privileges require an owner address AND a confirmed email on the verified Auth user. */
export function isVerifiedOwner(email: string | null | undefined, emailConfirmed: boolean): boolean {
  return emailConfirmed === true && isOwnerEmail(email);
}

function flagTrue(value: unknown): boolean {
  return value === true || String(value ?? '').trim().toLowerCase() === 'true';
}

/** Admin from the database profile row only. */
export function isAdminProfile(row: { role?: unknown; is_admin?: unknown } | null | undefined): boolean {
  if (!row) return false;
  const role = String(row.role ?? '').toLowerCase();
  return row.is_admin === true || role === 'admin' || role === 'superadmin';
}

/**
 * Admin from Auth `app_metadata` (writable only with the service role).
 * Callers must never pass `user_metadata` here.
 */
export function isAdminAppMetadata(appMetadata: Record<string, unknown> | null | undefined): boolean {
  const app = appMetadata ?? {};
  const roles = String(app.role ?? '').toLowerCase().split(/[\s,|]+/).filter(Boolean);
  return roles.includes('admin') || roles.includes('superadmin') || flagTrue(app.is_admin);
}