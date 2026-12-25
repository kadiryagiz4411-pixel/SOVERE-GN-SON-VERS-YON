import { Link, useSearchParams } from 'react-router-dom';
import { PricingTable } from '@/components/pricing/PricingTable';
import { CheckoutAvailabilityNotice } from '@/components/checkout/CheckoutAvailabilityNotice';
import { useLanguage } from '@/i18n/LanguageContext';
import { usePlan } from '@/contexts/PlanContext';
import { Button } from '@/components/ui/button';

export const PricingSection = () => {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const fromOnboarding = searchParams.get('from') === 'onboarding';
  const { planType } = usePlan();

  return (
    <section id="pricing" className="pt-28 pb-24 bg-slate-950 relative overflow-x-hidden overflow-y-visible scroll-mt-32">
      {/* Background glow accents */}
      <div className="absolute top-0 left-1/4 h-96 w-96 max-w-[100vw] bg-violet-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 h-80 w-80 max-w-[100vw] bg-amber-500/8 rounded-full blur-3xl pointer-events-none" />

      <div className="container mx-auto px-4 relative z-10">
        {/* Section header */}
        <div className="text-center mb-4">
          <span className="inline-block px-4 py-1.5 rounded-full border border-violet-500/30 bg-violet-500/10 text-violet-400 text-xs font-semibold uppercase tracking-widest mb-4">
            Pricing
          </span>
          <h2 className="text-3xl md:text-5xl font-black text-slate-100 mb-4 leading-tight">
            {t.pricing?.title ?? 'Plans that match your workflow'}
          </h2>
          <p className="text-lg text-slate-400 max-w-2xl mx-auto">
            {t.pricing?.subtitle ?? 'From individual freelancers to agencies and enterprise teams. Pick a plan and start drafting.'}
          </p>
          <p className="mt-3 text-xs text-slate-500 max-w-xl mx-auto">
            Prices shown in USD. Subscriptions renew automatically until cancelled. Digital services only.
            Refunds follow the{' '}
            <Link to="/refund" className="underline underline-offset-2 hover:text-slate-300">Refund Policy</Link>
            , including mandatory consumer rights where they apply. Sovereign does not offer a voluntary worldwide money-back guarantee.
            Orders are processed by Paddle.com, our Merchant of Record.{' '}
            <Link to="/terms" className="underline underline-offset-2 hover:text-slate-300">Terms of Service</Link>
            {' '}and{' '}
            <Link to="/privacy" className="underline underline-offset-2 hover:text-slate-300">Privacy Policy</Link>.
          </p>
          <div className="mt-6 flex justify-center">
            <Link to="/demo">
              <Button variant="outline" className="text-base border-amber-400/40 text-amber-100 hover:border-amber-300">
                Live Demo
              </Button>
            </Link>
          </div>
        </div>

        <CheckoutAvailabilityNotice />

        {/* Pricing table */}
        <PricingTable
          currentPlanType={planType}
          showEnterprise
          className="max-w-screen-xl mx-auto w-full overflow-visible box-border"
        />
      </div>
    </section>
  );
};
