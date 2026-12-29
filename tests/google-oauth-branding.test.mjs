/**
 * Google sign-in branding: Identity Services on this origin, with the existing
 * Supabase OAuth redirect kept as the fallback. No network, no secrets.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const googleAuth = await import('../src/config/googleAuth.ts');
const identity = await import('../src/lib/googleIdentity.ts');

describe('Google OAuth branding', () => {
  test('production host uses the existing public Google web client, and other hosts do not invent one', () => {
    assert.equal(
      googleAuth.googleWebClientId('', 'sovereignapp.pro'),
      googleAuth.PRODUCTION_GOOGLE_WEB_CLIENT_ID,
    );
    assert.equal(googleAuth.googleWebClientId('', 'www.sovereignapp.pro'), googleAuth.PRODUCTION_GOOGLE_WEB_CLIENT_ID);
    assert.equal(googleAuth.googleWebClientId('', 'localhost'), null);
    assert.equal(
      googleAuth.googleWebClientId('123-abc.apps.googleusercontent.com', 'localhost'),
      '123-abc.apps.googleusercontent.com',
    );
    assert.equal(googleAuth.googleWebClientId('not-a-client', 'sovereignapp.pro'), googleAuth.PRODUCTION_GOOGLE_WEB_CLIENT_ID);
    assert.equal(googleAuth.isGoogleWebClientId('secret-value'), false);
  });

  test('the nonce pair is a raw value and its SHA-256 hex digest', async () => {
    const { nonce, hashedNonce } = await identity.createGoogleNonce();
    assert.ok(nonce.length >= 32);
    assert.match(hashedNonce, /^[0-9a-f]{64}$/);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
    const expected = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    assert.equal(hashedNonce, expected);
  });

  test('sign-in validates the Google ID token with Supabase and keeps the OAuth redirect fallback', () => {
    const oauth = read('src/lib/oauth.ts');
    const gis = read('src/lib/googleIdentity.ts');
    const buttons = read('src/components/auth/SocialAuthButtons.tsx');
    assert.match(gis, /signInWithIdToken/);
    assert.match(gis, /provider: 'google'/);
    assert.match(gis, /nonce: activeNonce/);
    assert.doesNotMatch(gis, /client_secret|GOOGLE_CLIENT_SECRET/);
    assert.match(oauth, /promptGoogleIdentity/);
    assert.match(oauth, /signInWithOAuth/);
    assert.match(oauth, /redirectTo: oauthRedirectUrl\(\)/);
    assert.match(oauth, /Google sign-in was cancelled/);
    assert.match(oauth, /rememberOauthNext/);
    assert.match(oauth, /stashGuestDraft/);
    assert.match(buttons, /mountGoogleSignInButton/);
    assert.doesNotMatch(buttons, /startGoogleOAuthRedirect/);
    assert.doesNotMatch(buttons, /Use Google sign-in in this window/);
    assert.match(oauth, /startGoogleOAuthRedirect/);
    assert.doesNotMatch(read('src/config/googleAuth.ts'), /client_secret|GOCSPX-/);
  });

  test('email login, signup confirmation and password reset stay on the auth page', () => {
    const auth = read('src/pages/Auth.tsx');
    assert.match(auth, /signInWithPassword/);
    assert.match(auth, /signUp/);
    assert.match(auth, /resetPasswordForEmail/);
    assert.match(auth, /SocialAuthButtons/);
  });
});
