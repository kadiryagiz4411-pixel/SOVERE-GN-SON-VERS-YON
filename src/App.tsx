import { useState, useCallback, lazy, Suspense } from "react";
import { CANONICAL_RETURN_ORIGIN, configuredHandoffOrigin } from "@/lib/billing/handoffClient";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { CookieConsent } from "@/components/CookieConsent";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useSearchParams, useNavigate, useLocation } from "react-router-dom";
import { hasPasswordRecoveryPending, passwordRecoveryPath } from "@/lib/passwordRecovery";
import { LanguageProvider } from "@/i18n/LanguageContext";
import { PlanProvider } from "@/contexts/PlanContext";
import { SessionProvider } from "@/contexts/SessionContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShellLayout } from "@/components/AppShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { DevSandbox } from "@/components/dev/DevSandbox";
import SplashScreen from "@/components/SplashScreen";
import { Loader2, AlertTriangle, X } from "lucide-react";
import { useEffect } from "react";
import { isMisconfigured, missingVars } from "@/integrations/supabase/client";
import { GuestGateHost } from "@/components/auth/GuestGateHost";
import { BOOT_TIMEOUT_EVENT, BOOT_TIMEOUT_MS, emitBootTimeout, resetAppState } from "@/lib/resetAppState";
import { unlockBodyScroll } from "@/lib/unlockScroll";
import { SEOHead } from "@/components/seo/SEOHead";
import { GrowthBootstrap } from "@/components/growth/GrowthBootstrap";
import { AnalyticsTracker } from "@/components/analytics/AnalyticsTracker";

// ── ENV Configuration Banner ─────────────────────────────────────────────────
// Shown as a fixed top bar whenever VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY
// are missing. This replaces the silent console.error with a visible UI alert
// so Vercel/hosting misconfigurations are immediately obvious to the operator.
if (isMisconfigured) {
  console.error('Sovereign env missing:', missingVars);
}

const EnvConfigBanner = () => {
  const [dismissed, setDismissed] = useState(false);
  if (!isMisconfigured || dismissed || !import.meta.env.DEV) return null;
  return (
    <div
      role="alert"
      className="fixed top-0 left-0 right-0 z-[9999] flex items-center gap-3 bg-amber-600 text-white px-4 py-2.5 text-sm font-medium shadow-lg"
    >
      <AlertTriangle className="w-4 h-4 flex-shrink-0" />
      <span className="flex-1">
        Service temporarily busy. Please try again in a few moments.
      </span>
      <button
        onClick={() => setDismissed(true)}
        className="flex-shrink-0 hover:bg-red-700 rounded p-0.5 transition-colors"
        aria-label="Dismiss"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};

const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const ProfileSettings = lazy(() => import("./pages/ProfileSettings"));
const ProposalsHistory = lazy(() => import("./pages/ProposalsHistory"));
const Pricing = lazy(() => import("./pages/Pricing"));
const DemoPage = lazy(() => import("./pages/DemoPage"));
const Features = lazy(() => import("./pages/Features"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Terms = lazy(() => import("./pages/Terms"));
const Refund = lazy(() => import("./pages/Refund"));
const Contact = lazy(() => import("./pages/Contact"));
const UpgradeSuccess = lazy(() => import("./pages/UpgradeSuccess"));
const CheckoutHandoff = lazy(() => import("./pages/CheckoutHandoff"));
const EliteActivated = lazy(() => import("./pages/EliteActivated"));
const Admin = lazy(() => import("./pages/Admin"));
const Install = lazy(() => import("./pages/Install"));
const NotFound = lazy(() => import("./pages/NotFound"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AcceptanceScorePage = lazy(() => import("./pages/AcceptanceScore"));
const ProposalView = lazy(() => import("./pages/ProposalView"));
const Reviews = lazy(() => import("./pages/Reviews"));
const CVBuilder = lazy(() => import("./pages/CVBuilder"));
const ApplicationPipeline = lazy(() => import("./pages/ApplicationPipeline"));
const ApplyQueue = lazy(() => import("./pages/ApplyQueue"));
const Opportunities = lazy(() => import("./pages/Opportunities"));
const CareerChange = lazy(() => import("./pages/CareerChange"));
const Organization = lazy(() => import("./pages/Organization"));
const B2BDashboard = lazy(() => import("./pages/B2BDashboard"));
const TalentPool = lazy(() => import("./pages/TalentPool"));
const Billing = lazy(() => import("./pages/Billing"));
const InterviewSimulator = lazy(() => import("./pages/InterviewSimulator"));
const PortfolioBuilder = lazy(() => import("./pages/PortfolioBuilder"));
const CVAnalyzer = lazy(() => import("./pages/CVAnalyzer"));
const BatchUpload = lazy(() => import("./pages/BatchUpload"));
const TeamWorkspace = lazy(() => import("./pages/TeamWorkspace"));
const TalentPoolHub = lazy(() => import("./pages/TalentPoolHub"));
const BatchProposal = lazy(() => import("./pages/BatchProposal"));
const KnowledgeBase = lazy(() => import("./pages/KnowledgeBase"));
const ApplicationsCRM = lazy(() => import("./pages/ApplicationsCRM"));
const SingleFileBatchAnalyzer = lazy(() => import("./pages/SingleFileBatchAnalyzer"));
const EvaluatorModule = lazy(() => import("./pages/EvaluatorModule"));
const ProposalEngineModule = lazy(() => import("./pages/ProposalEngineModule"));
const IntelligenceHub = lazy(() => import("./pages/IntelligenceHub"));
const SharePortal = lazy(() => import("./pages/SharePortal"));
const AnalyzerModule = lazy(() => import("./pages/AnalyzerModule"));
const CommandCenter = lazy(() => import("./pages/CommandCenter"));
const CandidatePoolPage = lazy(() => import("./pages/CandidatePoolPage"));

const GetHiredAtPage = lazy(() => import("./pages/seo/SEOPages").then(m => ({ default: m.GetHiredAtPage })));
const HowToGetJobPage = lazy(() => import("./pages/seo/SEOPages").then(m => ({ default: m.HowToGetJobPage })));
const ResumeForPage = lazy(() => import("./pages/seo/SEOPages").then(m => ({ default: m.ResumeForPage })));
const ATSCheckerPage = lazy(() => import("./pages/seo/SEOPages").then(m => ({ default: m.ATSCheckerPage })));
const BestResumePage = lazy(() => import("./pages/seo/SEOPages").then(m => ({ default: m.BestResumePage })));
const UpworkProposalPage = lazy(() => import("./pages/seo/FreelanceSEOPages").then(m => ({ default: m.UpworkProposalPage })));
const FiverrProposalPage = lazy(() => import("./pages/seo/FreelanceSEOPages").then(m => ({ default: m.FiverrProposalPage })));
const BestProposalPage = lazy(() => import("./pages/seo/FreelanceSEOPages").then(m => ({ default: m.BestProposalPage })));
const ProposalLanguagePage = lazy(() => import("./pages/seo/LanguageSEOPages").then(m => ({ default: m.ProposalLanguagePage })));
const ResumeLanguagePage = lazy(() => import("./pages/seo/LanguageSEOPages").then(m => ({ default: m.ResumeLanguagePage })));
const ProposalTemplatePage = lazy(() => import("./pages/seo/LanguageSEOPages").then(m => ({ default: m.ProposalTemplatePage })));
const AcceptanceRatePage = lazy(() => import("./pages/seo/AcceptanceRatePage").then(m => ({ default: m.AcceptanceRatePage })));
const FitScoreChecker = lazy(() => import("./pages/FitScoreChecker"));
const CvJobMatch = lazy(() => import("./pages/CvJobMatch"));
const AcquisitionPage = lazy(() => import("./pages/AcquisitionPage"));
const ProposalsForPage = lazy(() => import("./pages/seo/ProposalsForPage"));
const ToolsDirectory = lazy(() => import("./pages/ToolsDirectory"));
const SharedReportPage = lazy(() => import("./pages/SharedReportPage"));
const SharedReportsManage = lazy(() => import("./pages/SharedReportsManage"));
const InviteLanding = lazy(() => import("./pages/InviteLanding"));
const InviteDashboard = lazy(() => import("./pages/InviteDashboard"));
const EnterpriseLanding = lazy(() => import("./pages/EnterpriseLanding"));
const GrowthDashboard = lazy(() => import("./pages/GrowthDashboard"));

const PoachBridge = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  useEffect(() => {
    if (searchParams.get('poach') !== '1') return;
    if (window.location.pathname !== '/dashboard') {
      navigate('/dashboard?poach=1', { replace: true });
    }
  }, [searchParams, navigate]);
  return null;
};

const PasswordRecoveryBridge = () => {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (!hasPasswordRecoveryPending()) return;
    if (location.pathname === '/reset-password') return;
    navigate(passwordRecoveryPath(), { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);
  return null;
};

const PaddleTransactionBridge = () => {
  const [searchParams] = useSearchParams();
  const transactionId = searchParams.get('_ptxn');
  useEffect(() => {
    if (!transactionId) return;
    void import("@/lib/paddleClient")
      .then(({ openPaddleCheckoutFromUrl }) => openPaddleCheckoutFromUrl(`?_ptxn=${encodeURIComponent(transactionId)}`))
      .catch((err) => console.warn('[Checkout] Could not open Paddle transaction', err));
  }, [transactionId]);
  return null;
};

const FailSafe = () => {
  useEffect(() => {
    const onReject = (event: PromiseRejectionEvent) => {
      console.error('[Sovereign]', event.reason);
      unlockBodyScroll();
    };
    window.addEventListener('unhandledrejection', onReject);
    return () => window.removeEventListener('unhandledrejection', onReject);
  }, []);
  return null;
};

const ScrollLockGuard = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    unlockBodyScroll();
  }, [pathname]);

  useEffect(() => {
    const onBoot = () => unlockBodyScroll();
    window.addEventListener(BOOT_TIMEOUT_EVENT, onBoot);
    window.addEventListener('pageshow', onBoot);
    return () => {
      window.removeEventListener(BOOT_TIMEOUT_EVENT, onBoot);
      window.removeEventListener('pageshow', onBoot);
      unlockBodyScroll();
    };
  }, []);
  return null;
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
});

const RouteFallback = () => {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStalled(true);
      unlockBodyScroll();
    }, BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (stalled) {
    return (
      <div className="min-h-[40vh] bg-background flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-muted-foreground">This is taking longer than expected.</p>
        <button
          type="button"
          onClick={() => resetAppState()}
          className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Force Refresh / Reset App State
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-[40vh] bg-background flex items-center justify-center">
      <Loader2 className="w-6 h-6 animate-spin text-primary" />
    </div>
  );
};

const BootSafeguard = () => {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      emitBootTimeout();
      unlockBodyScroll();
    }, BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
};

const CHECKOUT_HOST_ALLOWED_PATHS = new Set([
  '/pay',
  '/',
  '/pricing',
  '/features',
  '/terms',
  '/privacy',
  '/refund',
  '/contact',
]);

/** Prevents the dedicated checkout host (pay.sovereignapp.pro) from becoming a second general app domain. */
const CheckoutHostGuard = () => {
  const location = useLocation();
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname.toLowerCase();
    const configuredHost = (() => {
      const origin = configuredHandoffOrigin();
      if (!origin) return '';
      try { return new URL(origin).hostname.toLowerCase(); } catch { return ''; }
    })();
    const isCheckoutHost = host === 'pay.sovereignapp.pro'
      || (Boolean(configuredHost) && configuredHost !== 'sovereignapp.pro' && host === configuredHost);
    if (!isCheckoutHost) return;
    const normalizedPath = (location.pathname || '/').replace(/\/+$/, '') || '/';
    if (!CHECKOUT_HOST_ALLOWED_PATHS.has(normalizedPath)) {
      window.location.replace(`${CANONICAL_RETURN_ORIGIN}${location.pathname}${location.search}${location.hash}`);
    }
  }, [location.pathname, location.search, location.hash]);
  return null;
};

const AppRoutes = () => (
  <ErrorBoundary>
    <CheckoutHostGuard />
    <Suspense fallback={<RouteFallback />}>
      <Routes>
      <Route path="/" element={<Index />} />
      <Route path="/auth" element={<><SEOHead title="Sign in or create an account | Sovereign" description="Sign in to Sovereign or create an account to use the AI CV builder, job analysis and application tools." canonical="https://sovereignapp.pro/auth" /><Auth /></>} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/onboarding" element={<ProtectedRoute><Onboarding /></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute><ProfileSettings /></ProtectedRoute>} />
      <Route path="/proposals" element={<ProtectedRoute><ProposalsHistory /></ProtectedRoute>} />
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/demo" element={<DemoPage />} />
      <Route path="/features" element={<Features />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/terms" element={<Terms />} />
      <Route path="/refund" element={<Refund />} />
      <Route path="/Terms" element={<Navigate to="/terms" replace />} />
      <Route path="/Privacy" element={<Navigate to="/privacy" replace />} />
      <Route path="/Refund" element={<Navigate to="/refund" replace />} />
      <Route path="/terms-of-service" element={<Navigate to="/terms" replace />} />
      <Route path="/privacy-policy" element={<Navigate to="/privacy" replace />} />
      <Route path="/refund-policy" element={<Navigate to="/refund" replace />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="/upgrade-success" element={<UpgradeSuccess />} />
      <Route path="/welcome" element={<UpgradeSuccess />} />
      <Route path="/pay" element={<CheckoutHandoff />} />
      <Route path="/elite-activated" element={<EliteActivated />} />
      <Route path="/admin" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
      <Route path="/admin/growth" element={<ProtectedRoute><GrowthDashboard /></ProtectedRoute>} />
      <Route path="/tools" element={<ToolsDirectory />} />
      <Route path="/enterprise" element={<EnterpriseLanding />} />
      <Route path="/reports" element={<ProtectedRoute><SharedReportsManage /></ProtectedRoute>} />
      <Route path="/reports/:publicId" element={<SharedReportPage />} />
      <Route path="/invite" element={<ProtectedRoute><InviteDashboard /></ProtectedRoute>} />
      <Route path="/invite/:code" element={<InviteLanding />} />
      <Route path="/install" element={<><SEOHead title="Install the Sovereign app | Sovereign" description="How to install Sovereign as an app on your device and use the browser extension." canonical="https://sovereignapp.pro/install" /><Install /></>} />
      <Route path="/reviews" element={<><SEOHead title="Customer reviews | Sovereign" description="Reviews written by Sovereign customers. Only approved, genuine reviews are shown." canonical="https://sovereignapp.pro/reviews" /><Reviews /></>} />
      <Route path="/cv-builder" element={<><SEOHead title="CV Builder | Sovereign" description="Build a CV and export it as PDF or DOCX with Sovereign." canonical="https://sovereignapp.pro/cv-builder" /><ProtectedRoute allowGuest><CVBuilder /></ProtectedRoute></>} />
      <Route path="/cvbuilder" element={<Navigate to="/cv-builder" replace />} />
      <Route path="/cv" element={<Navigate to="/cv-builder" replace />} />
      <Route path="/dashboard/builder" element={<ProtectedRoute allowGuest><CVBuilder /></ProtectedRoute>} />
      <Route path="/checkout" element={<Navigate to="/pricing" replace />} />
      <Route path="/checkout/*" element={<Navigate to="/pricing" replace />} />
      <Route path="/buy" element={<Navigate to="/pricing" replace />} />
      <Route path="/buy/*" element={<Navigate to="/pricing" replace />} />
      <Route path="/redeem" element={<Navigate to="/pricing" replace />} />
      <Route path="/pipeline" element={<ProtectedRoute><ApplicationPipeline /></ProtectedRoute>} />
      <Route path="/opportunities" element={<ProtectedRoute><Opportunities /></ProtectedRoute>} />
      <Route path="/career-change" element={<ProtectedRoute><CareerChange /></ProtectedRoute>} />
      <Route path="/b2b" element={<ProtectedRoute><B2BDashboard /></ProtectedRoute>} />
      <Route path="/b2b/talent-pool" element={<ProtectedRoute><TalentPool /></ProtectedRoute>} />
      <Route element={<ProtectedRoute allowGuest><AppShellLayout /></ProtectedRoute>}>
        <Route path="/dashboard" element={<Dashboard />} />
      </Route>
      <Route element={<ProtectedRoute><AppShellLayout /></ProtectedRoute>}>
        <Route path="/apply-queue" element={<ApplyQueue />} />
        <Route path="/organization" element={<Organization />} />
        <Route path="/interview-simulator" element={<InterviewSimulator />} />
        <Route path="/portfolio-builder" element={<PortfolioBuilder />} />
        <Route path="/cv-analyzer" element={<CVAnalyzer />} />
        <Route path="/batch-upload" element={<BatchUpload />} />
        <Route path="/cv-batch-analyzer" element={<SingleFileBatchAnalyzer />} />
        <Route path="/dashboard/evaluator" element={<EvaluatorModule />} />
        <Route path="/dashboard/analyzer" element={<AnalyzerModule />} />
        <Route path="/dashboard/candidates" element={<CandidatePoolPage />} />
        <Route path="/dashboard/command-center" element={<CommandCenter />} />
        <Route path="/dashboard/proposals" element={<ProposalEngineModule />} />
        <Route path="/dashboard/intelligence" element={<IntelligenceHub />} />
        <Route path="/team" element={<TeamWorkspace />} />
        <Route path="/talent-pool" element={<TalentPoolHub />} />
        <Route path="/batch-proposal" element={<BatchProposal />} />
        <Route path="/knowledge-base" element={<KnowledgeBase />} />
        <Route path="/crm" element={<ApplicationsCRM />} />
      </Route>
      <Route path="/share/:shareCode" element={<SharePortal />} />
      <Route path="/settings/billing" element={<ProtectedRoute><Billing /></ProtectedRoute>} />
      {/* The affiliate / referral program was discontinued: old links land on the home page. */}
      <Route path="/ref" element={<Navigate to="/" replace />} />
      <Route path="/fit-score" element={<FitScoreChecker />} />
      <Route path="/cv-job-match" element={<CvJobMatch />} />
      <Route path="/proposal-checker" element={<AcquisitionPage />} />
      <Route path="/freelance-jobs" element={<AcquisitionPage />} />
      <Route path="/upwork-proposal-guide" element={<AcquisitionPage />} />
      <Route path="/upwork-proposal-checker" element={<AcquisitionPage />} />
      <Route path="/fiverr-gig-optimizer" element={<AcquisitionPage />} />
      <Route path="/fiverr-gig-description-guide" element={<AcquisitionPage />} />
      <Route path="/freelance-application-tracker" element={<AcquisitionPage />} />
      <Route path="/freelance-job-application-guide" element={<AcquisitionPage />} />
      <Route path="/proposals-for" element={<ProposalsForPage />} />
      <Route path="/proposals-for/:slug" element={<ProposalsForPage />} />
      <Route path="/affiliates" element={<Navigate to="/" replace />} />
      <Route path="/get-hired-at/:company" element={<GetHiredAtPage />} />
      <Route path="/how-to-get-job-at/:company" element={<HowToGetJobPage />} />
      <Route path="/resume-for/:company/:role" element={<ResumeForPage />} />
      <Route path="/ats-resume-checker/:role" element={<ATSCheckerPage />} />
      <Route path="/best-resume-for/:role" element={<BestResumePage />} />
      <Route path="/upwork-proposal/:profession" element={<UpworkProposalPage />} />
      <Route path="/fiverr-proposal/:profession" element={<FiverrProposalPage />} />
      <Route path="/best-proposal/:profession" element={<BestProposalPage />} />
      <Route path="/acceptance-rate/:company/:role" element={<AcceptanceRatePage />} />
      <Route path="/acceptance-score" element={<AcceptanceScorePage />} />
      <Route path="/p/:token" element={<ProposalView />} />
      <Route path="/proposal/:profession/:language" element={<ProposalLanguagePage />} />
      <Route path="/resume/:role/:language" element={<ResumeLanguagePage />} />
      <Route path="/proposal-template/:profession/:language" element={<ProposalTemplatePage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  </ErrorBoundary>
);

const App = () => {
  const [showSplash, setShowSplash] = useState(() => {
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as any).standalone === true;
    if (!isStandalone) return false;
    return !sessionStorage.getItem("splash_shown");
  });

  const handleSplashComplete = useCallback(() => {
    sessionStorage.setItem("splash_shown", "1");
    setShowSplash(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setShowSplash(false);
      unlockBodyScroll();
    }, BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <ErrorBoundary>
      {/* Visible banner when Supabase env vars are missing — rendered outside all providers
          so it works even when the app fails to initialise. */}
      <EnvConfigBanner />
      <BootSafeguard />
      {showSplash ? <SplashScreen onComplete={handleSplashComplete} /> : null}
      <QueryClientProvider client={queryClient}>
        <LanguageProvider>
          <SessionProvider>
            <PlanProvider>
              <TooltipProvider>
                <Sonner />
                <BrowserRouter>
                  <ErrorBoundary>
                    <ScrollLockGuard />
                    <PoachBridge />
                    <PasswordRecoveryBridge />
                    <PaddleTransactionBridge />
                    <FailSafe />
                    <GrowthBootstrap />
                    <AnalyticsTracker />
                    <AppRoutes />
                    <GuestGateHost />
                    <DevSandbox />
                    <CookieConsent />
                  </ErrorBoundary>
                </BrowserRouter>
              </TooltipProvider>
            </PlanProvider>
          </SessionProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
};

export default App;
