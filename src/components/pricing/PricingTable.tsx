import { useState } from "react";
import { Zap, Ticket, Check, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getSubscriptionTiers, getOneTimeTier, getCheckoutUrlFor, resolveInheritedFeatures, formatUsd, CREDIT_RULES_NOTE, CREDIT_TERMS_NOTE, TAX_NOTE,
} from "@/config/pricing";
import { Link } from "react-router-dom";
import { ANNUAL_DISCOUNT_PERCENT } from "@/config/money";
import { type BillingCycle, createCheckout } from "@/config/plans";
import { CheckoutButton } from "@/components/checkout/CheckoutButton";
import { PricingCard } from "./PricingCard";
import { PaddleTotal } from "./PaddleTotal";
import { usePlan } from "@/contexts/PlanContext";
import { useSession } from "@/contexts/SessionContext";
import { isOwnerEmail, isSuperAdminUser } from "@/lib/superadmin";

interface PricingTableProps {
  currentPlanType?: string;
  /** When false, hides the Enterprise card. Default: true */
  showEnterprise?: boolean;
  isLoggedIn?: boolean;
  className?: string;
}

export function PricingTable({
  currentPlanType,
  showEnterprise = true,
  className,
}: PricingTableProps) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("yearly");
  const isAnnual = billingCycle === "yearly";
  const { user } = useSession();
  const plan = usePlan();
  const isSuperAdmin =
    plan.isSuperAdmin ||
    isSuperAdminUser(user) ||
    isOwnerEmail(user?.email);
  const resolvedPlanType = currentPlanType ?? plan.planType ?? "free";
  const userTier = plan.tier ?? resolvedPlanType;

  const allTiers = getSubscriptionTiers().filter(t => Boolean(t));
  // Three main tiers (Standard / Pro / Elite); Agency / B2B stays available as its own card below them.
  const subscriptionTiers = allTiers.filter(t => t.id !== "enterprise");
  const agencyTier = showEnterprise ? allTiers.find(t => t.id === "enterprise") : undefined;

  return (
    <div className={cn("w-full max-w-full overflow-visible box-border pt-4", className)}>
      {isSuperAdmin && (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-center text-sm text-emerald-200">
          Signed in as <span className="font-semibold">{user?.email}</span>
          {" "}. all pricing tiers are already unlocked via SuperAdmin.
        </div>
      )}
      {/* ── Monthly / Annual billing toggle ────────────────────────────────── */}
      <div className="flex items-center justify-center gap-3 sm:gap-4 my-8 relative z-10">
        <span
          className={`text-sm font-medium transition-colors cursor-pointer select-none ${!isAnnual ? 'text-white font-semibold' : 'text-zinc-400'}`}
          onClick={() => setBillingCycle("monthly")}
        >
          Monthly
        </span>

        <button
          type="button"
          onClick={() => setBillingCycle(cycle => cycle === "yearly" ? "monthly" : "yearly")}
          aria-label="Toggle billing period"
          className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full bg-purple-600 transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
        >
          <span
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out mt-1 ${
              isAnnual ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>

        <div className="flex items-center gap-2">
          <span
            className={`text-sm font-medium transition-colors cursor-pointer select-none ${isAnnual ? 'text-white font-semibold' : 'text-zinc-400'}`}
            onClick={() => setBillingCycle("yearly")}
          >
            Annual
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-400 border border-emerald-500/20">
            <Zap className="w-3 h-3" /> Save up to {ANNUAL_DISCOUNT_PERCENT}%
          </span>
        </div>
      </div>

      {/* ── Subscription plan grid ──────────────────────────────────────────── */}
      <div
        className={cn(
          "grid gap-5 items-start w-full max-w-full min-w-0 overflow-visible box-border pt-6",
          "grid-cols-1 md:grid-cols-3"
        )}
      >
        {subscriptionTiers.map(tier => (
          <PricingCard
            key={tier.id}
            tier={{ ...tier, features: resolveInheritedFeatures(tier) }}
            isAnnual={isAnnual}
            currentPlanType={resolvedPlanType}
            userTier={userTier}
            isSuperAdmin={isSuperAdmin}
          />
        ))}
      </div>

      {agencyTier && (
        <div className="mx-auto mt-6 w-full max-w-md">
          <PricingCard
            tier={{ ...agencyTier, features: resolveInheritedFeatures(agencyTier) }}
            isAnnual={isAnnual}
            currentPlanType={resolvedPlanType}
            userTier={userTier}
            isSuperAdmin={isSuperAdmin}
          />
        </div>
      )}

      {/* ── Single Pass one-time callout ────────────────────────────────────── */}
      <SinglePassBanner />

      {/* ── Trust footer ────────────────────────────────────────────────────── */}
      <div className="mx-auto mt-6 max-w-3xl space-y-2 text-center text-xs text-slate-500">
        <p>{CREDIT_RULES_NOTE}</p>
        <p>{CREDIT_TERMS_NOTE}</p>
        <p>{TAX_NOTE}</p>
        <p>
          Subscriptions renew automatically at the end of each billing period (monthly or annual) until
          cancelled. Subscription plans include a 14-day money-back guarantee, see our{" "}
          <Link to="/refund" className="underline underline-offset-2 hover:text-slate-300">Refund Policy</Link>
          {", "}
          <Link to="/terms" className="underline underline-offset-2 hover:text-slate-300">Terms of Service</Link>
          {", and "}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-slate-300">Privacy Policy</Link>.
          Prices are in USD. Payments are processed by Paddle.com, our Merchant of Record.
        </p>
        <p>
          Enterprise / Agency pricing and product description:{" "}
          <a href="/enterprise-agency-pricing.pdf" className="underline underline-offset-2 hover:text-slate-300">download the informational PDF</a>.
          It is not a negotiated contract.
        </p>
      </div>
    </div>
  );
}

// ─── Single Pass banner ───────────────────────────────────────────────────────

export function SinglePassBanner() {
  const pass = getOneTimeTier();
  const features = Array.isArray(pass?.features) ? pass.features.filter(Boolean) : [];
  const { user } = useSession();
  const plan = usePlan();
  const isSuperAdmin =
    plan.isSuperAdmin ||
    isSuperAdminUser(user) ||
    isOwnerEmail(user?.email);

  const logSelection = () => {
    console.log("[Pricing Diagnostic]", {
      selectedPlan: pass?.id ?? "single_pass",
      userTier: plan.tier,
    });
  };

  if (!pass) return null;

  return (
    <div id="single-pass" className="mt-8 mx-auto max-w-3xl scroll-mt-24">
      <div className="relative overflow-visible flex flex-col sm:flex-row items-center gap-5 px-6 py-5 pt-7 rounded-2xl border border-dashed border-slate-600 bg-slate-900/60 hover:border-slate-500 transition-colors transform-gpu">

        {/* Pill badge */}
        <div className="absolute -top-3 left-6">
          <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-slate-800 border border-slate-600 text-xs font-semibold text-slate-400">
            <Ticket className="w-3 h-3 text-teal-400" />
            {formatUsd(pass.priceMonthly)} Single Pass · One-time purchase
          </span>
        </div>

        {/* Price bubble */}
        <div className="flex-shrink-0 flex flex-col items-center justify-center w-20 h-20 rounded-2xl bg-teal-500/10 border border-teal-500/30 mt-2 sm:mt-0">
          <span className="text-2xl font-black text-teal-400 leading-none">
            ${pass.priceMonthly}
          </span>
          <span className="text-xs text-slate-500 mt-0.5">one-time</span>
        </div>

        {/* Info */}
        <div className="flex-1 text-center sm:text-left">
          <p className="text-base font-bold text-slate-100">
            Try it once, no subscription.{" "}
            <span className="text-teal-400">Single Pass ${pass.priceMonthly}</span>
          </p>
          <p className="text-xs text-slate-500 mt-0.5 mb-2">{pass.description}</p>
          <PaddleTotal planId="single_pass" isAnnual={false} isOneTime />
          <ul className="flex flex-wrap justify-center sm:justify-start gap-x-4 gap-y-1">
            {features.map((f, i) => (
              <li key={i} className="flex items-center gap-1.5 text-xs text-slate-400">
                <Check className="w-3 h-3 text-teal-500 shrink-0" />
                {f}
              </li>
            ))}
          </ul>
        </div>

        {/* CTA */}
        <div className="flex-shrink-0">
          {isSuperAdmin ? (
            <button
              type="button"
              onClick={logSelection}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500/15 text-emerald-200 text-sm font-semibold border border-emerald-500/30 whitespace-nowrap"
            >
              Unlocked (SuperAdmin)
            </button>
          ) : (
            <CheckoutButton
              href={getCheckoutUrlFor(pass, false) || createCheckout("single_pass")}
              planId="single_pass"
              billingCycle="once"
              overlay
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold border-0 shadow-lg shadow-teal-700/30 transition-all whitespace-nowrap"
              onClick={logSelection}
            >
              Buy Single Pass
              <ArrowRight className="w-4 h-4" />
            </CheckoutButton>
          )}
        </div>
      </div>
    </div>
  );
}
