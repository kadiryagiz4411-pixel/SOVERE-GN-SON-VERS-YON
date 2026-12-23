import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { FeaturesSection } from '@/components/landing/FeaturesSection';
import { SEOHead } from '@/components/seo/SEOHead';
import { useLanguage } from '@/i18n/LanguageContext';
import { Zap, LineChart, Clock, Users } from 'lucide-react';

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
                {t.features.additional?.subtitle || 'Everything you need to streamline your freelance business'}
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
      </main>
      <Footer />
    </div>
  );
};

export default Features;
