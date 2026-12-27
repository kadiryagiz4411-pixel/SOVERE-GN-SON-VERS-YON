/**
 * POST /api/billing/webhook
 * Paddle Billing notifications → Supabase profiles.
 *
 * Any failure answers 5xx so Paddle retries; the event is recorded in
 * billing_events only after it was fully applied, and every step is safe to
 * repeat. Subscription events re-read the subscription from Paddle, so the
 * order in which notifications arrive does not matter. The database additionally refuses a subscription
 * snapshot older than the one it holds (Paddle updated_at, checked under the profile row lock), so
 * out-of-order or simultaneous deliveries cannot overwrite newer state.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import type { BillingPeriod, PlanTier } from '../_lib/billingTypes.js';
import {
  asRecord,
  fetchPaddleCustomer,
  fetchPaddleAdjustments,
  fetchPaddleCustomerEmail,
  fetchPaddleSubscription,
  fetchPaddleTransaction,
  paddleWebhookSecret,
  planFromMetadata,
  planFromPaddlePrice,
} from '../_lib/paddle.js';
import { unmarshalPaddleWebhook } from '../_lib/paddleWebhookVerify.js';
import {
  adminUser,
  applySubscriptionPlan,
  billingEventExists,
  findProfileByUserId,
  findUserIdByEmail,
  findUserIdByPaddleIds,
  grantSinglePassOnce,
  closePendingUpgrade,
  queuePendingUpgrade,
  recordBillingEvent,
  recordSubscriptionDetails,
  restorePaddlePurchase,
  revokePaddlePurchase,
  setSubscriptionStatus,
  updatePendingEmailForCustomer,
} from '../_lib/billingFulfill.js';
import { subscriptionGrantKey } from '../_lib/planCredits.js';
import { PAST_DUE_GRACE_DAYS } from '../_lib/subscriptionPolicy.js';
import { safeErrorMessage } from '../_lib/safeLog.js';
import {
  extractVerifiedPaddleMoney,
  recordVerifiedCancellationAnalytics,
  recordVerifiedPurchaseAnalytics,
  recordVerifiedSubscriptionStartedAnalytics,
} from '../_lib/ga4Measurement.js';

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
      // An unconfirmed account is not granted; the purchase stays queued until confirmation.
      if ((!email || !user.email || email === user.email) && user.emailConfirmed) {
        const profile = await findProfileByUserId(user.id);
        return { userId: profile?.userId || user.id, email: email || user.email };
      }
      if (!email) email = user.email;
    }
  }

  const linkedId = await findUserIdByPaddleIds(opts.subscriptionId, opts.customerId);
  if (linkedId) {
    const linked = await adminUser(linkedId);
    if (!email) email = linked?.email || '';
    if (linked?.emailConfirmed) {
      const profile = await findProfileByUserId(linkedId);
      return { userId: profile?.userId || linkedId, email };
    }
  }

  if (!email && opts.customerId) email = await fetchPaddleCustomerEmail(opts.customerId);
  if (!email) throw new FulfillmentError('buyer could not be resolved');
  const userId = await findUserIdByEmail(email);
  if (!userId) return { userId: null, email };
  const matched = await adminUser(userId);
  if (!matched?.emailConfirmed) return { userId: null, email };
  const profile = await findProfileByUserId(userId);
  return { userId: profile?.userId || userId, email };
}

/** price id, product id and scheduled change of the subscription, copied to the profile (migration S13; best effort). */
async function mirrorDetails(
  userId: string,
  subscriptionId: string,
  version: string,
  sub: Record<string, unknown>,
  priceId: string,
): Promise<void> {
  const items = Array.isArray(sub.items) ? sub.items : [];
  const first = asRecord(items[0]);
  const price = asRecord(first.price);
  const scheduled = asRecord(sub.scheduled_change);
  const action = String(scheduled.action || '').trim().toLowerCase();
  await recordSubscriptionDetails({
    userId,
    subscriptionId,
    version,
    priceId: priceId || null,
    productId: String(price.product_id || asRecord(first.product).id || '') || null,
    scheduledAction: action || null,
    // A resume is dated by resumes_at, a cancel or pause by effective_at.
    scheduledAt: action ? String(scheduled.effective_at || scheduled.resumes_at || '') || null : null,
  });
}

async function syncSubscription(
  subscriptionId: string,
  context?: { eventType?: string; eventId?: string; transactionData?: Record<string, unknown> },
): Promise<Outcome> {
  const sub = await fetchPaddleSubscription(subscriptionId);
  if (!sub) throw new FulfillmentError('subscription not found in Paddle');

  const status = String(sub.status || '').toLowerCase();
  const custom = asRecord(sub.custom_data);
  const customerId = String(sub.customer_id || '') || null;
  // Paddle bumps updated_at on every change; it orders snapshots of the same subscription.
  const version = String(sub.updated_at || '').trim();
  if (!version) throw new FulfillmentError('subscription updated_at is missing');
  // A scheduled cancellation keeps status "active" until Paddle itself reports "canceled".
  const scheduledChange = String(asRecord(sub.scheduled_change).action || '').toLowerCase();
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
      const queued = await queuePendingUpgrade({
        email: buyer.email,
        plan: tier,
        saleId: subscriptionId,
        provider: PROVIDER,
        period,
        periodStart,
        status,
        customerId,
        version,
      });
      return {
        action: queued === 'stale' ? 'stale_ignored' : 'pending_upgrade',
        subscriptionStatus: status,
        email: buyer.email,
      };
    }
    const applied = await applySubscriptionPlan({
      userId: buyer.userId,
      plan: tier,
      period,
      status,
      customerId,
      subscriptionId,
      periodStart,
      version,
    });
    if (!applied.applied) {
      return {
        action: applied.reason === 'refunded' ? 'refunded_period_ignored' : 'stale_ignored',
        subscriptionStatus: status,
        ...buyer,
      };
    }
    await mirrorDetails(buyer.userId, subscriptionId, version, sub, priceId);
    if (applied.paused) {
      // The user paused the account in the app; Paddle's active state does not lift that.
      return { action: 'local_pause_preserved', subscriptionStatus: 'paused', ...buyer };
    }
    if (context?.eventType === 'subscription.created') {
      const money = extractVerifiedPaddleMoney(sub, tier, period);
      await recordVerifiedSubscriptionStartedAnalytics({
        subscriptionId,
        userId: buyer.userId,
        planTier: tier,
        period,
        amountCents: money.amountCents,
        currency: money.currency,
      });
    } else if (
      context?.eventType === 'transaction.completed'
      && context.transactionData
      && status === 'active'
    ) {
      // Emit subscription purchase strictly on the canonical finalized `transaction.completed`
      // event (not both `transaction.paid` and `transaction.completed`), after verified
      // entitlement application (`applied.applied && !applied.paused`). This prevents both
      // duplicate purchase events across `paid`/`completed` AND event loss when
      // `subscription.created` arrives before `transaction.completed`.
      const txnId = String(context.transactionData.id || subscriptionId);
      const money = extractVerifiedPaddleMoney(context.transactionData, tier, period);
      await recordVerifiedPurchaseAnalytics({
        transactionId: txnId,
        eventId: context.eventId || txnId,
        userId: buyer.userId,
        planTier: tier,
        period,
        amountCents: money.amountCents,
        currency: money.currency,
        isSubscription: false,
      });
    }
    return {
      action: 'subscription_applied',
      subscriptionStatus: status,
      ...(scheduledChange ? { scheduledChange } : {}),
      ...buyer,
    };
  }

  if (status === 'past_due' || status === 'paused' || status === 'canceled') {
    if (!buyer.userId) {
      await closePendingUpgrade(subscriptionId, version);
      return { action: 'pending_upgrade_closed', subscriptionStatus: status, email: buyer.email };
    }
    const result = await setSubscriptionStatus({
      userId: buyer.userId,
      status,
      subscriptionId,
      version,
      agency: tier === 'B2B_ENTERPRISE',
    });
    if (result === 'updated') {
      await mirrorDetails(buyer.userId, subscriptionId, version, sub, priceId);
      if (status === 'canceled') {
        await recordVerifiedCancellationAnalytics({
          subscriptionId,
          eventId: context?.eventId || version,
          userId: buyer.userId,
          planTier: tier ?? null,
        });
      }
    }
    // past_due starts the 7-day grace period; the database stamps profiles.past_due_since (once, never extended by a
    // repeated event) and access continues until then. A paid period (status active) clears it.
    return {
      action: result,
      subscriptionStatus: status,
      ...(status === 'past_due' ? { pastDueGraceDays: PAST_DUE_GRACE_DAYS } : {}),
      ...buyer,
    };
  }

  throw new FulfillmentError(`unknown subscription status "${status}"`);
}
async function fulfillTransaction(data: Record<string, unknown>, eventType?: string, eventId?: string): Promise<Outcome> {
  const status = String(data.status || '').toLowerCase();
  if (status !== 'paid' && status !== 'completed') return { ignored: 'transaction_not_paid', transactionStatus: status };

  const subscriptionId = String(data.subscription_id || '');
  if (subscriptionId) return syncSubscription(subscriptionId, { eventType, eventId, transactionData: data });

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
  const passCustomerId = String(data.customer_id || '') || null;
  const buyer = await resolveBuyer({ custom, customerId: passCustomerId });
  const result = await grantSinglePassOnce({ provider: PROVIDER, transactionId, customerId: passCustomerId, ...buyer });
  if (result === 'granted') {
    const money = extractVerifiedPaddleMoney(data, 'single_pass', 'once');
    await recordVerifiedPurchaseAnalytics({
      transactionId,
      eventId: eventId || transactionId,
      userId: buyer.userId,
      planTier: 'single_pass',
      period: 'once',
      amountCents: money.amountCents,
      currency: money.currency,
      isSubscription: false,
    });
  }
  return { action: `single_pass_${result}`, transactionId, ...buyer };
}

function sameInstant(a: string, b: string): boolean {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : a === b;
}

/**
 * Paddle adjustments (refunds, chargebacks). Only adjustments that moved money take access away:
 *   refund            approved, type "full"   -> revoke what that transaction bought
 *   chargeback        approved                -> revoke what that transaction bought
 *   chargeback_reverse approved               -> lift the revocation of that billing period
 * Everything else is acknowledged and ignored: pending_approval / rejected / reversed adjustments,
 * partial refunds, credits, chargeback warnings (no money has moved). Revocation closes the access of
 * that one purchase (the current subscription period, or one Single Pass credit); credits already
 * granted by earlier periods or other purchases are never clawed back.
 */
async function handleAdjustment(data: Record<string, unknown>): Promise<Outcome> {
  const action = String(data.action || '').toLowerCase();
  const status = String(data.status || '').toLowerCase();
  const type = String(data.type || '').toLowerCase();
  const transactionId = String(data.transaction_id || '');

  if (action !== 'refund' && action !== 'chargeback' && action !== 'chargeback_reverse') {
    return { ignored: 'adjustment_not_a_reversal', adjustmentAction: action };
  }
  if (status !== 'approved') return { ignored: 'adjustment_not_approved', adjustmentAction: action, adjustmentStatus: status };
  if (action === 'refund' && type !== 'full') return { ignored: 'partial_refund_keeps_access', adjustmentType: type };
  if (!transactionId) throw new FulfillmentError('adjustment transaction id missing');

  const txn = await fetchPaddleTransaction(transactionId);
  if (!txn) throw new FulfillmentError('adjusted transaction could not be read from Paddle');
  if (action === 'chargeback') {
    // Events can arrive out of order: a chargeback that Paddle has meanwhile reversed must not take access away.
    const history = await fetchPaddleAdjustments(transactionId);
    const reversed = history.some((item) => String(item.action || '').toLowerCase() === 'chargeback_reverse'
      && String(item.status || '').toLowerCase() === 'approved');
    if (reversed) return { ignored: 'chargeback_already_reversed', transactionId };
  }
  const subscriptionId = String(txn.subscription_id || data.subscription_id || '');
  const customerId = String(txn.customer_id || data.customer_id || '') || null;

  if (!subscriptionId) {
    // One-time purchase: only the Single Pass grants anything.
    const custom = asRecord(txn.custom_data);
    const priceId = firstItemPriceId(txn);
    const tier = priceId ? (planFromPaddlePrice(priceId)?.tier || null) : (customPlan(custom)?.tier || null);
    if (tier !== 'single_pass') return { ignored: 'adjusted_transaction_grants_nothing' };
    if (action === 'chargeback_reverse') return { ignored: 'single_pass_reversal_not_restored' };
    const buyer = await resolveBuyer({ custom, customerId }).catch(() => ({ userId: null, email: '' }));
    const result = await revokePaddlePurchase({
      kind: 'single_pass',
      transactionId,
      userId: buyer.userId,
    });
    return { action: `single_pass_${result}`, transactionId, ...buyer };
  }

  const sub = await fetchPaddleSubscription(subscriptionId);
  if (!sub) throw new FulfillmentError('subscription of the adjusted transaction not found in Paddle');
  const custom = asRecord(sub.custom_data);
  const priceId = firstItemPriceId(sub);
  const fromPrice = planFromPaddlePrice(priceId);
  const tier: PlanTier | null = priceId ? (fromPrice?.tier || null) : (customPlan(custom)?.tier || null);
  if (!tier || tier === 'single_pass') throw new FulfillmentError('subscription price is not mapped to a plan');

  const txnPeriodStart = String(asRecord(txn.billing_period).starts_at || '').trim();
  if (!txnPeriodStart) return { ignored: 'adjusted_transaction_without_billing_period' };
  const period = subscriptionPeriod(sub, fromPrice?.period || null);
  const grantKey = subscriptionGrantKey({ subscriptionId, periodStart: txnPeriodStart, plan: tier, period });
  const currentStart = subscriptionPeriodStart(sub);
  const buyer = await resolveBuyer({ custom, subscriptionId, customerId });

  if (action === 'chargeback_reverse') {
    await restorePaddlePurchase(grantKey);
    // Re-read the subscription so the restored period is applied again when it is the current one.
    const synced = await syncSubscription(subscriptionId);
    return { ...synced, action: 'chargeback_reversed', syncAction: synced.action };
  }

  const result = await revokePaddlePurchase({
    kind: 'subscription',
    transactionId,
    subscriptionId,
    grantKey,
    currentPeriod: Boolean(currentStart) && sameInstant(txnPeriodStart, currentStart),
    agency: tier === 'B2B_ENTERPRISE',
    userId: buyer.userId,
  });
  return { action: `purchase_${result}`, transactionId, subscriptionId, ...buyer };
}

/**
 * customer.created / customer.updated. The customer is re-read from Paddle so the order of events does
 * not matter. It only keeps the email of not-yet-claimed guest purchases of that customer consistent.
 * It never writes profiles, never changes the Auth email and never links an account by a Paddle email.
 */
async function handleCustomer(data: Record<string, unknown>): Promise<Outcome> {
  const customerId = String(data.id || '');
  if (!customerId) throw new FulfillmentError('customer id missing');
  const customer = await fetchPaddleCustomer(customerId);
  if (!customer) return { ignored: 'customer_not_found' };
  if (String(customer.status || '').toLowerCase() === 'archived') return { ignored: 'customer_archived' };
  const email = String(customer.email || '').trim().toLowerCase();
  if (!email) return { ignored: 'customer_without_email' };
  const updated = await updatePendingEmailForCustomer(customerId, email);
  return { action: 'customer_noted', pendingPurchasesUpdated: updated };
}
async function processEvent(type: string, data: Record<string, unknown>, eventId?: string): Promise<Outcome> {
  if (type.startsWith('subscription.')) {
    const subscriptionId = String(data.id || '');
    if (!subscriptionId) throw new FulfillmentError('subscription id missing');
    return syncSubscription(subscriptionId, { eventType: type, eventId });
  }
  if (type === 'transaction.paid' || type === 'transaction.completed') return fulfillTransaction(data, type, eventId);
  if (type === 'adjustment.created' || type === 'adjustment.updated') return handleAdjustment(data);
  if (type === 'customer.created' || type === 'customer.updated') return handleCustomer(data);
  if (type === 'transaction.payment_failed') {
    const subscriptionId = String(data.subscription_id || '');
    return subscriptionId ? syncSubscription(subscriptionId, { eventType: type, eventId }) : { ignored: 'checkout_payment_failed' };
  }
  // Verified but not one of ours: acknowledge so Paddle stops retrying, and write nothing at all.
  return { ignored: type, unsupportedEvent: true };
}

async function handlePaddleWebhook(req: Request, rawBody: string): Promise<Response> {
  const secret = paddleWebhookSecret();
  const signature = req.headers.get('paddle-signature') || '';
  // Verified by the official SDK (paddle.webhooks.unmarshal) over the RAW text, before anything is parsed or processed.
  // The signing secret is PADDLE_WEBHOOK_SECRET; the API key is not an input.
  if (!secret || !signature) return json({ error: 'Unauthorized' }, 401);
  const verified = await unmarshalPaddleWebhook(rawBody, secret, signature);
  if ('reason' in verified) {
    return verified.reason === 'invalid_json' ? json({ error: 'Invalid JSON' }, 400) : json({ error: 'Unauthorized' }, 401);
  }
  const payload = verified.payload;

  const type = verified.eventType;
  const eventId = verified.eventId;
  if (!type || !eventId) return json({ error: 'Missing event_type or event_id' }, 400);

  try {
    if (await billingEventExists(PROVIDER, eventId)) {
      return json({ received: true, duplicate: true, eventId });
    }
    const outcome = await processEvent(type, asRecord(payload.data), eventId);
    const { userId: _userId, email: _email, unsupportedEvent, ...summary } = outcome;
    if (unsupportedEvent) return json({ received: true, event: type, eventId, ...summary });
    await recordBillingEvent({ provider: PROVIDER, eventId, eventType: type, userId: outcome.userId, email: outcome.email });
    return json({ received: true, event: type, eventId, ...summary });
  } catch (err) {
    console.error('[paddle webhook] processing failed', type, eventId, safeErrorMessage(err));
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
    console.error('Webhook processing error:', safeErrorMessage(err));
    return json({ error: 'Webhook processing error' }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
