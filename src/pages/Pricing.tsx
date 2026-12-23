import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { PricingSection } from '@/components/landing/PricingSection';
import { SEOHead } from '@/components/seo/SEOHead';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

// English-only banner text — no dynamic translation to prevent mixed-language UI.
const ONBOARDING_BANNER = {
  title: '🎉 Profile setup complete!',
  subtitle: 'You\'re ready. Choose a plan to unlock your personalized strategy.',
  skip: 'Continue with Free plan',
} as const;

const Pricing = () => {
  const [searchParams] = useSearchParams();
  const fromOnboarding = searchParams.get('from') === 'onboarding';
  const navigate = useNavigate();
  const b = ONBOARDING_BANNER;

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Pricing | Sovereign"
        description="Sovereign plans and prices in USD: Standard, Pro, Elite, Enterprise / Agency and the one-time Single Pass. Subscriptions renew automatically until cancelled."
        canonical="https://sovereignapp.pro/pricing"
      />
      <Header />
      <main className="pt-40 overflow-visible">
        {fromOnboarding && (
          <div className="bg-gradient-to-r from-primary/10 via-primary/5 to-transparent border-b border-primary/20">
            <div className="container mx-auto px-4 py-5 flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="font-semibold text-foreground">{b.title}</p>
                  <p className="text-sm text-muted-foreground">{b.subtitle}</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => navigate('/dashboard')}
              >
                {b.skip}
                <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </div>
        )}
        <PricingSection />
      </main>
      <Footer />
    </div>
  );
};

export default Pricing;

