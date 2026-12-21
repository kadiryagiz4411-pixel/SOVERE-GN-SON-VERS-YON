import { Check, Sparkles, Crown, Building2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CheckoutButton } from "@/components/checkout/CheckoutButton";
import {
  PricingTier, displayPrice, priceSuffix, billingCaption, formatUsd,
  isHighlightedFeature, TIER_ID_TO_PLAN_TYPE,
} from "@/config/pricing";
import { createCheckout, type BillingCycle, type CheckoutPlanId } from "@/config/plans";
import { sanitizeCheckoutUrl } from "@/lib/checkout";
import { PaddleTotal } from "./PaddleTotal";

interface PricingCardProps {
  tier: PricingTier;
  isAnnual: boolean;
  currentPlanType?: string;
  userTier?: string;
  isSuperAdmin?: boolean;
}

/** Display names on the pricing cards only. Plan ids, entitlements, prices and Paddle price IDs are unchanged. */
const PRICING_DISPLAY_NAME: Record<string, string> = {
  standard: "Starter",
  pro: "Professional",
  elite: "Advanced",
};

// ─── Style maps derived from tier shape ────────────────────────────────────────

type CardStyle = "standard" | "popular" | "elite" | "enterprise";

function resolveStyle(tier: PricingTier): CardStyle {
  if (tier.isEnterprise) return "enterprise";
  if (tier.isPopular)    return "popular";
  if (tier.id === "elite") return "elite";
  return "standard";
}

const BADGE_STYLE: Record<CardStyle, string> = {
  standard:   "bg-slate-600/50 text-slate-200",
  popular:    "bg-gradient-to-r from-violet-600 to-indigo-600 text-white",
  elite:      "bg-gradient-to-r from-amber-500 to-orange-500 text-white",
  enterprise: "bg-gradient-to-r from-yellow-700 via-amber-600 to-yellow-500 text-white",
};

const BADGE_ICON: Record<CardStyle, React.ReactNode> = {
  standard:   null,
  popular:    <Sparkles className="w-3 h-3" />,
  elite:      <Crown className="w-3 h-3" />,
  enterprise: <Building2 className="w-3 h-3" />,
};

const CARD_BORDER: Record<CardStyle, string> = {
  standard:
    "border-slate-700 bg-slate-900 hover:border-slate-500",
  popular:
    "border-violet-500/70 bg-slate-900 shadow-[0_0_40px_-8px_rgba(139,92,246,0.5)] ring-1 ring-violet-500/30",
  elite:
    "border-amber-500/40 bg-gradient-to-b from-amber-950/30 via-slate-900 to-slate-900 hover:border-amber-500/70",
  enterprise:
    "border-yellow-600/60 bg-gradient-to-b from-yellow-950/30 via-slate-900 to-slate-900 shadow-[0_0_40px_-8px_rgba(202,138,4,0.35)] ring-1 ring-yellow-600/20",
};

const PRICE_COLOR: Record<CardStyle, string> = {
  standard:   "text-slate-100",
  popular:    "text-violet-300",
  elite:      "text-amber-400",
  enterprise: "text-yellow-400",
};

const CHECK_HL: Record<CardStyle, string> = {
  standard:   "text-slate-300",
  popular:    "text-violet-400",
  elite:      "text-amber-400",
  enterprise: "text-yellow-400",
};


const CTA_CLASS: Record<CardStyle, string> = {
  standard:
    "w-full bg-slate-700 hover:bg-slate-600 text-slate-100 border-0 font-semibold",
  popular:
    "w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white border-0 font-semibold shadow-lg shadow-violet-600/30",
  elite:
    "w-full bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-white border-0 font-semibold shadow-lg shadow-amber-600/25",
  enterprise:
    "w-full bg-gradient-to-r from-yellow-700 via-amber-600 to-yellow-500 hover:from-yellow-600 hover:to-amber-500 text-slate-950 border-0 font-bold shadow-lg shadow-yellow-600/25",
};

/** Real saving of the displayed annual total vs. twelve monthly payments. */
function annualSavingsPercent(tier: PricingTier): number {
  const yearOfMonthly = Number(tier.priceMonthly) * 12;
  if (!yearOfMonthly) return 0;
  return Math.max(0, Math.round((1 - Number(tier.annualTotal) / yearOfMonthly) * 100));
}

// ─── CTA label ────────────────────────────────────────────────────────────────

function ctaLabel(tier: PricingTier, _isAnnual: boolean, isCurrent: boolean, isSuperAdmin: boolean): string {
  if (isSuperAdmin) return "Unlocked (SuperAdmin)";
  if (isCurrent) return "✓ Current Plan";
  if (tier.isEnterprise) return "Subscribe Enterprise";
  if (tier.isPopular) return "Subscribe Pro";
  if (tier.id === "elite") return "Subscribe Elite";
  return "Subscribe";
}

// ─── Component ────────────────────────────────────────────────────────────────

export function PricingCard({
  tier, isAnnual, currentPlanType = "free", userTier, isSuperAdmin = false,
}: PricingCardProps) {
  if (!tier?.id) return null;

  const style = resolveStyle(tier);
  const planType = TIER_ID_TO_PLAN_TYPE[tier.id] ?? tier.id;
  const isCurrent = !isSuperAdmin && planType === currentPlanType;
  const billingCycle: BillingCycle = isAnnual ? "yearly" : "monthly";
  let checkoutUrl = createCheckout(tier.isOneTime ? "single_pass" : (tier.id as CheckoutPlanId), billingCycle);
  try {
    checkoutUrl = tier.isOneTime
      ? createCheckout("single_pass")
      : createCheckout(tier.id as CheckoutPlanId, billingCycle);
  } catch (err) {
    console.error("[Pricing Diagnostic] checkout resolve failed", err);
  }
  const cta = ctaLabel(tier, isAnnual, isCurrent, isSuperAdmin);
  const annualBadge = !tier.isOneTime && isAnnual
    ? `${annualSavingsPercent(tier)}% off vs. monthly billing`
    : null;
  const features = Array.isArray(tier.features) ? tier.features.filter(Boolean) : [];

  const logSelection = () => {
    console.log("[Pricing Diagnostic]", {
      selectedPlan: tier.id,
      userTier: userTier ?? currentPlanType,
    });
  };

  return (
    <div
      className={cn(
        "relative flex h-auto flex-col self-start rounded-2xl border p-7 pt-10 transform-gpu transition-transform duration-300 hover:-translate-y-1 w-full max-w-full min-w-0 overflow-visible box-border",
        CARD_BORDER[style],
      )}
    >
      {/* Badge ribbon */}
      {tier.badge && (
        <div className="absolute -top-4 left-1/2 -translate-x-1/2 z-10">
          <span className={cn(
            "inline-flex items-center gap-1.5 px-4 py-1 rounded-full text-xs font-semibold whitespace-nowrap",
            BADGE_STYLE[style]
          )}>
            {BADGE_ICON[style]}
            {tier.badge}
          </span>
        </div>
      )}

      {/* Name + description */}
      <div className="mb-5 pt-1">
        <h3 className="text-lg font-bold text-slate-100">{PRICING_DISPLAY_NAME[tier.id] ?? tier.name}</h3>
        <p className="text-sm text-slate-400 mt-0.5 leading-snug">{tier.description}</p>
      </div>

      {/* Price block */}
      <div className="mb-1">
        <div className="flex items-end gap-1">
          <span className={cn("text-5xl font-black tracking-tight", PRICE_COLOR[style])}>
            {displayPrice(tier, isAnnual)}
          </span>
          <span className="text-slate-500 text-sm mb-1.5">
            {tier.isOneTime ? "one-time" : priceSuffix(tier, isAnnual)}
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          {billingCaption(tier, isAnnual)}
          {!tier.isOneTime && isAnnual && (
            <span className="text-slate-600">
              {" "}· equals {formatUsd(Number(tier.priceAnnual ?? 0))}/month
            </span>
          )}
          {!tier.isOneTime && !isAnnual && <span className="text-slate-600"> · cancel anytime</span>}
        </p>
        <PaddleTotal planId={tier.id} isAnnual={isAnnual} isOneTime={tier.isOneTime} />
      </div>

      {annualBadge && (
        <div className="mb-4">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-400 border border-emerald-500/20">
            {annualBadge}
          </span>
        </div>
      )}
      <div className={cn(
        "my-5 h-px",
        style === "popular" ? "bg-violet-500/20" : "bg-slate-800"
      )} />

      {/* Feature list */}
      <ul className="mb-7 space-y-2.5">
        {features.map((f, i) => {
          const hl = isHighlightedFeature(f);
          return (
            <li key={i} className="flex items-start gap-2.5">
              <Check
                aria-hidden
                className={cn(
                  "w-4 h-4 mt-0.5 shrink-0",
                  CHECK_HL[style],
                  "text-emerald-400",
                )}
              />
              <span className={cn(
                "text-sm leading-snug text-slate-100",
                hl && "font-medium"
              )}>
                {f}
              </span>
            </li>
          );
        })}
      </ul>

      {/* CTA */}
      {isSuperAdmin ? (
        <button
          type="button"
          onClick={logSelection}
          className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
        >
          All tiers unlocked (SuperAdmin)
        </button>
      ) : isCurrent ? (
        <button
          type="button"
          disabled
          className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold bg-slate-800 text-slate-500 border border-slate-700 cursor-default"
        >
          ✓ Current Plan
        </button>
      ) : (
        <CheckoutButton
          href={sanitizeCheckoutUrl(checkoutUrl)}
          className={CTA_CLASS[style]}
          planId={tier.id}
          billingCycle={billingCycle}
          data-plan={tier.id}
          data-billing-cycle={billingCycle}
          onClick={logSelection}
        >
          {cta}
        </CheckoutButton>
      )}
    </div>
  );
}
