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

/** Unique per-deployment Vercel hostnames carry a 9-char deployment hash before the projects suffix. */
export const IMMUTABLE_DEPLOYMENT_HOST_RE = /-[a-z0-9]{9}-[a-z0-9-]+-projects\.[a-z0-9.-]+$/i;

export const CHECKOUT_HOST_ALLOWED_PATHS: ReadonlySet<string> = new Set([
  '/pay',
  '/',
  '/pricing',
  '/features',
  '/terms',
  '/privacy',
  '/refund',
  '/contact',
]);

export function isImmutableDeploymentHost(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase().split(':')[0];
  return Boolean(host) && IMMUTABLE_DEPLOYMENT_HOST_RE.test(host);
}

/**
 * Parses a configured checkout handoff origin (e.g. VITE_CHECKOUT_HANDOFF_ORIGIN).
 * Requires a clean origin (no credentials, path, query or hash), HTTPS (or local HTTP when allowed),
 * and strictly refuses immutable per-deployment hostnames.
 */
export function parseMutableCheckoutOrigin(
  rawOrigin: unknown,
  opts?: { allowLocalHttp?: boolean },
): { origin: string; hostname: string } | null {
  const raw = String(rawOrigin || '').trim();
  if (!raw || raw.includes('%')) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    const hostname = parsed.hostname.toLowerCase();
    const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(opts?.allowLocalHttp && parsed.protocol === 'http:' && isLocal)) {
      return null;
    }
    if (!hostname || isImmutableDeploymentHost(hostname)) return null;
    return { origin: parsed.origin, hostname };
  } catch {
    return null;
  }
}

/**
 * Browser-side production Paddle.js host allowlist.
 * Allows the canonical sales domain, the dedicated pay subdomain, or the explicitly configured
 * mutable HTTPS checkout handoff host. Never allows unconfigured or immutable deployment hosts.
 */
export function isAllowedLiveCheckoutHost(hostname: string, rawHandoffOrigin?: unknown): boolean {
  const host = String(hostname || '').trim().toLowerCase().split(':')[0];
  if (!host || isImmutableDeploymentHost(host)) return false;
  if (host === 'sovereignapp.pro' || host === 'www.sovereignapp.pro' || host === 'pay.sovereignapp.pro') {
    return true;
  }
  const configured = parseMutableCheckoutOrigin(rawHandoffOrigin);
  return Boolean(configured && host === configured.hostname);
}

/**
 * True only when the current host is a dedicated mutable checkout host (pay.sovereignapp.pro
 * or the configured mutable handoff host) AND the path is one of the allowed checkout or
 * public compliance routes. All normal application pages redirect to https://sovereignapp.pro.
 */
export function shouldStayOnCheckoutHost(
  hostname: string,
  pathname: string,
  rawHandoffOrigin?: unknown,
): boolean {
  const host = String(hostname || '').trim().toLowerCase().split(':')[0];
  if (!host || isImmutableDeploymentHost(host)) return false;
  const configured = parseMutableCheckoutOrigin(rawHandoffOrigin);
  const isCheckoutHost = host === 'pay.sovereignapp.pro'
    || Boolean(configured && configured.hostname !== 'sovereignapp.pro' && host === configured.hostname);
  if (!isCheckoutHost) return false;
  const normalizedPath = (String(pathname || '/').replace(/\/+$/, '')) || '/';
  return CHECKOUT_HOST_ALLOWED_PATHS.has(normalizedPath);
}
