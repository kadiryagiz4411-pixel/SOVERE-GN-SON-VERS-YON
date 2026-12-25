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
  const status = Number(error?.status || 0);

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
  if (/user_already_exists|already registered|already been registered|email_exists/.test(haystack)) {
    return 'This email is already registered. Please sign in.';
  }
  if (/invalid format|unable to validate email|invalid email|email_address_invalid|validation_failed/.test(haystack)
    && /email/.test(haystack)) {
    return 'Enter a valid email address.';
  }
  if (/weak_password|password should be at least|signup requires a valid password/.test(haystack)) {
    return 'Choose a stronger password and try again.';
  }
  if (/invalid_credentials|invalid login credentials/.test(haystack)) {
    return 'Invalid email or password.';
  }
  if (/email_not_confirmed|email not confirmed/.test(haystack)) {
    return 'Confirm your email address before signing in. Check your inbox for the confirmation link.';
  }
  if (/otp_expired|token.*expired|expired.*token|link.*expired|flow_state_expired|invalid.*token|otp_disabled/.test(haystack)) {
    return 'This confirmation or recovery link is invalid or has expired. Request a new email and try again.';
  }
  if (/over_email_send_rate_limit|email rate limit|email.*rate limit/.test(haystack)) {
    return 'Too many confirmation emails were requested. Please wait and try again later.';
  }
  if (/over_request_rate_limit|rate limit|too many requests|status.?429/.test(haystack) || status === 429) {
    return 'Too many attempts. Please wait and try again.';
  }
  if (/error sending confirmation email|error sending recovery|error sending.*email|smtp|domain is not verified|550 /.test(haystack)) {
    return 'The confirmation email could not be sent. Please try again later or contact support.';
  }
  if (/email.*rejected|mailbox unavailable|recipient.*rejected|invalid `to`/.test(haystack)) {
    return 'The email provider rejected this address. Check the email and try again.';
  }
  if (status === 503 || status === 502 || status === 504
    || /temporar|unavailable|timeout|econnrefused|provider/.test(haystack) && /email|smtp|mail/.test(haystack)) {
    return 'The email service is temporarily unavailable. Please try again later.';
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
  if (!error && !code && !description) {
    const hasCode = Boolean(pick('code'));
    if ((search.includes('error=') || hash.includes('error=')) && !hasCode) {
      return { message: describeAuthError({ message: 'OAuth callback failed', code: 'oauth_callback_failed' }) };
    }
    return null;
  }
  if (/access_denied/.test(`${error} ${code}`.toLowerCase()) && !description) {
    return { message: 'Google sign-in was cancelled or denied. Try again when you are ready.' };
  }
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

/** True when a signup created a session for an account that still has to confirm its email. */
export function signupSessionNeedsConfirmation(user: { email_confirmed_at?: string | null; confirmed_at?: string | null } | null | undefined, hasSession: boolean): boolean {
  return Boolean(hasSession && user && !user.email_confirmed_at && !user.confirmed_at);
}
