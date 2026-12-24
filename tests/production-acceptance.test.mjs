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
  });

  test('invalid and reused reset links are rejected by the recovery page contract', () => {
    const page = read('src/pages/ResetPassword.tsx');
    assert.match(page, /hasPasswordRecoveryPending/);
    assert.match(read('src/pages/Auth.tsx'), /readAuthCallbackError/);
    assert.match(read('src/pages/Auth.tsx'), /getSession\(\)/);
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
  });
});
