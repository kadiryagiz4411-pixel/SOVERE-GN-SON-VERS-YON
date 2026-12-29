import { useEffect } from 'react';
import { useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { HeroSection } from '@/components/landing/HeroSection';
import { ValueBarSection } from '@/components/landing/ValueBarSection';
import { StatsCounterSection } from '@/components/landing/StatsCounterSection';
import { BeforeAfterSection } from '@/components/landing/BeforeAfterSection';
import { AcceptancePredictorSection } from '@/components/landing/AcceptancePredictorSection';
import { FitScorePanicTester } from '@/components/growth/FitScorePanicTester';
import { TrustStripSection } from '@/components/landing/TrustStripSection';
import { LiveDemoSection } from '@/components/landing/LiveDemoSection';
import { HowItWorksSection } from '@/components/landing/HowItWorksSection';
import { FeaturesSection } from '@/components/landing/FeaturesSection';
import { CVOptimizerSection } from '@/components/landing/CVOptimizerSection';
import { PlanShowcaseSection } from '@/components/landing/PlanShowcaseSection';
import { PricingSection } from '@/components/landing/PricingSection';
import { ExtensionDownloadSection } from '@/components/landing/ExtensionDownloadSection';
import { FaqSection } from '@/components/landing/FaqSection';
import { FreelancePlatformSection } from '@/components/landing/FreelancePlatformSection';
import { AnimatedSection } from '@/components/landing/AnimatedSection';
import { useSession } from '@/contexts/SessionContext';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { hasPasswordRecoveryPending, passwordRecoveryPath } from '@/lib/passwordRecovery';

const Index = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Do NOT wait for sessionReady — landing page renders immediately.
  // The redirect to /dashboard fires once session resolves.
  const { user, sessionReady } = useSession();

  useEffect(() => {
    // Recovery links must open Reset Password even if a session already exists.
    if (hasPasswordRecoveryPending()) {
      navigate(passwordRecoveryPath(), { replace: true });
      return;
    }

    // The header Home and Extension links open this page. Keep a signed-in visitor
    // here when they asked for the extension download; otherwise open the dashboard.
    if (sessionReady && user && location.hash !== '#extension') {
      navigate('/dashboard', { replace: true });
    }
  }, [searchParams, navigate, sessionReady, user, location.hash]);

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#09090b]">
        <SEOHead
          title="Sovereign: AI CV builder, job analysis and application assistant"
          description="Sovereign is software: an AI-powered web application that helps individuals prepare job applications and helps organizations analyze documents using structured evidence reports."
          canonical="https://sovereignapp.pro"
        />
        <Header />
        <main>
          <ErrorBoundary fallback={<div className="min-h-[40vh]" />}>
            <HeroSection />
          </ErrorBoundary>
          <AnimatedSection>
            <ValueBarSection />
          </AnimatedSection>
          <ErrorBoundary fallback={<div className="py-16" />}>
            <StatsCounterSection />
          </ErrorBoundary>
          <AnimatedSection>
            <AcceptancePredictorSection />
          </AnimatedSection>
          <AnimatedSection>
            <section className="container mx-auto px-4 py-16">
              <FitScorePanicTester variant="landing" />
            </section>
          </AnimatedSection>
          <AnimatedSection>
            <TrustStripSection />
          </AnimatedSection>
          <AnimatedSection>
            <BeforeAfterSection />
          </AnimatedSection>
          <AnimatedSection>
            <LiveDemoSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <FreelancePlatformSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <HowItWorksSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <CVOptimizerSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <FeaturesSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <PlanShowcaseSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <ExtensionDownloadSection />
          </AnimatedSection>
          <AnimatedSection delay={0.1}>
            <FaqSection />
          </AnimatedSection>
          <ErrorBoundary fallback={<div className="py-16" />}>
            <div className="overflow-visible">
              <PricingSection />
            </div>
          </ErrorBoundary>
        </main>
        <Footer />
      </div>
    </ErrorBoundary>
  );
};

export default Index;
