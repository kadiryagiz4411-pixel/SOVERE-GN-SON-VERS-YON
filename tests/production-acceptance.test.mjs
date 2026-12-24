/**
 * Production acceptance regressions that can be proven without a live session:
 * public demo wording, auth callback handling, recovery URL classification,
 * and the 2,000-file bulk queue limit.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const authErrors = await import('../src/lib/authErrors.ts');
const recovery = await import('../src/lib/passwordRecovery.ts');
const guest = await import('../src/lib/guestMode.ts');
const bulk = await import('../src/lib/bulkQueueLimit.ts');
const limits = await import('../src/config/b2bLimits.ts');

describe('public Production demo is not labeled Sandbox', () => {
  test('pricing sends visitors to the live demo', () => {
    const pricing = read('src/components/landing/PricingSection.tsx');
    assert.match(pricing, /Live Demo/);
    assert.doesNotMatch(pricing, /Try Sandbox/);
    assert.match(pricing, /to="\/demo"/);
  });

  test('the demo page does not show Sandbox wording to visitors', () => {
    const demo = read('src/pages/DemoPage.tsx');
    assert.doesNotMatch(demo, /Sandbox preview/);
    assert.doesNotMatch(demo, /Sandbox önizlemesi/);
    assert.doesNotMatch(demo, /local sandbox/i);
    assert.doesNotMatch(demo, /proposal sandbox/i);
    assert.doesNotMatch(demo, /Interactive sandbox/);
    assert.match(demo, /Demo preview/);
    assert.match(demo, /Local preview/);
    assert.match(demo, /Interactive walkthrough/);
  });
});

describe('auth callback and session restoration', () => {
  test('callback errors stay failures and never echo a token', () => {
    const parsed = authErrors.readAuthCallbackError(
      '?error=access_denied&error_description=Callback+rejected&access_token=secret-token',
      '',
    );
    assert.equal(parsed.message, 'Callback rejected');
    assert.doesNotMatch(parsed.message, /secret-token/);
    const cleaned = authErrors.stripAuthCallbackError(
      new URL('https://sovereignapp.pro/auth?error=access_denied&error_description=Callback+rejected&code=abc'),
    );
    assert.equal(cleaned, '/auth?code=abc');
  });

  test('a Google return to /auth is not treated as password recovery', () => {
    assert.equal(recovery.isPasswordRecoveryUrl('https://sovereignapp.pro/auth?code=oauth-code'), false);
    assert.equal(recovery.isPasswordRecoveryUrl('https://sovereignapp.pro/auth?error=access_denied'), false);
  });

  test('a recovery callback is recognized and kept on the Production reset path', () => {
    assert.equal(
      recovery.isPasswordRecoveryUrl('https://sovereignapp.pro/reset-password?code=recovery-code&type=recovery'),
      true,
    );
    assert.equal(recovery.isPasswordRecoveryUrl('https://sovereignapp.pro/auth?type=recovery&code=recovery-code'), true);
  });

  test('a confirmation email send failure stays a failure with a clear message', () => {
    assert.match(
      authErrors.describeAuthError({ message: 'Error sending confirmation email', status: 500 }),
      /confirmation email could not be sent/,
    );
    assert.match(
      authErrors.describeAuthError({
        message: 'gomail: could not send email 1: 550 "The sovereignapp.pro domain is not verified."',
        status: 500,
      }),
      /confirmation email could not be sent/,
    );
    assert.doesNotMatch(
      authErrors.describeAuthError({
        message: 'gomail: could not send email 1: 550 "The sovereignapp.pro domain is not verified."',
        status: 500,
      }),
      /sovereignapp|550|gomail|smtp_pass/i,
    );
  });

  test('auth failures distinguish rejection, outage, rate limit, duplicates, and expired links', () => {
    assert.match(authErrors.describeAuthError({ message: 'Unable to validate email address: invalid format', code: 'validation_failed' }), /valid email/);
    assert.match(authErrors.describeAuthError({ message: 'User already registered', code: 'user_already_exists' }), /already registered/);
    assert.match(authErrors.describeAuthError({ message: 'Email not confirmed', code: 'email_not_confirmed' }), /Confirm your email/);
    assert.match(authErrors.describeAuthError({ message: 'Token has expired or is invalid', code: 'otp_expired' }), /invalid or has expired/);
    assert.match(authErrors.describeAuthError({ message: 'email rate limit exceeded', code: 'over_email_send_rate_limit' }), /Too many confirmation emails/);
    assert.match(authErrors.describeAuthError({ message: 'Too many requests', status: 429 }), /Too many attempts/);
    assert.match(authErrors.describeAuthError({ message: 'smtp timeout', status: 503 }), /temporarily unavailable|could not be sent/);
    assert.equal(authErrors.signupSessionNeedsConfirmation({ email_confirmed_at: null }, true), true);
    assert.equal(authErrors.signupSessionNeedsConfirmation({ email_confirmed_at: '2026-12-24T00:00:00Z' }, true), false);
  });

  test('OAuth callback failures cover missing code, denied consent, and untrusted next paths', () => {
    assert.equal(authErrors.readAuthCallbackError('', ''), null);
    const denied = authErrors.readAuthCallbackError('?error=access_denied', '');
    assert.match(denied.message, /cancelled or denied/);
    const missing = authErrors.readAuthCallbackError('?error=invalid_request&error_description=missing+code', '');
    assert.match(missing.message, /missing code/);
    const store = new Map();
    globalThis.sessionStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    };
    guest.rememberOauthNext('https://evil.example/phish');
    assert.equal(guest.consumeOauthNext(), '/dashboard');
    guest.rememberOauthNext('//evil.example');
    assert.equal(guest.consumeOauthNext(), '/dashboard');
    guest.rememberOauthNext('/settings');
    assert.equal(guest.consumeOauthNext(), '/settings');
  });

  test('invalid and reused reset links are rejected by the recovery page contract', () => {
    const page = read('src/pages/ResetPassword.tsx');
    assert.match(page, /hasPasswordRecoveryPending/);
    assert.match(read('src/pages/Auth.tsx'), /readAuthCallbackError/);
    assert.match(read('src/pages/Auth.tsx'), /getSession\(\)/);
    assert.match(read('src/pages/Auth.tsx'), /signupSessionNeedsConfirmation/);
    assert.doesNotMatch(read('src/pages/Auth.tsx'), /\[\$\{\(error as any\)\.status/);
    assert.match(read('src/lib/oauth.ts'), /redirectTo: oauthRedirectUrl\(\)/);
  });
});

describe('bulk upload queue limit', () => {
  test('the published limit admits 1 through 2000 files and refuses the next file', () => {
    assert.equal(limits.MAX_BULK_UPLOAD_FILES, 2000);
    for (const size of [1, 100, 500, 1000, 2000]) {
      const files = Array.from({ length: size }, (_, i) => `cv-${i}.txt`);
      const result = bulk.admitBulkFiles(0, files);
      assert.equal(result.accepted.length, size);
      assert.equal(result.rejected, 0);
    }
    const overflow = bulk.admitBulkFiles(1999, ['extra-a.txt', 'extra-b.txt']);
    assert.deepEqual(overflow.accepted, ['extra-a.txt']);
    assert.equal(overflow.rejected, 1);
    const full = bulk.admitBulkFiles(2000, ['extra.txt']);
    assert.deepEqual(full.accepted, []);
    assert.equal(full.rejected, 1);
  });

  test('the uploader tells the user when files exceed the queue limit', () => {
    const uploader = read('src/components/b2b/BulkCVUploader.tsx');
    assert.match(uploader, /were not added/);
    assert.match(uploader, /admitBulkFiles/);
    assert.match(uploader, /Cancel/);
    assert.match(uploader, /can be resumed/);
    assert.match(read('src/services/b2bEvaluationEngine.ts'), /signal\?\.aborted/);
  });
});
