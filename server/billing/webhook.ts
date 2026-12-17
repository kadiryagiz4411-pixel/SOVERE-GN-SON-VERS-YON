/**
 * POST /api/billing/webhook
 * Paddle Billing notifications → Supabase profiles + subscriptions.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import type { BillingPeriod, PlanTier } from '../_lib/billingTypes.js';
import {
  asRecord,
  paddleWebhookSecret,
  planFromAmount,
  planFromMetadata,
  planFromPaddlePrice,
  verifyPaddleSignature,
} from '../_lib/paddle.js';
import { fulfillPurchase } from '../_lib/billingFulfill.js';

export const config = { runtime: 'nodejs' };

const FULFILL_EVENTS = new Set([
  'transaction.completed',
  'transaction.paid',
  'subscription.created',
  'subscription.activated',
  'subscription.updated',
]);

function firstItemPriceId(data: Record<string, unknown>): string {
  const items = Array.isArray(data.items) ? data.items : [];
  const first = asRecord(items[0]);
  const price = asRecord(first.price);
  return String(price.id || first.price_id || '');
}

function amountCents(data: Record<string, unknown>): number | undefined {
  const details = asRecord(data.details);
  const totals = asRecord(details.totals);
  const raw = totals.total ?? totals.grand_total ?? data.amount;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function resolvePlan(data: Record<string, unknown>, custom: Record<string, unknown>): {
  plan: PlanTier | null;
  period: BillingPeriod | null;
} {
  const priceId = firstItemPriceId(data);
  const fromPrice = planFromPaddlePrice(priceId);
  const fromMeta = planFromMetadata(String(custom.plan_id || custom.plan || ''));
  const fromAmount = planFromAmount(amountCents(data));
  const plan = fromPrice?.tier || fromMeta?.tier || fromAmount?.tier || null;
  const cycle = String(custom.billing_cycle || custom.cycle || '').toLowerCase();
  let period: BillingPeriod | null = fromPrice?.period || fromAmount?.period || fromMeta?.period || null;
  if (plan === 'single_pass') period = 'once';
  else if (/year|annual/.test(cycle)) period = 'yearly';
  else if (/month/.test(cycle)) period = 'monthly';
  return { plan, period };
}

async function handlePaddleWebhook(req: Request, rawBody: string): Promise<Response> {
  const secret = paddleWebhookSecret();
  const signature = req.headers.get('paddle-signature') || '';
  if (!secret || !verifyPaddleSignature(rawBody, signature, secret)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const type = String(payload.event_type || payload.eventType || '');
  const data = asRecord(payload.data);
  const custom = asRecord(data.custom_data);
  const customer = asRecord(data.customer);
  const eventId = String(payload.event_id || payload.notification_id || data.id || '');
  const email = String(custom.email || customer.email || data.customer_email || '').trim().toLowerCase();
  const userId = String(custom.user_id || custom.userId || '').trim() || null;
  const { plan, period } = resolvePlan(data, custom);
  const status = String(data.status || '').toLowerCase();
  const terminal = type === 'subscription.canceled'
    || type === 'subscription.cancelled'
    || status === 'canceled'
    || status === 'cancelled';

  if (!FULFILL_EVENTS.has(type) && !terminal) {
    return json({ received: true, ignored: type, eventId });
  }
  if (!plan) {
    return json({ received: true, ignored: type, reason: 'unmapped_price', eventId });
  }

  const subscriptionId = type.startsWith('subscription.')
    ? String(data.id || '')
    : String(data.subscription_id || '');

  try {
    const result = await fulfillPurchase({
      provider: 'paddle',
      eventId: eventId || `paddle-${Date.now()}`,
      eventType: type,
      userId,
      email,
      plan,
      period,
      customerId: String(data.customer_id || customer.id || '') || null,
      subscriptionId: subscriptionId || null,
      terminal,
    });
    return json({ received: true, event: type, ...result });
  } catch (err) {
    console.error('[paddle webhook] fulfill failed', err);
    return json({ error: 'Webhook processing error' }, 500);
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const rawBody = await req.text();
    return handlePaddleWebhook(req, rawBody);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Webhook processing error';
    console.error('Webhook processing error:', err);
    return json({ error: message }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
