/**
 * POST /api/billing/webhook
 * Paddle Billing notifications → Supabase profiles.
 *
 * Any failure answers 5xx so Paddle retries; the event is recorded in
 * billing_events only after it was fully applied, and every step is safe to
 * repeat. Subscription events re-read the subscription from Paddle, so the
 * order in which notifications arrive does not matter.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import type { BillingPeriod, PlanTier } from '../_lib/billingTypes.js';
import {
  asRecord,
  fetchPaddleCustomerEmail,
  fetchPaddleSubscription,
  paddleWebhookSecret,
  planFromMetadata,
  planFromPaddlePrice,
  verifyPaddleSignature,
} from '../_lib/paddle.js';
import {
  adminUser,
  applySubscriptionPlan,
  billingEventExists,
  findProfileByUserId,
  findUserIdByEmail,
  findUserIdByPaddleIds,
  grantSinglePassOnce,
  closePendingUpgrade,
  preserveLocalPause,
  queuePendingUpgrade,
  readLocalPause,
  recordBillingEvent,
  setSubscriptionStatus,
} from '../_lib/billingFulfill.js';

export const config = { runtime: 'nodejs' };

const PROVIDER = 'paddle';

type Outcome = Record<string, unknown> & { userId?: string | null; email?: string | null };

class FulfillmentError extends Error {}

function firstItemPriceId(data: Record<string, unknown>): string {
  const items = Array.isArray(data.items) ? data.items : [];
  const first = asRecord(items[0]);
  const price = asRecord(first.price);
  return String(price.id || first.price_id || '');
}

function customPlan(custom: Record<string, unknown>) {
  return planFromMetadata(String(custom.plan_id || custom.plan || ''));
}

function subscriptionPeriod(sub: Record<string, unknown>, fallback: BillingPeriod | null): BillingPeriod {
  const interval = String(asRecord(sub.billing_cycle).interval || '').toLowerCase();
  if (interval === 'year') return 'yearly';
  if (interval === 'month') return 'monthly';
  return fallback && fallback !== 'once' ? fallback : 'monthly';
}

function subscriptionPeriodStart(sub: Record<string, unknown>): string {
  // started_at / first_billed_at stay constant across renewals, so they cannot
  // identify a billing period. Only current_billing_period.starts_at is used.
  return String(asRecord(sub.current_billing_period).starts_at || '').trim();
}

async function resolveBuyer(opts: {
  custom: Record<string, unknown>;
  subscriptionId?: string | null;
  customerId?: string | null;
}): Promise<{ userId: string | null; email: string }> {
  let email = String(opts.custom.email || '').trim().toLowerCase();

  const claimedId = String(opts.custom.user_id || opts.custom.userId || '').trim();
  if (claimedId) {
    const user = await adminUser(claimedId);
    if (user) {
      // custom_data is written by checkout after session validation. If a buyer
      // email is also present and belongs to someone else, ignore the claimed id.
      if (!email || !user.email || email === user.email) {
        const profile = await findProfileByUserId(user.id);
        return { userId: profile?.userId || user.id, email: email || user.email };
      }
    }
  }

  const linkedId = await findUserIdByPaddleIds(opts.subscriptionId, opts.customerId);
  if (linkedId) {
    if (!email) email = (await adminUser(linkedId))?.email || '';
    const profile = await findProfileByUserId(linkedId);
    return { userId: profile?.userId || linkedId, email };
  }

  if (!email && opts.customerId) email = await fetchPaddleCustomerEmail(opts.customerId);
  if (!email) throw new FulfillmentError('buyer could not be resolved');
  const userId = await findUserIdByEmail(email);
  if (!userId) return { userId: null, email };
  const profile = await findProfileByUserId(userId);
  return { userId: profile?.userId || userId, email };
}

async function syncSubscription(subscriptionId: string): Promise<Outcome> {
  const sub = await fetchPaddleSubscription(subscriptionId);
  if (!sub) throw new FulfillmentError('subscription not found in Paddle');

  const status = String(sub.status || '').toLowerCase();
  const custom = asRecord(sub.custom_data);
  const customerId = String(sub.customer_id || '') || null;
  const priceId = firstItemPriceId(sub);
  const fromPrice = planFromPaddlePrice(priceId);
  // A present Price ID must match a configured mapping. Amount and metadata
  // cannot grant a paid plan for an unknown or archived Price ID.
  const tier: PlanTier | null = priceId
    ? (fromPrice?.tier || null)
    : (customPlan(custom)?.tier || null);
  const buyer = await resolveBuyer({ custom, subscriptionId, customerId });

  if (status === 'active' || status === 'trialing') {
    if (!tier || tier === 'single_pass') throw new FulfillmentError('subscription price is not mapped to a plan');
    const period = subscriptionPeriod(sub, fromPrice?.period || null);
    const periodStart = subscriptionPeriodStart(sub);
    if (!periodStart) throw new FulfillmentError('subscription billing period start is missing');
    if (!buyer.userId) {
      await queuePendingUpgrade({
        email: buyer.email,
        plan: tier,
        saleId: subscriptionId,
        provider: PROVIDER,
        period,
        periodStart,
        status,
      });
      return { action: 'pending_upgrade', subscriptionStatus: status, email: buyer.email };
    }
    const locallyPaused = await readLocalPause(buyer.userId);
    await applySubscriptionPlan({
      userId: buyer.userId,
      plan: tier,
      period,
      status,
      customerId,
      subscriptionId,
      periodStart,
    });
    if (locallyPaused) {
      await preserveLocalPause(buyer.userId);
      return { action: 'local_pause_preserved', subscriptionStatus: 'paused', ...buyer };
    }
    return { action: 'subscription_applied', subscriptionStatus: status, ...buyer };
  }

  if (status === 'past_due' || status === 'paused' || status === 'canceled') {
    if (!buyer.userId) {
      await closePendingUpgrade(subscriptionId);
      return { action: 'pending_upgrade_closed', subscriptionStatus: status, email: buyer.email };
    }
    const result = await setSubscriptionStatus({ userId: buyer.userId, status, agency: tier === 'B2B_ENTERPRISE' });
    return { action: result, subscriptionStatus: status, ...buyer };
  }

  throw new FulfillmentError(`unknown subscription status "${status}"`);
}

async function fulfillTransaction(data: Record<string, unknown>): Promise<Outcome> {
  const status = String(data.status || '').toLowerCase();
  if (status !== 'paid' && status !== 'completed') return { ignored: 'transaction_not_paid', transactionStatus: status };

  const subscriptionId = String(data.subscription_id || '');
  if (subscriptionId) return syncSubscription(subscriptionId);

  const custom = asRecord(data.custom_data);
  const priceId = firstItemPriceId(data);
  const tier = priceId
    ? (planFromPaddlePrice(priceId)?.tier || null)
    : (customPlan(custom)?.tier || null);
  if (!tier) throw new FulfillmentError('transaction price is not mapped to a plan');
  // Subscription checkouts are fulfilled from the subscription once Paddle links it.
  if (tier !== 'single_pass') return { ignored: 'awaiting_subscription' };

  const transactionId = String(data.id || '');
  if (!transactionId) throw new FulfillmentError('transaction id missing');
  const buyer = await resolveBuyer({ custom, customerId: String(data.customer_id || '') || null });
  const result = await grantSinglePassOnce({ provider: PROVIDER, transactionId, ...buyer });
  return { action: `single_pass_${result}`, transactionId, ...buyer };
}

async function processEvent(type: string, data: Record<string, unknown>): Promise<Outcome> {
  if (type.startsWith('subscription.')) {
    const subscriptionId = String(data.id || '');
    if (!subscriptionId) throw new FulfillmentError('subscription id missing');
    return syncSubscription(subscriptionId);
  }
  if (type === 'transaction.paid' || type === 'transaction.completed') return fulfillTransaction(data);
  if (type === 'transaction.payment_failed') {
    const subscriptionId = String(data.subscription_id || '');
    return subscriptionId ? syncSubscription(subscriptionId) : { ignored: 'checkout_payment_failed' };
  }
  return { ignored: type };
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

  const type = String(payload.event_type || '');
  const eventId = String(payload.event_id || '');
  if (!type || !eventId) return json({ error: 'Missing event_type or event_id' }, 400);

  try {
    if (await billingEventExists(PROVIDER, eventId)) {
      return json({ received: true, duplicate: true, eventId });
    }
    const outcome = await processEvent(type, asRecord(payload.data));
    await recordBillingEvent({ provider: PROVIDER, eventId, eventType: type, userId: outcome.userId, email: outcome.email });
    const { userId: _userId, email: _email, ...summary } = outcome;
    return json({ received: true, event: type, eventId, ...summary });
  } catch (err) {
    console.error('[paddle webhook] processing failed', type, eventId, err instanceof Error ? err.message : err);
    return json({ error: 'Webhook processing failed', eventId }, 500);
  }
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const rawBody = await req.text();
    return await handlePaddleWebhook(req, rawBody);
  } catch (err: unknown) {
    console.error('Webhook processing error:', err);
    return json({ error: 'Webhook processing error' }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
