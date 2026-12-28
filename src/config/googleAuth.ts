/**
 * Public Google web client used by the existing Supabase Google provider.
 * This value is already visible in the live OAuth redirect. It is not a secret.
 * A build may override it with VITE_GOOGLE_CLIENT_ID. Never put a client secret here.
 */
export const PRODUCTION_GOOGLE_WEB_CLIENT_ID =
  '670763739270-62rf7l3gs9d3eet034jvv2rrnh8vcv1j.apps.googleusercontent.com';

const CLIENT_ID_RE = /^\d+-[\w-]+\.apps\.googleusercontent\.com$/;

export function isGoogleWebClientId(value: string | null | undefined): value is string {
  return CLIENT_ID_RE.test(String(value || '').trim());
}

/** Client id for Google Identity Services. Null means keep the existing OAuth redirect. */
export function googleWebClientId(
  envValue: string | null | undefined = typeof import.meta !== 'undefined'
    ? String((import.meta as { env?: { VITE_GOOGLE_CLIENT_ID?: string } }).env?.VITE_GOOGLE_CLIENT_ID || '')
    : '',
  hostname: string | null | undefined = typeof window !== 'undefined' ? window.location.hostname : '',
): string | null {
  const fromEnv = String(envValue || '').trim();
  if (isGoogleWebClientId(fromEnv)) return fromEnv;
  const host = String(hostname || '').toLowerCase();
  if (host === 'sovereignapp.pro' || host === 'www.sovereignapp.pro') {
    return PRODUCTION_GOOGLE_WEB_CLIENT_ID;
  }
  return null;
}
