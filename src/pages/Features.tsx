import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { FeaturesSection } from '@/components/landing/FeaturesSection';
import { SEOHead } from '@/components/seo/SEOHead';
import { useLanguage } from '@/i18n/LanguageContext';
import { Zap, LineChart, Clock, Users } from 'lucide-react';
import { PRICING_TIERS, formatMoney, pricingDisplayName } from '@/config/pricing';
import { MAX_BULK_UPLOAD_FILES } from '@/config/b2bLimits';

const Features = () => {
  const { t } = useLanguage();

  const extra = t.features.additional;
  const additionalFeatures = [
    {
      icon: Zap,
      title: extra?.instant?.title || 'Proposal drafts',
      description: extra?.instant?.description || 'Generate a proposal draft that you review before sending. Timing depends on the service.',
    },
    {
      icon: LineChart,
      title: extra?.insights?.title || 'Application tracker',
      description: extra?.insights?.description || 'Record the status of applications you track yourself. Sovereign does not learn hiring outcomes from employers.',
    },
    {
      icon: Clock,
      title: extra?.time?.title || 'Proposal workspace',
      description: extra?.time?.description || 'Keep drafts and job text together while you prepare an application.',
    },
    {
      icon: Users,
      title: extra?.clients?.title || 'Application records',
      description: extra?.clients?.description || 'Keep the proposals and application notes you save in the workspace.',
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Features | Sovereign"
        description="Sovereign is software: an AI-powered web application that helps individuals prepare job applications and helps organizations analyze documents using structured evidence reports."
        canonical="https://sovereignapp.pro/features"
      />
      <Header />
      <main className="pt-40">
        {/* Hero */}
        <section className="py-16 text-center">
          <div className="container mx-auto px-4">
            <h1 className="text-4xl md:text-6xl font-bold text-foreground mb-6">
              {t.features.title}
            </h1>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              {t.features.subtitle}
            </p>
          </div>
        </section>

        {/* Main Features. header already rendered above to avoid duplicate title */}
        <FeaturesSection showHeader={false} />

        {/* Additional Features */}
        <section className="py-24 bg-background">
          <div className="container mx-auto px-4">
            <div className="text-center mb-16">
              <h2 className="text-3xl md:text-4xl font-bold text-foreground mb-4">
                {t.features.additional?.title || 'And Much More'}
              </h2>
              <p className="text-lg text-muted-foreground">
                {t.features.additional?.subtitle || 'Prepare, review, and track applications from one workspace. Sovereign does not submit applications for you.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {additionalFeatures.map((feature, index) => (
                <div
                  key={index}
                  className="p-6 rounded-2xl border border-border bg-card hover:border-primary/30 transition-all duration-300 card-hover"
                >
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-4">
                    <feature.icon className="w-6 h-6 text-primary" />
                  </div>
                  <h3 className="text-lg font-semibold text-foreground mb-2">
                    {feature.title}
                  </h3>
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {feature.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="py-16 bg-background" aria-labelledby="features-plans">
          <div className="container mx-auto px-4">
            <h2 id="features-plans" className="text-3xl font-bold text-foreground mb-4">Plans and prices</h2>
            <p className="text-sm text-muted-foreground mb-6">
              Plan names and prices come from the same pricing configuration as the pricing page. The Enterprise / Agency upload figure is a queue limit of {MAX_BULK_UPLOAD_FILES.toLocaleString('en-US')} files, not a verified full-batch processing result.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {PRICING_TIERS.map((tier) => (
                <div key={tier.id} className="rounded-2xl border border-border bg-card p-5">
                  <h3 className="text-lg font-semibold text-foreground">{pricingDisplayName(tier)}</h3>
                  <p className="text-sm text-muted-foreground mt-1">{tier.description}</p>
                  <p className="text-sm text-foreground mt-3">
                    {tier.isOneTime
                      ? `${formatMoney(Number(tier.priceMonthly))} one-time`
                      : `${formatMoney(Number(tier.priceMonthly))} / month`}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-sm text-muted-foreground mt-6">
              Refunds follow the <Link to="/refund" className="underline">Refund Policy</Link>, including mandatory consumer rights where they apply. Sovereign does not offer a voluntary worldwide money-back guarantee.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Features;
