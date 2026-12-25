/**
 * Strict validation for POST /api/billing/checkout.
 *
 * Every value is validated BEFORE a Paddle transaction is created. Nothing is
 * defaulted: an unknown plan, an unknown billing cycle, a cycle that does not
 * fit the plan, or missing policy acceptance is rejected with a message the
 * handler returns as HTTP 400.
 *
 * Consent note: the server receives explicit boolean fields and a consent text
 * version from the checkout dialog. That is a client-attested record. It
 * proves the request carried the acceptance fields, not that a particular
 * person ticked the boxes, and it is recorded as such.
 */

/** Identifies the wording of the Terms + Refund Policy checkout dialog. */
export const CHECKOUT_CONSENT_VERSION = 'checkout-consent-2026-12-25';

export type CheckoutPlan = 'standard' | 'pro' | 'elite' | 'enterprise' | 'single_pass';
export type CheckoutCycle = 'monthly' | 'yearly' | 'once';

const PLAN_ALIASES: Record<string, CheckoutPlan> = {
  standard: 'standard',
  starter: 'standard',
  pro: 'pro',
  elite: 'elite',
  enterprise: 'enterprise',
  agency: 'enterprise',
  b2b: 'enterprise',
  b2b_enterprise: 'enterprise',
  single_pass: 'single_pass',
  'single-pass': 'single_pass',
  singlepass: 'single_pass',
};

const CYCLE_ALIASES: Record<string, CheckoutCycle> = {
  monthly: 'monthly',
  month: 'monthly',
  yearly: 'yearly',
  annual: 'yearly',
  year: 'yearly',
  once: 'once',
  one_time: 'once',
};

export interface CheckoutConsentInput {
  termsAccepted?: unknown;
  refundPolicyAccepted?: unknown;
  version?: unknown;
}

export interface ValidatedCheckoutRequest {
  planId: CheckoutPlan;
  billingCycle: CheckoutCycle;
  /** Server-side acceptance record, stored on the Paddle transaction. */
  consentCustomData: Record<string, string>;
}

/** `value` is set when ok is true; `error` and `field` are set when ok is false. */
export interface CheckoutValidation {
  ok: boolean;
  value?: ValidatedCheckoutRequest;
  error?: string;
  field?: 'planId' | 'billingCycle' | 'consent';
}

function normalize(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function validateCheckoutRequest(
  body: { planId?: unknown; billingCycle?: unknown; consent?: unknown },
  now: Date = new Date(),
): CheckoutValidation {
  const rawPlan = normalize(body.planId);
  if (!rawPlan) return { ok: false, field: 'planId', error: 'planId is required.' };
  const planId = Object.prototype.hasOwnProperty.call(PLAN_ALIASES, rawPlan) ? PLAN_ALIASES[rawPlan] : undefined;
  if (!planId) return { ok: false, field: 'planId', error: 'Unknown planId.' };

  const rawCycle = normalize(body.billingCycle);
  let billingCycle: CheckoutCycle;
  if (planId === 'single_pass') {
    // The one-time pass has exactly one valid cycle; an omitted cycle means that one.
    if (rawCycle) {
      const parsed = Object.prototype.hasOwnProperty.call(CYCLE_ALIASES, rawCycle) ? CYCLE_ALIASES[rawCycle] : undefined;
      if (parsed !== 'once') return { ok: false, field: 'billingCycle', error: 'single_pass is a one-time purchase (billingCycle "once").' };
    }
    billingCycle = 'once';
  } else {
    if (!rawCycle) return { ok: false, field: 'billingCycle', error: 'billingCycle is required.' };
    const parsed = Object.prototype.hasOwnProperty.call(CYCLE_ALIASES, rawCycle) ? CYCLE_ALIASES[rawCycle] : undefined;
    if (!parsed) return { ok: false, field: 'billingCycle', error: 'Unknown billingCycle.' };
    if (parsed === 'once') return { ok: false, field: 'billingCycle', error: 'Subscription plans must be monthly or yearly.' };
    billingCycle = parsed;
  }

  const consent = body.consent && typeof body.consent === 'object' && !Array.isArray(body.consent)
    ? body.consent as CheckoutConsentInput
    : null;
  if (!consent) {
    return { ok: false, field: 'consent', error: 'Acceptance of the Terms of Service and Refund Policy is required.' };
  }
  if (consent.termsAccepted !== true) {
    return { ok: false, field: 'consent', error: 'Acceptance of the Terms of Service is required.' };
  }
  if (consent.refundPolicyAccepted !== true) {
    return { ok: false, field: 'consent', error: 'Acceptance of the Refund Policy is required.' };
  }
  if (consent.version !== CHECKOUT_CONSENT_VERSION) {
    return { ok: false, field: 'consent', error: 'Consent version is missing or outdated. Reload the page and accept the current policies.' };
  }

  return {
    ok: true,
    value: {
      planId,
      billingCycle,
      consentCustomData: {
        consent_terms: 'accepted',
        consent_refund: 'accepted',
        consent_version: CHECKOUT_CONSENT_VERSION,
        consent_recorded_at: now.toISOString(),
        consent_source: 'checkout_dialog_client_attested',
      },
    },
  };
}
