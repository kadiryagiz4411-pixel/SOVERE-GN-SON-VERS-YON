/**
 * Hosted checkout URL helpers.
 * Only relative /pricing links and the active processor allowlist may open.
 * All other external checkout hosts are treated as broken and remapped.
 */

const AFFILIATE_QUERY_KEYS = ['aff', 'via', 'aff_ref', 'ref', 'code'] as const;
const AFFILIATE_STORAGE = 'affiliate_ref';
const BILLING_FALLBACK = '/pricing';
const SITE_ORIGIN = 'https://www.sovereignapp.pro';
const ALLOWED_CHECKOUT_HOSTS = new Set([
  'paddle.com',
  'checkout.paddle.com',
  'buy.paddle.com',
  'sandbox-checkout.paddle.com',
  'sandbox-buy.paddle.com',
  'sovereignapp.pro',
]);

function firstSearchParam(params: URLSearchParams, keys: readonly string[]): string {
  for (const key of keys) {
    const value = params.get(key);
    if (value && value.trim()) return value.trim();
  }
  return '';
}

export function captureAffiliateCode(search?: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(search ?? window.location.search);
    const code = firstSearchParam(params, AFFILIATE_QUERY_KEYS);
    if (code) {
      try { localStorage.setItem(AFFILIATE_STORAGE, code); } catch { /* private mode */ }
    }
    return code;
  } catch {
    return '';
  }
}

function readAffiliateCode(): string {
  if (typeof window === 'undefined') return '';
  const fromUrl = captureAffiliateCode();
  if (fromUrl) return fromUrl;
  try {
    const stored = localStorage.getItem(AFFILIATE_STORAGE);
    if (stored?.trim()) return stored.trim();
  } catch { /* ignore */ }
  return '';
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function unwrapMarkdownUrl(raw: string): string {
  const trimmed = raw.trim();
  const md = trimmed.match(/^\[[^\]]*]\((https?:\/\/[^)]+)\)$/i);
  if (md?.[1]) return md[1];
  return trimmed.replace(/^\[|]$/g, '').trim();
}

function env(key: string): string {
  try {
    return String((import.meta.env as Record<string, string | undefined>)[key] ?? '').trim();
  } catch {
    return '';
  }
}

function firstEnv(...keys: string[]): string {
  for (const key of keys) {
    const value = env(key);
    if (value) return value;
  }
  return '';
}

function defaultOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
  return SITE_ORIGIN;
}

export function getSupportUrl(): string {
  const support = unwrapMarkdownUrl(firstEnv('VITE_SUPPORT_URL') || `${SITE_ORIGIN}/pricing`);
  return isHttpUrl(support) ? support : `${SITE_ORIGIN}/pricing`;
}

const CHECKOUT_PLAN_IDS = new Set(['standard', 'pro', 'elite', 'enterprise', 'single_pass']);

export function getBillingFallbackUrl(planId?: string, cycle?: string): string {
  const plan = String(planId || '').trim().toLowerCase();
  if (!CHECKOUT_PLAN_IDS.has(plan)) return BILLING_FALLBACK;
  const params = new URLSearchParams({ plan });
  const normalizedCycle = plan === 'single_pass'
    ? 'once'
    : (cycle === 'yearly' || cycle === 'annual' || cycle === 'year')
      ? 'yearly'
      : (cycle === 'once' || cycle === 'one_time')
        ? 'once'
        : 'monthly';
  params.set('cycle', normalizedCycle);
  return `${BILLING_FALLBACK}?${params.toString()}`;
}

export function parseCheckoutTarget(href: string): { planId?: string; billingCycle?: string } {
  try {
    const url = href.startsWith('/') ? new URL(href, defaultOrigin()) : new URL(href);
    const plan = (url.searchParams.get('plan') || url.searchParams.get('planId') || '').trim().toLowerCase();
    const cycleRaw = (url.searchParams.get('cycle') || url.searchParams.get('billingCycle') || url.searchParams.get('interval') || '').trim().toLowerCase();
    const planId = CHECKOUT_PLAN_IDS.has(plan) ? plan : undefined;
    let billingCycle: string | undefined;
    if (planId === 'single_pass') billingCycle = 'once';
    else if (cycleRaw === 'yearly' || cycleRaw === 'annual' || cycleRaw === 'year') billingCycle = 'yearly';
    else if (cycleRaw === 'once' || cycleRaw === 'one_time') billingCycle = 'once';
    else if (cycleRaw === 'monthly' || cycleRaw === 'month' || planId) billingCycle = 'monthly';
    return { planId, billingCycle };
  } catch {
    return {};
  }
}

export function isBrokenCheckoutUrl(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const value = unwrapMarkdownUrl(String(raw));
  if (!value || value === '#' || value === 'undefined' || value === 'null') return true;
  if (value.includes('undefined') || value.includes('null')) return true;
  // Relative in-app routes are always safe.
  if (value.startsWith('/')) return false;
  if (!isHttpUrl(value)) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (ALLOWED_CHECKOUT_HOSTS.has(host) || host.endsWith('.paddle.com')) {
      if (host === 'sovereignapp.pro') {
        return !(url.pathname === '/pricing' || url.pathname.startsWith('/pricing'));
      }
      return false;
    }
    // Anything else (legacy marketplaces, dead payment domains) is rejected.
    return true;
  } catch {
    return true;
  }
}

export function sanitizeCheckoutUrl(raw: string | null | undefined, fallback = getBillingFallbackUrl()): string {
  const value = unwrapMarkdownUrl(String(raw ?? ''));
  if (isBrokenCheckoutUrl(value)) return fallback;
  return value;
}

export function attachAffiliateTracking(baseUrl: string): string {
  if (!isHttpUrl(baseUrl) && !baseUrl.startsWith('/')) return baseUrl;
  try {
    const urlObj = baseUrl.startsWith('/') ? new URL(baseUrl, defaultOrigin()) : new URL(baseUrl);
    if (firstSearchParam(urlObj.searchParams, AFFILIATE_QUERY_KEYS)) return urlObj.toString();
    const code = readAffiliateCode();
    if (!code) return baseUrl.startsWith('/') ? `${urlObj.pathname}${urlObj.search}${urlObj.hash}` : urlObj.toString();
    urlObj.searchParams.set('aff_ref', code);
    if (!urlObj.searchParams.has('aff')) urlObj.searchParams.set('aff', code);
    if (baseUrl.startsWith('/')) return `${urlObj.pathname}${urlObj.search}${urlObj.hash}`;
    return urlObj.toString();
  } catch {
    return baseUrl;
  }
}

export function attachCheckoutIdentity(baseUrl: string, userEmail?: string | null, userId?: string | null): string {
  const clean = sanitizeCheckoutUrl(baseUrl);
  if (!isHttpUrl(clean)) return attachAffiliateTracking(clean);
  try {
    const urlObj = new URL(clean);
    if (userEmail) urlObj.searchParams.set('customer_email', userEmail);
    if (userId) urlObj.searchParams.set('customer_external_id', userId);
    return attachAffiliateTracking(urlObj.toString());
  } catch {
    return attachAffiliateTracking(clean);
  }
}

export function getCheckoutUrl(_tier?: string, _userEmail?: string, _userId?: string): string {
  return getBillingFallbackUrl();
}

export function redirectToCheckout(_tier?: string, _userEmail?: string, _userId?: string) {
  if (typeof window === 'undefined') return;
  window.location.assign(getBillingFallbackUrl());
}
