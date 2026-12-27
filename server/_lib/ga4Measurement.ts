/**
 * Server-side verified billing analytics (GA4 Measurement Protocol + first-party growth ledger).
 *
 * Security & accuracy invariants:
 * - Called ONLY from verified Paddle webhook handlers after signature verification,
 *   idempotency checks, and confirmed DB fulfillment.
 * - Never emits purchase events from browser redirects, failed payments, or duplicates.
 * - Never sends email, name, or raw PII to GA4 (uses SHA-256 opaque client_id).
 * - Best-effort only: analytics failure never turns a fulfilled Paddle webhook into a 500 retry.
 */
import { createHash } from 'node:crypto';
import { firstEnv } from './env.js';
import { planAmountCents } from './money.js';
import { safeErrorMessage } from './safeLog.js';
import type { BillingPeriod, PlanTier } from './billingTypes.js';
import { growthStoreKind, saveEvent } from '../growth/_lib/store.js';
import { GROWTH_EVENT_SCHEMA_VERSION } from '../../src/lib/growth/events.js';

export interface VerifiedPurchaseAnalyticsInput {
  transactionId: string;
  eventId: string;
  userId?: string | null;
  planTier: PlanTier;
  period: BillingPeriod;
  amountCents?: number | null;
  currency?: string | null;
  isSubscription: boolean;
}

export interface VerifiedCancellationAnalyticsInput {
  subscriptionId: string;
  eventId: string;
  userId?: string | null;
  planTier?: PlanTier | null;
}

const VALID_CURRENCY_RE = /^[A-Z]{3}$/;
const MAX_RECORDED_PURCHASE_TXNS = 500;
const recordedPurchaseTxns = new Set<string>();

export function resetGa4MeasurementDedupForTests(): void {
  recordedPurchaseTxns.clear();
}

function rememberPurchaseTxn(transactionId: string): boolean {
  if (recordedPurchaseTxns.has(transactionId)) return false;
  if (recordedPurchaseTxns.size >= MAX_RECORDED_PURCHASE_TXNS) {
    const oldest = recordedPurchaseTxns.values().next().value;
    if (oldest) recordedPurchaseTxns.delete(oldest);
  }
  recordedPurchaseTxns.add(transactionId);
  return true;
}

export function ga4MeasurementConfig(): { measurementId: string; apiSecret: string } | null {
  const apiSecret = firstEnv('GA4_API_SECRET').trim();
  const measurementId = firstEnv('GA4_MEASUREMENT_ID').trim() || 'G-FBS4JZCR68';
  if (!apiSecret || !/^G-[A-Z0-9]+$/i.test(measurementId)) {
    return null;
  }
  return { measurementId, apiSecret };
}

export function opaqueAnalyticsClientId(seed: string): string {
  const digest = createHash('sha256').update(`sovereign-ga4:${seed}`).digest('hex');
  return `${parseInt(digest.slice(0, 8), 16)}.${parseInt(digest.slice(8, 16), 16)}`;
}

/** Deterministic UUIDv4-shaped event id for idempotent growth_events storage. */
export function deterministicBillingEventUuid(namespace: string, uniqueKey: string): string {
  const hex = createHash('sha256').update(`sovereign-growth:${namespace}:${uniqueKey}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function canonicalPlanSlug(tier: PlanTier | null | undefined): string {
  if (!tier) return 'unknown';
  if (tier === 'B2B_ENTERPRISE') return 'enterprise';
  return tier;
}

/**
 * Extract verified minor-unit total & ISO currency from a Paddle transaction or subscription object.
 * Falls back to canonical USD plan catalog amount when Paddle omits totals on a subscription event.
 */
export function extractVerifiedPaddleMoney(
  entity: Record<string, unknown> | null | undefined,
  planTier: PlanTier,
  period: BillingPeriod,
): { amountCents: number; currency: string } {
  const rawCurrency = String(entity?.currency_code || '').trim().toUpperCase();
  const currency = VALID_CURRENCY_RE.test(rawCurrency) ? rawCurrency : 'USD';

  const details = entity?.details && typeof entity.details === 'object' ? (entity.details as Record<string, unknown>) : null;
  const totals = details?.totals && typeof details.totals === 'object' ? (details.totals as Record<string, unknown>) : null;
  const rawTotal = totals?.grand_total ?? totals?.total ?? totals?.subtotal;
  const parsedMinor = rawTotal !== undefined && rawTotal !== null ? Number(String(rawTotal).trim()) : Number.NaN;
  if (Number.isFinite(parsedMinor) && parsedMinor > 0) {
    return { amountCents: Math.round(parsedMinor), currency };
  }

  const fallbackPlan = canonicalPlanSlug(planTier);
  const fallbackCycle = period === 'yearly' ? 'yearly' : period === 'once' ? 'once' : 'monthly';
  const fallbackCents = planAmountCents(fallbackPlan, fallbackCycle) ?? 0;
  return { amountCents: fallbackCents, currency: 'USD' };
}

async function postGa4MeasurementEvents(
  clientId: string,
  events: Array<{ name: string; params: Record<string, unknown> }>,
): Promise<{ sent: boolean; reason?: string }> {
  const cfg = ga4MeasurementConfig();
  if (!cfg) return { sent: false, reason: 'not_configured' };

  const endpoint = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(cfg.measurementId)}&api_secret=${encodeURIComponent(cfg.apiSecret)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        non_personalized_ads: false,
        events,
      }),
      signal: controller.signal,
    });
    return { sent: res.ok, reason: res.ok ? undefined : `http_${res.status}` };
  } catch (err) {
    console.warn('[ga4-mp] delivery failed (non-fatal)', safeErrorMessage(err));
    return { sent: false, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

export async function recordVerifiedPurchaseAnalytics(
  input: VerifiedPurchaseAnalyticsInput,
): Promise<{ ga4Sent: boolean; growthRecorded: boolean }> {
  const plan = canonicalPlanSlug(input.planTier);
  const currency = VALID_CURRENCY_RE.test(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : 'USD';
  const amountCents = typeof input.amountCents === 'number' && Number.isFinite(input.amountCents) && input.amountCents > 0
    ? Math.round(input.amountCents)
    : (planAmountCents(plan, input.period) ?? 0);
  const value = Math.round(amountCents) / 100;

  let growthRecorded = false;
  let alreadyRecordedTransaction = false;
  try {
    if (growthStoreKind() !== 'unconfigured') {
      const outcome = await saveEvent(
        {
          schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
          eventId: deterministicBillingEventUuid('checkout_completed', input.transactionId),
          name: 'checkout_completed',
          occurredAt: new Date().toISOString(),
          anonymousId: null,
          props: {
            plan,
            cycle: input.period,
            currency,
            value,
          },
        },
        input.userId || null,
      );
      growthRecorded = outcome === 'created';
      alreadyRecordedTransaction = outcome === 'duplicate';
    }
  } catch (err) {
    console.warn('[billing-analytics] growth_events write failed (non-fatal)', safeErrorMessage(err));
  }

  if (alreadyRecordedTransaction) {
    return { ga4Sent: false, growthRecorded: false };
  }
  if (!rememberPurchaseTxn(input.transactionId)) {
    return { ga4Sent: false, growthRecorded };
  }

  const clientId = opaqueAnalyticsClientId(input.userId || input.transactionId);
  const commonParams: Record<string, unknown> = {
    transaction_id: input.transactionId,
    value,
    currency,
    plan_id: plan,
    billing_cycle: input.period,
    items: [
      {
        item_id: `${plan}_${input.period}`,
        item_name: `Sovereign ${plan}`,
        price: value,
        quantity: 1,
      },
    ],
  };

  const events: Array<{ name: string; params: Record<string, unknown> }> = [
    // Standard GA4 Ecommerce event (also matches GTM conversion rule `eventName == "purchase"`)
    { name: 'purchase', params: commonParams },
    // Explicit journey event requested in Sovereign's canonical schema
    { name: 'purchase_completed', params: commonParams },
  ];
  if (input.isSubscription) {
    events.push({
      name: 'subscription_started',
      params: {
        transaction_id: input.transactionId,
        value,
        currency,
        plan_id: plan,
        billing_cycle: input.period,
      },
    });
  }

  const ga4 = await postGa4MeasurementEvents(clientId, events);
  return { ga4Sent: ga4.sent, growthRecorded };
}

export async function recordVerifiedSubscriptionStartedAnalytics(input: {
  subscriptionId: string;
  userId?: string | null;
  planTier: PlanTier;
  period: BillingPeriod;
  amountCents?: number | null;
  currency?: string | null;
}): Promise<{ ga4Sent: boolean }> {
  const plan = canonicalPlanSlug(input.planTier);
  const currency = VALID_CURRENCY_RE.test(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : 'USD';
  const amountCents = typeof input.amountCents === 'number' && Number.isFinite(input.amountCents) && input.amountCents > 0
    ? Math.round(input.amountCents)
    : (planAmountCents(plan, input.period) ?? 0);
  const value = Math.round(amountCents) / 100;
  const clientId = opaqueAnalyticsClientId(input.userId || input.subscriptionId);
  const ga4 = await postGa4MeasurementEvents(clientId, [
    {
      name: 'subscription_started',
      params: {
        transaction_id: input.subscriptionId,
        plan_id: plan,
        billing_cycle: input.period,
        value,
        currency,
      },
    },
  ]);
  return { ga4Sent: ga4.sent };
}

export async function recordVerifiedCancellationAnalytics(
  input: VerifiedCancellationAnalyticsInput,
): Promise<{ ga4Sent: boolean; growthRecorded: boolean }> {
  const plan = canonicalPlanSlug(input.planTier);
  let growthRecorded = false;
  try {
    if (growthStoreKind() !== 'unconfigured') {
      const outcome = await saveEvent(
        {
          schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
          eventId: deterministicBillingEventUuid('subscription_cancelled', `${input.subscriptionId}:${input.eventId}`),
          name: 'subscription_cancelled',
          occurredAt: new Date().toISOString(),
          anonymousId: null,
          props: { plan },
        },
        input.userId || null,
      );
      growthRecorded = outcome === 'created';
    }
  } catch (err) {
    console.warn('[billing-analytics] cancellation growth_events write failed (non-fatal)', safeErrorMessage(err));
  }

  const clientId = opaqueAnalyticsClientId(input.userId || input.subscriptionId);
  const ga4 = await postGa4MeasurementEvents(clientId, [
    {
      name: 'subscription_cancelled',
      params: { plan_id: plan },
    },
  ]);
  return { ga4Sent: ga4.sent, growthRecorded };
}
