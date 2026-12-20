/**
 * Owner identity for Edge Functions. The list comes only from the OWNER_EMAILS
 * secret (comma separated); no address is hard-coded. With the secret unset nobody
 * is an owner. Mirrors server/_lib/ownerIdentity.ts.
 */
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function readEnv(name: string): string {
  try {
    const deno = (globalThis as { Deno?: { env?: { get?: (n: string) => string | undefined } } }).Deno;
    return String(deno?.env?.get?.(name) ?? "").trim();
  } catch {
    return "";
  }
}

export function ownerEmails(): string[] {
  return readEnv("OWNER_EMAILS")
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => EMAIL_RE.test(entry));
}

export function isOwnerEmail(email?: string | null): boolean {
  const value = String(email ?? "").trim().toLowerCase();
  return value !== "" && ownerEmails().includes(value);
}

/**
 * The address to use for owner checks: only a CONFIRMED address of a verified Auth
 * user. An unconfirmed signup that merely claims an owner address gets null.
 */
export function verifiedEmail(
  user: { email?: string | null; email_confirmed_at?: string | null; confirmed_at?: string | null } | null | undefined,
): string | null {
  if (!user?.email) return null;
  return user.email_confirmed_at || user.confirmed_at ? user.email : null;
}