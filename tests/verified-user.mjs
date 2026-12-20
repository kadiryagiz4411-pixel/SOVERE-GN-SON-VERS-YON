/**
 * Shared fixture for tests that call an AI route as a signed-in user.
 * The routes verify bearer tokens with Supabase Auth, so these tests mock that
 * one call. Nothing here reaches a real Supabase project.
 */
export const FIXTURE_SUPABASE_URL = 'https://auth-fixture.supabase.test';
export const FIXTURE_ANON_KEY = 'anon-fixture-key';
export const FIXTURE_USER_ID = '00000000-0000-4000-8000-0000000000aa';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export const FIXTURE_TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: FIXTURE_USER_ID, exp: 4102444800 })}.${'fixturesig'.padEnd(24, 'x')}`;

/** Only fills values the test file has not already configured. */
export function configureVerifiedUserEnv() {
  process.env.SUPABASE_URL = process.env.SUPABASE_URL || FIXTURE_SUPABASE_URL;
  process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || FIXTURE_ANON_KEY;
  process.env.GUEST_QUOTA_SECRET = process.env.GUEST_QUOTA_SECRET || 'guest-fixture-secret-0123456789-abcdefghij';
}

/** Wrap a fetch mock so the Supabase Auth verification call succeeds for FIXTURE_TOKEN. */
export function withVerifiedUser(next) {
  return async (input, init) => {
    const url = String(input && input.url ? input.url : input);
    if (url.startsWith(`${process.env.SUPABASE_URL}/auth/v1/user`)) {
      const headers = new Headers((init && init.headers) || {});
      const ok = headers.get('authorization') === `Bearer ${FIXTURE_TOKEN}` && headers.get('apikey') === process.env.SUPABASE_ANON_KEY;
      return new Response(
        JSON.stringify(ok
          ? { id: FIXTURE_USER_ID, email: 'fixture@example.test', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {} }
          : { msg: 'invalid JWT' }),
        { status: ok ? 200 : 401, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return next(input, init);
  };
}
