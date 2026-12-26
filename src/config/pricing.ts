/**
 * Sovereign Pricing Configuration — v4
 * Single source of truth for pricing tiers and feature lists.
 * Checkout is minted via POST /api/billing/checkout.
 */

import { createCheckout, type CheckoutPlanId } from "./plans";
import { COST_PER_ACTION } from "@/lib/credits";
import { getBillingFallbackUrl, sanitizeCheckoutUrl } from "@/lib/checkout";
import {
  ANNUAL_DISCOUNT_PERCENT,
  PLAN_PRICES_CENTS,
  PLAN_PRICES_USD,
  SINGLE_PASS_USD,
  annualPerMonthUsd,
  annualSavingsPercent,
  formatUsd as formatUsdFromMoney,
} from "./money";
export { ANNUAL_DISCOUNT_PERCENT, PLAN_PRICES_USD, SINGLE_PASS_USD, formatUsdFromMoney as formatMoney };

const CHECKOUT_PLACEHOLDER = getBillingFallbackUrl();

/**
 * Monthly credit allowances per plan. Mirrors server/_lib/planCredits.ts and the
 * profile credit limits; display only, real allocation is enforced server side.
 */
export const PLAN_MONTHLY_CREDITS = {
  standard: 500,
  pro: 2500,
  elite: 5000,
  enterprise: 10000,
} as const;

export const CREDITS_PER_ACTION = COST_PER_ACTION;

export function formatCredits(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Honest credit rules. What is charged comes from server/_lib/aiPolicy.ts (proposal, cv: 20 credits; every other operation
 * is 0). The allocation rules match reset_monthly_credits_if_due.
 */
export const CREDIT_RULES_NOTE =
  "Credits pay for generation: writing a proposal or cover letter, generating a CV and optimizing a CV each use 20 credits. The first proposal and first CV of every account are free, and a generation that fails is not charged. Job match analysis, proposal refinement, follow-up drafts, interview practice and Enterprise / Agency document analysis do not use credits. Credits are allocated when the monthly credit cycle is processed. On monthly billing, unused credits expire at renewal and do not roll over. On annual billing, one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up. Pausing your account in the app stops generation that uses credits (and, for Enterprise / Agency, document analysis) and keeps your credits; it does not stop billing. To stop future charges, cancel your subscription in the billing portal.";

/**
 * Usage-allowance disclosure required where access is credit-based (Paddle MSA 9.2 and
 * 11.1(xix)): what credits are, what happens when they are used up, no cash value.
 * Mirrors Terms of Service section 5.
 */
export const CREDIT_TERMS_NOTE =
  "Credits are a usage allowance for Sovereign only: they have no cash value, cannot be redeemed for money or transferred, and are not sold separately. When credits run out, generation pauses until your next allocation, an upgrade, or a Single Pass. You are never charged for usage beyond the plan or pass you bought.";

/**
 * Tax and currency disclosure. The Paddle prices use tax mode "location": depending on where the
 * customer is, tax is either already inside the listed price or added on top. Paddle shows the exact
 * total, including tax, in the checkout before anything is charged.
 */
export const TAX_NOTE =
  "Prices are in US dollars. Depending on your location, applicable taxes are either included in the price or added at checkout. Paddle shows your exact total, including tax, before you pay.";

/**
 * Names shown on the public pricing page (cards, buttons, "Includes all features from…" lines and the prerendered
 * page). They are the same names as the Paddle products (Standard, Pro, Elite), so checkout, receipts and the pricing
 * page agree. Plan ids, entitlements, prices and Paddle Price IDs are not touched by this map.
 */
const PRICING_DISPLAY_NAME: Record<string, string> = {
  standard: "Standard",
  pro: "Pro",
  elite: "Elite",
};

export function pricingDisplayName(tier: { id: string; name: string }): string {
  return PRICING_DISPLAY_NAME[tier.id] ?? tier.name;
}

// ─── Core interface (v4 canonical schema) ─────────────────────────────────────

export interface PricingTier {
  /** Stable identifier used in routing, gates, and DB plan_type mapping */
  id: string;
  name: string;
  description: string;
  priceMonthly: number;
  /** Per-month price when billed annually */
  priceAnnual: number;
  /** Total charge per year when on annual plan */
  annualTotal: number;
  discountPercentage: number;
  badge?: string;
  isPopular?: boolean;
  isEnterprise?: boolean;
  /** True for non-recurring one-time products (Single Pass) */
  isOneTime?: boolean;
  /** Plain-string feature list; items starting with "Includes ALL" or all-caps
   *  are automatically highlighted in the PricingCard UI. */
  features: string[];
  checkoutUrls: {
    monthly?: string;
    annual?: string;
    oneTime?: string;
  };
}

/** Canonical typed tier alias for pricing page configuration. */
export type Tier = PricingTier;

// ─── PRICING_TIERS — canonical array ─────────────────────────────────────────

export const PRICING_TIERS: PricingTier[] = [
  {
    id: "single_pass",
    name: "Single Pass",
    description: "One-time purchase for a single AI-powered generation. No subscription, no renewal.",
    priceMonthly: PLAN_PRICES_USD.single_pass.oneTime,
    priceAnnual: PLAN_PRICES_USD.single_pass.oneTime,
    annualTotal: PLAN_PRICES_USD.single_pass.oneTime,
    discountPercentage: 0,
    isOneTime: true,
    features: [
      "Covers one AI-powered generation (for example one tailored resume optimization)",
      "One-time payment, no subscription and no automatic renewal",
      "Instant PDF export of your result",
    ],
    checkoutUrls: {
      oneTime: CHECKOUT_PLACEHOLDER,
    },
  },

  {
    id: "standard",
    name: "Standard",
    description: "Essential tailoring for active job seekers.",
    priceMonthly: PLAN_PRICES_USD.standard.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.standard.annual),
    annualTotal: PLAN_PRICES_USD.standard.annual,
    discountPercentage: annualSavingsPercent('standard'),
    features: [
      `${formatCredits(PLAN_MONTHLY_CREDITS.standard)} credits per month (${CREDITS_PER_ACTION} credits per generation)`,
      "AI CV optimization and cover letter or proposal generation",
      "Job match analysis of your CV against a job description: no credits. This plan includes daily job-analysis access subject to service fair-use controls; availability may vary",
      "CV builder with PDF and DOCX export",
    ],
    checkoutUrls: {
      monthly: CHECKOUT_PLACEHOLDER,
      annual: CHECKOUT_PLACEHOLDER,
    },
  },

  {
    id: "pro",
    name: "Pro",
    description: "More credits and no plan-based daily restriction on job match analysis.",
    priceMonthly: PLAN_PRICES_USD.pro.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.pro.annual),
    annualTotal: PLAN_PRICES_USD.pro.annual,
    discountPercentage: annualSavingsPercent('pro'),
    badge: "Pro",
    isPopular: true,
    features: [
      "Includes all features from the Standard plan",
      `${formatCredits(PLAN_MONTHLY_CREDITS.pro)} credits per month (${CREDITS_PER_ACTION} credits per generation)`,
      "Job match analysis without the daily restriction of the Standard plan (no credits)",
    ],
    checkoutUrls: {
      monthly: CHECKOUT_PLACEHOLDER,
      annual: CHECKOUT_PLACEHOLDER,
    },
  },

  {
    id: "elite",
    name: "Elite",
    description: "Pitches, interviews and multi job proposals.",
    priceMonthly: PLAN_PRICES_USD.elite.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.elite.annual),
    annualTotal: PLAN_PRICES_USD.elite.annual,
    discountPercentage: annualSavingsPercent('elite'),
    badge: "Strategy Mode",
    features: [
      "Includes all features from the Pro plan",
      `${formatCredits(PLAN_MONTHLY_CREDITS.elite)} credits per month (${CREDITS_PER_ACTION} credits per generation)`,
      "Multi-job proposal workspace: compare job postings from one file with your profile and generate a proposal for the ones you choose (20 credits per proposal)",
      "Interview practice simulator (built-in question templates and local feedback, no credits)",
    ],
    checkoutUrls: {
      monthly: CHECKOUT_PLACEHOLDER,
      annual: CHECKOUT_PLACEHOLDER,
    },
  },

  {
    id: "enterprise",
    name: "Enterprise / Agency",
    description: "Team document evidence analysis for agencies and HR teams: a source-quoted report per CV you are authorized to process.",
    priceMonthly: PLAN_PRICES_USD.enterprise.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.enterprise.annual),
    annualTotal: PLAN_PRICES_USD.enterprise.annual,
    discountPercentage: annualSavingsPercent('enterprise'),
    badge: "Enterprise / HR Teams",
    isEnterprise: true,
    features: [
      "Includes all features from the Elite plan",
      `${formatCredits(PLAN_MONTHLY_CREDITS.enterprise)} credits per month (${CREDITS_PER_ACTION} credits per generation) for the generation tools; document analysis does not use credits`,
      "Bulk upload of up to 2,000 CV files per upload, one evidence report per document. The 2,000 figure is an upload queue limit, not a verified full-batch processing result",
      "One file containing several CVs (up to 50 documents per file), one evidence report per document",
      "Command Center with activity history and a memory bank of notes you write",
      "Live client sharing link for read-only document reports",
      "Team workspace. The seat limit is the limit stored for your organization and is shown there",
      "Per-document evidence reports against your job requirements",
      "AI-assisted reading with source excerpts. No scoring, ranking or hiring decisions about people",
    ],
    checkoutUrls: {
      monthly: CHECKOUT_PLACEHOLDER,
      annual: CHECKOUT_PLACEHOLDER,
    },
  },
];

// ─── Derived subsets ──────────────────────────────────────────────────────────

function isValidPricingTier(t: PricingTier | undefined | null): t is PricingTier {
  return Boolean(t?.id && t?.name && Array.isArray(t.features));
}

/** Recurring subscription plans only (excludes single_pass) */
export const getSubscriptionTiers = (): PricingTier[] =>
  PRICING_TIERS.filter((t) => !t.isOneTime && isValidPricingTier(t));

const FALLBACK_ONE_TIME: PricingTier = {
  id: "single_pass",
  name: "Single Pass",
  description: "One-time purchase for a single AI-powered generation. No subscription, no renewal.",
  priceMonthly: PLAN_PRICES_USD.single_pass.oneTime,
  priceAnnual: PLAN_PRICES_USD.single_pass.oneTime,
  annualTotal: PLAN_PRICES_USD.single_pass.oneTime,
  discountPercentage: 0,
  isOneTime: true,
  features: [
    "Covers one AI-powered generation (for example one tailored resume optimization)",
    "One-time payment, no subscription and no automatic renewal",
    "Instant PDF export of your result",
  ],
  checkoutUrls: { oneTime: CHECKOUT_PLACEHOLDER },
};

/** The one-time pass product */
export const getOneTimeTier = (): PricingTier =>
  PRICING_TIERS.find((t) => t.isOneTime && isValidPricingTier(t)) ?? FALLBACK_ONE_TIME;

// ─── Supabase plan_type ↔ PricingTier.id mapping ──────────────────────────────

export const TIER_ID_TO_PLAN_TYPE: Record<string, string> = {
  single_pass: "single_pass",
  standard:    "standard",
  pro:         "pro",
  elite:       "elite",
  enterprise:  "B2B_ENTERPRISE",
};

export const PLAN_TYPE_TO_TIER_ID: Record<string, string> = {
  free:          "free",
  single_pass:   "single_pass",
  standard:      "standard",
  pro:           "pro",
  elite:         "elite",
  enterprise:    "enterprise",
  B2B_ENTERPRISE:"enterprise",
  enterprise_b2b:"enterprise",
};

// ─── Lookup helpers ───────────────────────────────────────────────────────────

export function getTierById(id: string): PricingTier | undefined {
  return PRICING_TIERS.find(t => t.id === id);
}

export function getTierByPlanType(planType: string): PricingTier | undefined {
  const id = PLAN_TYPE_TO_TIER_ID[planType];
  return id ? getTierById(id) : undefined;
}

/** Active checkout URL for the given tier and billing period */
export function getCheckoutUrlFor(tier: PricingTier | undefined | null, isAnnual: boolean): string {
  if (!tier?.id) return getBillingFallbackUrl();
  try {
    if (tier.isOneTime) return sanitizeCheckoutUrl(createCheckout("single_pass"));
    return sanitizeCheckoutUrl(createCheckout(tier.id as CheckoutPlanId, isAnnual ? "yearly" : "monthly"));
  } catch (err) {
    console.error("[Pricing Diagnostic] checkout URL failed", err);
    return getBillingFallbackUrl();
  }
}

export function formatUsd(n: number): string {
  return formatUsdFromMoney(n);
}

/**
 * Hero price. Monthly billing shows the monthly price; annual billing shows the
 * full annual total (never a "/mo" figure that is not actually charged).
 */
export function displayPrice(tier: PricingTier | undefined | null, isAnnual: boolean): string {
  if (isAnnual && tier && !tier.isOneTime) return formatUsd(Number(tier.annualTotal ?? 0));
  return formatUsd(Number(tier?.priceMonthly ?? 0));
}

/** Period suffix that matches displayPrice, e.g. "/year" or "/month". */
export function priceSuffix(tier: PricingTier | undefined | null, isAnnual: boolean): string {
  if (tier?.isOneTime) return "";
  return isAnnual ? "/year" : "/month";
}

/** Billing caption matching displayPrice. */
export function billingCaption(tier: PricingTier | undefined | null, isAnnual: boolean): string {
  if (tier?.isOneTime) return "One-time payment";
  return isAnnual ? "Billed annually" : "Billed monthly";
}

/** Annual billed string, e.g. "Billed $197.99 annually" */
export function annualBillString(tier: PricingTier | undefined | null): string {
  return `Billed ${formatUsd(Number(tier?.annualTotal ?? 0))} annually`;
}

/** Returns true if feature text should be visually highlighted.
 *  Detects "Includes ALL …", all-caps words (e.g. "UNLIMITED"), or "Sub-3-second" */
export function isHighlightedFeature(text: string | undefined | null): boolean {
  if (typeof text !== "string") return false;
  return (
    /^includes all\b/i.test(text) ||
    /credits per month/i.test(text) ||
    /command center/i.test(text) ||
    /corporate team workspace/i.test(text) ||
    /live client sharing/i.test(text) ||
    /bulk upload of up to/i.test(text)
  );
}

/** Pricing cards render the canonical feature list on each tier as written. */
export function resolveInheritedFeatures(tier: PricingTier): string[] {
  return [...(tier.features ?? [])];
}

// ─── Upgrade rank (for gate checks) ──────────────────────────────────────────

export const PLAN_RANK: Record<string, number> = {
  free:          0,
  single_pass:   1,
  standard:      2,
  pro:           3,
  elite:         4,
  B2B_ENTERPRISE:5,
};

export function isHigherThan(targetPlanType: string, currentPlanType: string): boolean {
  return (PLAN_RANK[targetPlanType] ?? 0) > (PLAN_RANK[currentPlanType] ?? 0);
}

// ─── Backward-compatibility exports ──────────────────────────────────────────
// These keep existing imports in PricingSection, Billing, plans.ts, etc. working.

/** @deprecated Use PRICING_TIERS. Kept for backward compat. */
export type PlanId = "standard" | "pro" | "elite" | "enterprise";

/** @deprecated Use PricingTier. Kept for backward compat. */
export type Plan = PricingTier;

/** @deprecated Use getSubscriptionTiers(). Kept for backward compat. */
export const PLANS: PricingTier[] = getSubscriptionTiers();

/** @deprecated Use getOneTimeTier(). Kept for backward compat. */
export const SINGLE_PASS = {
  title: "Single Pass",
  subtitle: "One-time purchase, one AI-powered generation",
  price: PLAN_PRICES_USD.single_pass.oneTime,
  features: getOneTimeTier().features,
  badge: "One-Time Purchase · No Subscription",
  checkoutUrl: getOneTimeTier().checkoutUrls.oneTime ?? getBillingFallbackUrl(),
};

/** @deprecated Use getTierById(). */
export function getPlanById(id: PlanId): PricingTier {
  return getTierById(id) ?? getSubscriptionTiers()[0] ?? FALLBACK_ONE_TIME;
}

/** @deprecated Use getTierByPlanType(). */
export function getPlanByType(planType: string): PricingTier | undefined {
  return getTierByPlanType(planType);
}

/** @deprecated Use getCheckoutUrlFor() or createCheckout() from src/config/plans.ts. */
export function getCheckoutUrl(planId: PlanId, isAnnual = false): string {
  const tier = getTierById(planId);
  return tier ? getCheckoutUrlFor(tier, isAnnual) : getBillingFallbackUrl();
}
