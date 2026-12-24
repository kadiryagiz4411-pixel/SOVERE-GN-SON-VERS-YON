/**
 * Turns Supabase Auth failures into messages a person can act on, and reads the error a failed OAuth
 * round trip leaves in the callback URL. Never includes a token, key or any secret.
 *
 * Nothing here weakens a security control: a CAPTCHA failure stays a failure, it only explains why.
 */

export type AuthErrorInput = {
  message?: string | null;
  code?: string | null;
  status?: number | null;
};

const SAFE_FALLBACK = 'Sign-in failed. Please try again.';

/** A readable message for an auth error. Falls back to the original text when no rule matches. */
export function describeAuthError(error: AuthErrorInput | null | undefined): string {
  const message = String(error?.message || '').trim();
  const code = String(error?.code || '').toLowerCase();
  const haystack = `${code} ${message}`.toLowerCase();

  if (/captcha/.test(haystack)) {
    return 'Security verification (CAPTCHA) failed or is required. Reload the page and try again. '
      + 'If it keeps failing, contact support: the sign-in protection is enabled on the server but is not set up in this site build.';
  }
  if (/provider is not enabled|unsupported provider|provider_disabled/.test(haystack)) {
    return 'Google sign-in is not enabled for this environment. Use email and password, or contact support.';
  }
  if (/redirect_uri_mismatch|redirect url|redirect_to|invalid redirect/.test(haystack)) {
    return 'This address is not an allowed sign-in return address. Open the site from its main address and try again.';
  }
  if (/over_email_send_rate_limit|email rate limit|email.*rate limit/.test(haystack)) {
    return 'Too many confirmation emails were requested. Please wait and try again later.';
  }
  if (/error sending confirmation email|error sending.*email|smtp/.test(haystack)) {
    return 'The confirmation email could not be sent. Please try again later or contact support.';
  }
  if (/over_request_rate_limit|rate limit|too many/.test(haystack)) {
    return 'Too many attempts. Please wait and try again.';
  }
  if (/failed to fetch|networkerror|load failed|placeholder\.supabase/.test(haystack)) {
    return 'Could not reach the sign-in service. Check your connection and try again.';
  }
  return message || SAFE_FALLBACK;
}

/**
 * The error a failed OAuth redirect puts in the callback URL, in the query string or the hash
 * (`?error=...&error_description=...`). Returns null when there is none.
 */
export function readAuthCallbackError(search: string, hash: string): { message: string } | null {
  const merge = (raw: string) => new URLSearchParams(raw.replace(/^[?#]/, ''));
  const params = [merge(search), merge(hash)];
  const pick = (key: string) => {
    for (const p of params) {
      const value = p.get(key);
      if (value) return value;
    }
    return '';
  };
  const error = pick('error');
  const code = pick('error_code');
  const description = pick('error_description').replace(/\+/g, ' ').trim();
  if (!error && !code && !description) return null;
  return {
    message: describeAuthError({ message: description || error, code: code || error }),
  };
}

/** Removes the error parameters from a URL's search and hash so a reload does not show them again. */
export function stripAuthCallbackError(url: URL): string {
  for (const key of ['error', 'error_code', 'error_description']) {
    url.searchParams.delete(key);
  }
  if (url.hash) {
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    let touched = false;
    for (const key of ['error', 'error_code', 'error_description']) {
      if (hashParams.has(key)) { hashParams.delete(key); touched = true; }
    }
    if (touched) {
      const rest = hashParams.toString();
      url.hash = rest ? `#${rest}` : '';
    }
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
