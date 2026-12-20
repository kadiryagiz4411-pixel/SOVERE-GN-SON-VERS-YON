/**
 * Paddle Billing (server).
 * API key and price IDs stay server-side. The browser only receives a checkout URL
 * and, when overlay checkout is used, the price id for that one request.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { firstEnv } from './env.js';
import { LEGACY_PLAN_PRICES_CENTS, PLAN_PRICES_CENTS, SINGLE_PASS_CENTS } from './money.js';
import type { BillingPeriod, PlanTier, TierConfig } from './billingTypes.js';
import { checkPaddleEnvironment, paddleEnvironmentProblem } from './paddleEnv.js';

export function paddleApiKey(): string {
  return firstEnv('PADDLE_API_KEY', 'PADDLE_API_TOKEN');
}

export function paddleWebhookSecret(): string {
  return firstEnv('PADDLE_WEBHOOK_SECRET', 'PADDLE_NOTIFICATION_SECRET');
}

/** The validated Paddle environment. Throws when the configuration is missing or inconsistent (fail closed). */
export function paddleEnvironment(): 'sandbox' | 'production' {
  const check = checkPaddleEnvironment();
  if (!check.ok) throw new Error(`Paddle environment refused: ${check.reason}`);
  return check.env;
}

export function paddleApiBase(): string {
  return paddleEnvironment() === 'sandbox'
    ? 'https://sandbox-api.paddle.com'
    : 'https://api.paddle.com';
}

/** True only when an API key is present AND the environment configuration is valid and consistent. */
export function paddleConfigured(): boolean {
  return Boolean(paddleApiKey()) && paddleEnvironmentProblem() === null;
}

/** Paddle checkout and webhooks require a Price ID (`pri_...`). Product IDs (`pro_...`) are invalid here. */
export function isPaddlePriceId(value: string): boolean {
  return /^pri_[a-z0-9]+$/i.test(String(value || '').trim());
}

function firstPriceEnv(...keys: string[]): string {
  for (const key of keys) {
    const value = firstEnv(key);
    if (isPaddlePriceId(value)) return value.trim();
  }
  return '';
}

function priceKeys(planId: string, cycle: string): string[] {
  const yearly = /year|annual/.test(cycle);
  const once = /once|pass|one/.test(planId) || cycle === 'once';
  if (once || /single.?pass|one.?pass/.test(planId)) {
    return ['PADDLE_PRICE_SINGLE_PASS', 'PADDLE_PRICE_PASS'];
  }
  const interval = yearly ? 'ANNUAL' : 'MONTHLY';
  const id = planId.toLowerCase();
  if (id === 'standard' || id === 'starter') {
    return [`PADDLE_PRICE_STARTER_${interval}`, `PADDLE_PRICE_STANDARD_${interval}`];
  }
  if (id === 'pro') return [`PADDLE_PRICE_PRO_${interval}`];
  if (id === 'elite') return [`PADDLE_PRICE_ELITE_${interval}`];
  if (id === 'enterprise' || id === 'agency' || id === 'b2b' || id === 'b2b_enterprise') {
    return [`PADDLE_PRICE_AGENCY_${interval}`, `PADDLE_PRICE_ENTERPRISE_${interval}`];
  }
  return [];
}

export function paddlePriceId(planId?: string, billingCycle?: string): string {
  const plan = String(planId || '').trim().toLowerCase();
  const cycle = String(billingCycle || 'monthly').trim().toLowerCase();
  return firstPriceEnv(...priceKeys(plan, cycle));
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function planFromKey(key: string): TierConfig | null {
  const id = key.toUpperCase();
  const yearly = id.includes('ANNUAL') || id.includes('YEAR');
  const period: BillingPeriod = id.includes('PASS') ? 'once' : yearly ? 'yearly' : 'monthly';
  if (id.includes('PASS')) return { tier: 'single_pass', period: 'once' };
  if (id.includes('STARTER') || id.includes('STANDARD')) return { tier: 'standard', period };
  if (id.includes('PRO')) return { tier: 'pro', period };
  if (id.includes('ELITE')) return { tier: 'elite', period };
  if (id.includes('AGENCY') || id.includes('ENTERPRISE')) return { tier: 'B2B_ENTERPRISE', period };
  return null;
}

export function planFromPaddlePrice(priceId: string): TierConfig | null {
  const needle = priceId.trim();
  if (!needle) return null;
  const keys = [
    'PADDLE_PRICE_SINGLE_PASS',
    'PADDLE_PRICE_PASS',
    'PADDLE_PRICE_STARTER_MONTHLY',
    'PADDLE_PRICE_STANDARD_MONTHLY',
    'PADDLE_PRICE_STARTER_ANNUAL',
    'PADDLE_PRICE_STANDARD_ANNUAL',
    'PADDLE_PRICE_PRO_MONTHLY',
    'PADDLE_PRICE_PRO_ANNUAL',
    'PADDLE_PRICE_ELITE_MONTHLY',
    'PADDLE_PRICE_ELITE_ANNUAL',
    'PADDLE_PRICE_AGENCY_MONTHLY',
    'PADDLE_PRICE_ENTERPRISE_MONTHLY',
    'PADDLE_PRICE_AGENCY_ANNUAL',
    'PADDLE_PRICE_ENTERPRISE_ANNUAL',
  ];
  for (const key of keys) {
    const configured = firstEnv(key);
    if (isPaddlePriceId(configured) && configured === needle) return planFromKey(key);
  }
  return null;
}

export function planFromAmount(cents: number | undefined): TierConfig | null {
  if (!cents) return null;
  if (cents === SINGLE_PASS_CENTS) return { tier: 'single_pass', period: 'once' };
  const rows: Array<[number, TierConfig]> = [
    [PLAN_PRICES_CENTS.standard.monthly, { tier: 'standard', period: 'monthly' }],
    [PLAN_PRICES_CENTS.standard.annual, { tier: 'standard', period: 'yearly' }],
    [PLAN_PRICES_CENTS.pro.monthly, { tier: 'pro', period: 'monthly' }],
    [PLAN_PRICES_CENTS.pro.annual, { tier: 'pro', period: 'yearly' }],
    [PLAN_PRICES_CENTS.elite.monthly, { tier: 'elite', period: 'monthly' }],
    [PLAN_PRICES_CENTS.elite.annual, { tier: 'elite', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.elite.annual, { tier: 'elite', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.elite.prior, { tier: 'elite', period: 'yearly' }],
    [PLAN_PRICES_CENTS.enterprise.monthly, { tier: 'B2B_ENTERPRISE', period: 'monthly' }],
    [PLAN_PRICES_CENTS.enterprise.annual, { tier: 'B2B_ENTERPRISE', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.enterprise.annual, { tier: 'B2B_ENTERPRISE', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.enterprise.prior, { tier: 'B2B_ENTERPRISE', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.standard.annual, { tier: 'standard', period: 'yearly' }],
    [LEGACY_PLAN_PRICES_CENTS.pro.annual, { tier: 'pro', period: 'yearly' }],
  ];
  return rows.find(([amount]) => amount === cents)?.[1] || null;
}

export function planFromMetadata(raw: string): { tier: PlanTier; period: BillingPeriod } | null {
  const plan = raw.trim().toLowerCase();
  if (!plan) return null;
  if (plan.includes('pass')) return { tier: 'single_pass', period: 'once' };
  if (plan === 'standard' || plan === 'starter') return { tier: 'standard', period: 'monthly' };
  if (plan === 'pro') return { tier: 'pro', period: 'monthly' };
  if (plan === 'elite') return { tier: 'elite', period: 'monthly' };
  if (plan.includes('enterprise') || plan === 'agency' || plan === 'b2b') return { tier: 'B2B_ENTERPRISE', period: 'monthly' };
  return null;
}

/**
 * Paddle signs "<ts>:<rawBody>" with HMAC-SHA256 using the notification secret; the header carries "ts=" and
 * one h1= per active secret (two while a secret is being rotated). Paddle's SDK rejects timestamps older
 * than 5 seconds; this keeps a 300 second tolerance so retried deliveries and clock drift on serverless
 * hosts still verify. Replay is harmless: every event is idempotent (billing_events, fulfillment keys,
 * Paddle version checks). The constant is the single place to tighten.
 */
export const PADDLE_SIGNATURE_TOLERANCE_SEC = 300;

export function verifyPaddleSignature(rawBody: string, signatureHeader: string, secret: string): boolean {
  if (!rawBody || !signatureHeader || !secret) return false;
  let ts = '';
  const hashes: string[] = [];
  for (const part of signatureHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === 'ts') ts = value;
    if (key === 'h1' && value) hashes.push(value);
  }
  const timestamp = Number(ts);
  if (!timestamp || hashes.length === 0) return false;
  const ageSec = Math.abs(Date.now() / 1000 - timestamp);
  if (!Number.isFinite(ageSec) || ageSec > PADDLE_SIGNATURE_TOLERANCE_SEC) return false;
  const expected = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  return hashes.some((hash) => {
    const actual = Buffer.from(hash, 'utf8');
    return actual.length === expectedBuf.length && timingSafeEqual(actual, expectedBuf);
  });
}

async function paddleFetch(path: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  // Fail closed: a misconfigured environment never reaches the network (in particular never the live API).
  const problem = paddleEnvironmentProblem();
  if (problem) {
    console.error('[paddle] refused:', problem);
    return { ok: false, status: 503, data: { error: { detail: 'Paddle environment is not configured safely' } } };
  }
  const res = await fetch(`${paddleApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${paddleApiKey()}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data: body };
}

export async function createPaddleCheckout(opts: {
  priceId: string;
  email?: string;
  userId?: string;
  planId?: string;
  billingCycle?: string;
  referredBy?: string;
  guestId?: string;
  /** Extra string metadata stored on the transaction (for example the policy acceptance record). */
  extraCustomData?: Record<string, string>;
}): Promise<{ url: string; id: string; priceId: string } | { error: string }> {
  const customData: Record<string, string> = { ...(opts.extraCustomData || {}) };
  if (opts.userId) customData.user_id = opts.userId;
  if (opts.planId) customData.plan_id = opts.planId;
  if (opts.billingCycle) customData.billing_cycle = opts.billingCycle;
  if (opts.referredBy) customData.referred_by = opts.referredBy;
  if (opts.guestId) customData.guest_id = opts.guestId;
  if (opts.email) customData.email = opts.email;

  const payload: Record<string, unknown> = {
    items: [{ price_id: opts.priceId, quantity: 1 }],
    collection_mode: 'automatic',
    custom_data: customData,
  };

  const result = await paddleFetch('/transactions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = asRecord(result.data.data);
  const checkout = asRecord(data.checkout);
  const url = String(checkout.url || '');
  const id = String(data.id || '');
  if (!result.ok || !url) {
    const err = asRecord(result.data.error);
    const detail = String(err.detail || err.message || result.data.error || 'Paddle checkout failed');
    console.error('[paddle] checkout failed', result.status, detail);
    return { error: detail };
  }
  return { url, id, priceId: opts.priceId };
}

export async function fetchPaddleTransaction(transactionId: string): Promise<Record<string, unknown> | null> {
  if (!transactionId || !paddleConfigured()) return null;
  const result = await paddleFetch(`/transactions/${encodeURIComponent(transactionId)}`, { method: 'GET' });
  if (!result.ok) return null;
  return asRecord(result.data.data);
}

export class PaddleApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'PaddleApiError';
  }
}

/** Current state of a Paddle entity. `null` when Paddle says it does not exist; throws on anything retryable. */
async function fetchPaddleEntity(kind: 'subscriptions' | 'customers', id: string): Promise<Record<string, unknown> | null> {
  if (!id) return null;
  if (!paddleConfigured()) throw new PaddleApiError('PADDLE_API_KEY is not configured', 0);
  const result = await paddleFetch(`/${kind}/${encodeURIComponent(id)}`, { method: 'GET' });
  if (result.status === 404) return null;
  if (!result.ok) throw new PaddleApiError(`Paddle ${kind} lookup failed`, result.status);
  return asRecord(result.data.data);
}

export function fetchPaddleSubscription(subscriptionId: string): Promise<Record<string, unknown> | null> {
  return fetchPaddleEntity('subscriptions', subscriptionId);
}

/** Adjustments (refunds, chargebacks, reversals) recorded by Paddle for one transaction. */
export async function fetchPaddleAdjustments(transactionId: string): Promise<Array<Record<string, unknown>>> {
  if (!transactionId) return [];
  if (!paddleConfigured()) throw new PaddleApiError('Paddle is not configured', 0);
  const result = await paddleFetch(`/adjustments?transaction_id=${encodeURIComponent(transactionId)}&per_page=50`, { method: 'GET' });
  if (!result.ok) throw new PaddleApiError('Paddle adjustments lookup failed', result.status);
  const list = result.data.data;
  return Array.isArray(list) ? list.map((item) => asRecord(item)) : [];
}
export function fetchPaddleCustomer(customerId: string): Promise<Record<string, unknown> | null> {
  return fetchPaddleEntity('customers', customerId);
}

export async function fetchPaddleCustomerEmail(customerId: string): Promise<string> {
  const customer = await fetchPaddleEntity('customers', customerId);
  return String(customer?.email || '').trim().toLowerCase();
}

export async function createPaddlePortalUrl(customerId: string, subscriptionId?: string | null): Promise<string | null> {
  if (!customerId || !paddleConfigured()) return null;
  const body: Record<string, unknown> = {};
  if (subscriptionId) body.subscription_ids = [subscriptionId];
  const result = await paddleFetch(`/customers/${encodeURIComponent(customerId)}/portal-sessions`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const data = asRecord(result.data.data);
  const urls = asRecord(data.urls);
  const general = asRecord(urls.general);
  const overview = String(general.overview || '');
  return result.ok && overview ? overview : null;
}
