/**
 * Paddle environment safety. One place decides whether this deployment may talk to Paddle at all,
 * and to which API. It fails CLOSED: a missing, unknown, conflicting or mismatched configuration
 * answers "not configured" and no request leaves the server.
 *
 * Rules
 *  1. The environment must be declared explicitly: PADDLE_ENV (or PADDLE_ENVIRONMENT, or the
 *     browser-side VITE_PADDLE_ENV). There is NO default - an unset value never means production.
 *  2. Every declared value must be exactly `sandbox` or `production` and they must all agree.
 *  3. A recognizable API key must match the declared environment (`pdl_sdbx_` = sandbox,
 *     `pdl_live_` = production). A key with another prefix is accepted for compatibility, but a
 *     recognizable mismatch is refused.
 *  4. When the platform reports a non-production deployment (VERCEL_ENV = preview | development),
 *     only the sandbox may be used, whatever PADDLE_ENV says. A Preview deployment can therefore
 *     never reach the live Paddle API even if production variables leak into it.
 *
 * Nothing here ever returns or logs a secret; reasons are fixed strings.
 */
import { firstEnv } from './env.js';

export type PaddleEnvName = 'sandbox' | 'production';

export type PaddleEnvCheck = { ok: boolean; env?: PaddleEnvName; reason?: string };

const SANDBOX_KEY_PREFIX = 'pdl_sdbx_';
const LIVE_KEY_PREFIX = 'pdl_live_';

const ENV_NAMES = ['PADDLE_ENV', 'PADDLE_ENVIRONMENT', 'VITE_PADDLE_ENV'] as const;

/** A value that was pasted with quotes, spaces, line breaks or a whole `KEY=value` line is malformed. */
export function looksMalformed(value: string): boolean {
  return /[\s"'`=]/.test(value);
}

function declared(): Array<[name: string, value: string]> {
  const out: Array<[string, string]> = [];
  for (const key of ENV_NAMES) {
    const value = firstEnv(key).trim().toLowerCase();
    if (value) out.push([key, value]);
  }
  return out;
}

export function checkPaddleEnvironment(): PaddleEnvCheck {
  const entries = declared();
  if (entries.length === 0) {
    return { ok: false, reason: 'PADDLE_ENV is not set (expected "sandbox" or "production")' };
  }
  // Names are safe to report; values are never included, only whether their shape is wrong.
  for (const [name, value] of entries) {
    if (value !== 'sandbox' && value !== 'production') {
      const hint = looksMalformed(value) ? ' (it contains quotes, spaces, "=" or pasted text: store only the word)' : '';
      return { ok: false, reason: `${name} must be exactly "sandbox" or "production"${hint}` };
    }
  }
  const values = [...new Set(entries.map(([, value]) => value))];
  if (values.length > 1) {
    return { ok: false, reason: 'PADDLE_ENV, PADDLE_ENVIRONMENT and VITE_PADDLE_ENV disagree' };
  }
  const value = values[0];

  const platform = firstEnv('VERCEL_ENV').trim().toLowerCase();
  if (platform && platform !== 'production' && value !== 'sandbox') {
    return { ok: false, reason: `a ${platform} deployment may only use the Paddle sandbox` };
  }

  const key = firstEnv('PADDLE_API_KEY', 'PADDLE_API_TOKEN').trim();
  if (key && looksMalformed(key)) {
    return { ok: false, reason: 'PADDLE_API_KEY contains quotes, spaces, "=" or pasted text: store only the key itself' };
  }
  if (key.startsWith(SANDBOX_KEY_PREFIX) && value !== 'sandbox') {
    return { ok: false, reason: 'a sandbox Paddle API key is configured for the production environment' };
  }
  if (key.startsWith(LIVE_KEY_PREFIX) && value !== 'production') {
    return { ok: false, reason: 'a live Paddle API key is configured for the sandbox environment' };
  }
  return { ok: true, env: value as PaddleEnvName };
}

/** Why the Paddle configuration is refused, or null when it is usable. */
export function paddleEnvironmentProblem(): string | null {
  const check = checkPaddleEnvironment();
  return check.ok ? null : (check.reason || 'invalid Paddle environment');
}
