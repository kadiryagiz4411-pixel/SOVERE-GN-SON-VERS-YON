/**
 * Browser-side Paddle configuration check. Fails closed: the checkout is only usable when the
 * environment is declared explicitly (`sandbox` or `production`) and a client-side token is present
 * whose prefix matches it (`test_` = sandbox, `live_` = production). A missing environment never
 * means production, and a live token can never open a sandbox checkout or the other way round.
 * Client-side tokens are public by design; nothing secret is handled here.
 */
export type PaddleClientConfig =
  | { ok: true; env: 'sandbox' | 'production'; token: string }
  | { ok: false; reason: string };

export function resolvePaddleClientConfig(rawEnv: unknown, rawToken: unknown): PaddleClientConfig {
  const env = String(rawEnv || '').trim().toLowerCase();
  const token = String(rawToken || '').trim();
  if (env !== 'sandbox' && env !== 'production') {
    return { ok: false, reason: 'VITE_PADDLE_ENV must be "sandbox" or "production"' };
  }
  if (!token) return { ok: false, reason: 'VITE_PADDLE_CLIENT_TOKEN is not set' };
  if (/[\s"'`=]/.test(token)) {
    return { ok: false, reason: 'VITE_PADDLE_CLIENT_TOKEN contains invalid whitespace or quotes' };
  }
  if (env === 'production' && !token.startsWith('live_')) {
    return { ok: false, reason: 'Production VITE_PADDLE_CLIENT_TOKEN must start with "live_"' };
  }
  if (env === 'sandbox' && !token.startsWith('test_')) {
    return { ok: false, reason: 'Sandbox VITE_PADDLE_CLIENT_TOKEN must start with "test_"' };
  }
  return { ok: true, env, token };
}
