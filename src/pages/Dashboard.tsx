import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { useLanguage } from '@/i18n/LanguageContext';
import { LanguageSelector } from '@/components/LanguageSelector';
import { MobileBottomNav, SwipeablePageWrapper } from '@/components/MobileBottomNav';
import { supabase } from '@/integrations/supabase/client';
import { fetchProfileByAuthId, PROFILE_SELECT_WITH_TIER } from '@/lib/profileQuery';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';
import { useSession } from '@/contexts/SessionContext';
import { usePlan } from '@/contexts/PlanContext';
import { OWNER_EMAIL, SUPERADMIN_PLAN_LABEL, SUPERADMIN_PLAN_TYPE, hasFullWorkspaceAccess } from '@/lib/superadmin';
import { TierBadge } from '@/components/ui/TierBadge';
import { saveProposal, getRecentProposals } from '@/lib/proposals';
import { getDailyLimit, isPaidPlan, isProPlan, canAccessFeature, PLAN_PRICES, isElitePlan, getDownloadLimit, CREDIT_COSTS } from '@/lib/plans';
import { COST_PER_ACTION, hasActionCredits, hasCreditsOrUnlimited, resolveRemainingCredits } from '@/lib/credits';
import { resolveBillingCycle, resolveCreditMeter, resolveFreeAllowances, resolvePlanStatus, resolveSinglePassCount, resolveSpendableCredits, type ProfileLoadState } from '@/lib/dashboardEntitlements';
import { consumePostAuthRedirect } from '@/lib/authRedirect';
import { consumeQuickUploadDocument } from '@/lib/quickUploadHandoff';
import { trackGrowthEvent } from '@/lib/growth/client';
import { recordProductActionAndTrackRepeat, trackEvent } from '@/lib/analytics';
import { freeAllowanceRemaining } from '@/lib/freeAllowance';
import { paidOperationError } from '@/lib/paidOperations';
import { postLiveProposal, readGeneratedText } from '@/lib/liveGenerate';
import { exportProposalAsPDF, exportProposalAsDOCX } from '@/lib/cvExport';
import { ProposalDocumentView } from '@/components/documents/DocumentViews';
import { getDownloadsUsedToday, incrementDownloadsUsed, authorizePremiumDownload } from '@/lib/downloads';
import { FeatureUpgradeModal } from '@/components/FeatureUpgradeModal';
import { InsufficientCreditsModal } from '@/components/credits/InsufficientCreditsModal';
import { PaywallModal } from '@/components/modals/PaywallModal';
import { paywallFromSession, type PaywallKind } from '@/lib/paywall';
import { EliteAnalytics } from '@/components/dashboard/EliteAnalytics';
import { JobRecommendations } from '@/components/dashboard/JobRecommendations';
import { DetailedAnalysisReport } from '@/components/dashboard/DetailedAnalysisReport';
import { CareerRoadmap } from '@/components/dashboard/CareerRoadmap';
import { FeaturePanel } from '@/components/dashboard/FeaturePanel';
import { CVOptimizerModal } from '@/components/dashboard/CVOptimizerModal';
import { JobUrlProposalWorkflow } from '@/components/dashboard/JobUrlProposalWorkflow';
import { UpgradeBanner } from '@/components/dashboard/UpgradeBanner';
import { AppShell } from '@/components/AppShell';
import { ReviewForm } from '@/components/dashboard/ReviewForm';
import { FitScorePanicTester } from '@/components/growth/FitScorePanicTester';
import { ActivationGuide } from '@/components/growth/ActivationGuide';
import { NextBestAction } from '@/components/dashboard/NextBestAction';
import { WritingFeedbackBar } from '@/components/writing/WritingFeedbackBar';
import { buildEvidenceContext } from '@/lib/writingIntelligence';
import { hydrateVoiceProfile, readDeviceVoiceProfile } from '@/lib/writingProfileStore';
import { listSavedCvs } from '@/lib/savedCvStore';
import { makeCode } from '@/lib/sharing/shareLinks';
import { ActivatingPassOverlay } from '@/components/billing/ActivatingPassOverlay';
import { pollBillingActivation } from '@/lib/billing/pollActivation';
import { jobBriefFromHandoff, readHandoffId, requestExtensionHandoff } from '@/lib/extensionHandoff';
import {
  guestRemainingLabel,
  guestCanAct,
  openGuestGate,
  recordGuestAction,
  readGuestDraft,
  clearGuestDraft,
  stashGuestDraft,
} from '@/lib/guestMode';
import { GuestRemainingBadge } from '@/components/auth/GuestRemainingBadge';
import { CreditActivityPanel, type CreditActivityItem, type CreditHistoryStatus } from '@/components/dashboard/CreditActivityPanel';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';

import { ATSAnalyzer } from '@/components/ATSAnalyzer';
import { MonsterScore } from '@/components/MonsterScore';
import { PoachBanner } from '@/components/PoachBanner';
import { ResumeArmorPanel } from '@/components/ResumeArmorPanel';
import { computeMonsterScore } from '@/lib/monsterScore';
import { inspectHiringTarget, takePoachJob } from '@/services/poachingEngine';
import { SegmentSelector, type UserSegment } from '@/components/dashboard/SegmentSelector';
import { FreelanceInputs } from '@/components/dashboard/FreelanceInputs';
import { FreelanceScoreDisplay } from '@/components/dashboard/FreelanceScoreDisplay';
import { asIcon } from '@/lib/safeIcon';
import { OutputLanguageSelector, type CulturalTone } from '@/components/dashboard/OutputLanguageSelector';
import { ToneSelector } from '@/components/dashboard/ToneSelector';
import { FollowUpKit } from '@/components/dashboard/FollowUpKit';
import { SmartMatchPanel } from '@/components/dashboard/SmartMatchPanel';
import { InterviewPrep } from '@/components/dashboard/InterviewPrep';
import { type PlatformType, type ClusterCategory, calculateFreelanceScore, type FreelanceScoreBreakdown } from '@/lib/freelanceClusters';
import { type CompetitiveScoreResult } from '@/lib/competitiveScoring';
import { useAdmin } from '@/hooks/useAdmin';
import { publicUserError } from '@/lib/openaiErrors';
import { User } from '@supabase/supabase-js';
import {
  Plus, FileText, Settings, User as UserIcon, LogOut, Sparkles,
  Copy, Check, RefreshCw, Zap, Loader2, Lock, Download, Shield,
  ArrowRight, Send, Mail, ExternalLink, Building2, Wand2, Share2, Link as LinkIcon, Crown, Coins, Target,
  AlertCircle, RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';


type Profile = {
  full_name: string | null;
  skills: string[] | null;
  experience: string | null;
  hourly_rate: number | null;
  daily_proposals_used: number;
  subscription_plan: string;
  trial_started_at: string | null;
  trial_claimed: boolean;
  onboarding_role: string | null;
  onboarding_experience: string | null;
  onboarding_goal: string | null;
  onboarding_volume: string | null;
  /** Not created by any repository migration: present only on databases that added them by hand. */
  onboarding_platform?: string | null;
  onboarding_rate?: string | null;
  onboarding_industry?: string | null;
  onboarding_completed: boolean;
  career_roadmap: any;
  bonus_credits: number;
  credits_balance: number;
  remaining_credits?: number;
  monthly_credit_limit?: number;
  user_segment?: string | null;
  platform_type?: string | null;
  profession_cluster?: string | null;
  subscription_expires_at?: string | null;
  billing_period?: string | null;
  free_proposals_left?: number | null;
  free_cvs_left?: number | null;
  credits_remaining?: number | null;
  single_pass_credits?: number | null;
  /** True when this object is the in-memory stand-in used after a failed profile read. Its numbers are NOT real. */
  _fallback?: boolean;
};

interface Proposal {
  id: string;
  job_description: string;
  generated_proposal: string;
  status: string;
  created_at: string;
}

/** Ledger rows loaded for the history. Totals are exact only while fewer rows than this exist (the panel says so). */
const CREDIT_ACTIVITY_LIMIT = 500;

const Dashboard = () => {
  const { t, language } = useLanguage();
  /** Small two-language helper for status messages (Turkish when the UI is Turkish, English otherwise). */
  const tt = (en: string, tr: string) => (language === 'tr' ? tr : en);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { session, sessionReady, remainingCredits, isByokUnlimited, hasBYOKAccess, hasB2BAccess, user: sessionUser, displayTier, featureRank, planType, subscriptionStatus, b2bSubscriptionStatus, isTrialActive, trialEndsAt } = useSession();
  const { planLabel: contextPlanLabel, isSuperAdmin: contextSuperAdmin } = usePlan();
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [recentProposals, setRecentProposals] = useState<Proposal[]>([]);
  const [creditActivity, setCreditActivity] = useState<CreditActivityItem[]>([]);
  const [creditActivityStatus, setCreditActivityStatus] = useState<CreditHistoryStatus>('loading');
  const [jobDescription, setJobDescription] = useState('');
  const [generatedProposal, setGeneratedProposal] = useState('');
  const [proposalVariants, setProposalVariants] = useState<Array<{id: string; label: string; badge: string; description: string; text: string}> | null>(null);
  const [activeVariant, setActiveVariant] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const generateLockRef = useRef(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [showCreditsModal, setShowCreditsModal] = useState(false);
  const [paywallKind, setPaywallKind] = useState<Exclude<PaywallKind, 'none'> | null>(null);
  const [downloadsUsed, setDownloadsUsed] = useState(() => getDownloadsUsedToday());
  const [upgradeFeature, setUpgradeFeature] = useState<string>('');
  const [selectedTone, setSelectedTone] = useState<string>('professional');
  const { isAdmin } = useAdmin(user);
  const [showCVOptimizer, setShowCVOptimizer] = useState(false);
  const [activatingPass, setActivatingPass] = useState(false);
  const [activatingMessage, setActivatingMessage] = useState('Activating your pass...');

  useEffect(() => {
    const onRestore = (event: Event) => {
      const draft = (event as CustomEvent<{ kind?: string; jobDescription?: string; generatedProposal?: string; cvText?: string }>).detail;
      if (draft?.jobDescription) setJobDescription(draft.jobDescription);
      if (draft?.generatedProposal) setGeneratedProposal(draft.generatedProposal);
      // A CV draft belongs to the CV builder. Clearing it here would drop the text after sign-in.
      if (draft?.jobDescription || draft?.generatedProposal || draft?.kind === 'proposal') clearGuestDraft();
    };
    window.addEventListener('sovereign:restore-guest-draft', onRestore);
    return () => window.removeEventListener('sovereign:restore-guest-draft', onRestore);
  }, []);

  useEffect(() => {
    const id = readHandoffId(window.location.search);
    if (!id) return;
    let cancelled = false;
    void requestExtensionHandoff(id).then((handoff) => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('handoff');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      if (!handoff || handoff.kind !== 'job') {
        toast.error(tt('The scan from the extension expired. Scan the job again.', 'Eklentiden gelen tarama süresi doldu. İlanı yeniden tarayın.'));
        return;
      }
      const brief = jobBriefFromHandoff(handoff.job);
      if (!brief) return;
      setJobDescription(brief);
      const loaded = handoff.job.title ? tt(`Job loaded: ${handoff.job.title}`, `İlan yüklendi: ${handoff.job.title}`) : tt('Job loaded from the extension.', 'İlan eklentiden yüklendi.');
      if (handoff.intent === 'cover-letter') {
        toast.success(`${loaded} ${tt('Write the cover letter from this job in the proposal workspace.', 'Bu ilan için ön yazıyı teklif alanında yazın.')}`);
      } else {
        toast.success(loaded);
      }
    });
    return () => { cancelled = true; };
  }, []);
  // Segmentation state
  const [userSegment, setUserSegment] = useState<UserSegment | null>(null);
  const [platformType, setPlatformType] = useState<PlatformType | ''>('');
  const [professionCluster, setProfessionCluster] = useState<ClusterCategory | ''>('');
  const [selectedProfession, setSelectedProfession] = useState<string>('');
  const [fieldErrors, setFieldErrors] = useState<{ category?: string; profession?: string }>({});
  const [freelanceScore, setFreelanceScore] = useState<FreelanceScoreBreakdown | null>(null);
  const [competitiveScoreResult, setCompetitiveScoreResult] = useState<CompetitiveScoreResult | null>(null);

  // Output language
  const [outputLanguage, setOutputLanguage] = useState<string>('en');
  const [culturalTone, setCulturalTone] = useState<CulturalTone>('neutral');

  // Auto-fill state
  const [isAutoFilling, setIsAutoFilling] = useState(false);
  const [autoFillApplied, setAutoFillApplied] = useState(false);
  const [autoGenerateTriggered, setAutoGenerateTriggered] = useState(false);

  // Custom profession / specialty (injected into AI system prompt)
  const [customProfession, setCustomProfession] = useState<string>('');

  // ATS Analyzer
  const [showATSAnalyzer, setShowATSAnalyzer] = useState(false);

  const isSuperAdmin =
    hasFullWorkspaceAccess(user) ||
    hasFullWorkspaceAccess(sessionUser) ||
    hasFullWorkspaceAccess(session?.user) ||
    contextSuperAdmin;

  // The plan used for feature gating comes from the SAME resolved tier the badge shows (session -> database),
  // not from a separate guess. Only the owner is mapped to the top plan; a paid plan, a trial or a stored API key
  // does not raise it.
  const currentPlan = (() => {
    if (isSuperAdmin) return SUPERADMIN_PLAN_TYPE;
    let plan: string;
    switch (displayTier?.id) {
      case 'superadmin':
      case 'enterprise':
        plan = SUPERADMIN_PLAN_TYPE;
        break;
      case 'tier_3':
      case 'elite':
        plan = 'elite';
        break;
      case 'tier_2':
      case 'pro':
        plan = 'pro';
        break;
      case 'tier_1':
      case 'standard':
        plan = 'standard';
        break;
      default:
        plan = 'free';
    }
    // A legacy fixed-term plan that has run out is treated as free.
    const expiresAt = profile?.subscription_expires_at;
    if ((plan === 'pro' || plan === 'elite') && expiresAt && new Date() > new Date(expiresAt)) return 'free';
    return plan;
  })();
  const isFreePlan = !isSuperAdmin && !displayTier?.isPaid;
  const proposalsUsed = profile?.daily_proposals_used || 0;
  // The server does not enforce a daily proposal count: it spends credits (see dashboardEntitlements.ts).
  // These two are kept only for the legacy Edge Function usage report further down.
  const dailyLimit = getDailyLimit(currentPlan);
  const hasUnlimitedProposals = dailyLimit === Infinity;

  /** "May skip the credit check" = owner, or a personal key that really is stored. Never just "has an Elite plan". */
  const bypassesCredits = isSuperAdmin || isByokUnlimited;

  const profileState: ProfileLoadState = loading
    ? 'loading'
    : sessionUser && (!profile || profile._fallback)
      ? 'error'
      : 'ready';

  const generationPaywall = () => paywallFromSession({
    isOwner: isSuperAdmin,
    isUnlimited: bypassesCredits,
    planType,
    subscriptionTier: currentPlan,
    subscriptionStatus,
    b2bSubscriptionStatus,
    remainingCredits: profile
      ? resolveSpendableCredits(resolveRemainingCredits(profile), profile as unknown as Record<string, unknown>)
      : (remainingCredits ?? 0),
    isTrialActive,
    trialEndsAt,
    user: sessionUser,
  });

  const txt = t?.dashboard ?? ({} as NonNullable<typeof t>['dashboard']);

  const dashboardUiText = useMemo(() => {
    const copy = {
      en: {
        welcome: 'Welcome back',
        welcomeGuest: 'Welcome',
        memberWorkspace: 'Your workspace is ready. Draft proposals, review your CV, and decide yourself what to send.',
        creditBalance: 'Credit balance',
        buyCredits: 'Buy credits',
        currentPlan: 'Current plan',
        proposalQuota: 'Proposal usage',
        activeMode: 'Active mode',
        desktopReady: 'Desktop-wide layout, mobile-first flow.',
        quickActions: 'Quick actions',
        quickActionsDesc: 'Jump directly to the tool you need.',
        membershipTitle: 'Membership overview',
        membershipDesc: 'Track plan status, remaining limits, and the fastest upgrade path.',
        statusActive: 'Active',
        proposalsRemaining: 'Proposals',
        downloadsRemaining: 'Downloads',
        creditsReady: 'Credits',
        usageToday: 'Today\'s usage',
        monthlyBilling: 'Monthly billing',
        monthlyPlan: 'Monthly billing',
        freePlanHint: 'Unlock more proposal capacity and advanced matching with Pro.',
        proPlanHint: 'Step up to Elite for deeper strategy and outreach features.',
        elitePlanHint: 'You are on the highest tier with the full premium toolkit.',
        upgradeNow: 'See upgrade options',
        topUpNow: 'Top up now',
        startGenerating: 'Create New Proposal',
        startGeneratingDesc: 'Paste a client brief or job listing. Get a draft proposal you can edit before you send it.',
        viewHistory: 'View history',
        viewHistoryDesc: 'Open saved applications and continue from where you left off.',
        editProfile: 'Edit profile',
        editProfileDesc: 'Update your positioning, skills, and pricing details.',
        managePlan: 'Manage plan',
        managePlanDesc: 'Upgrade plan or buy more credits when needed.',
        freelancerMode: 'Freelancer',
        corporateMode: 'Corporate',
        availableNow: 'Available now',
        unlimited: 'Owner entitlement',
        legacyMarker: 'Legacy lifetime plan',
        legacyNote: 'Stored as an old marker, not a credit count',
        paymentProvider: 'Card payments are temporarily unavailable.',
        creditHealthyTitle: 'Credit balance looks strong',
        creditHealthyDesc: 'You have enough credits for smooth generation and exports.',
        creditLowTitle: 'Low credit warning',
        creditLowDesc: 'Your balance is getting low. Add credits soon to avoid interruptions.',
        creditEmptyTitle: 'Credits are exhausted',
        creditEmptyDesc: 'Add credits to continue generating premium outputs without interruptions.',
        statusTrial: 'Trial',
        statusPastDue: 'Payment due',
        statusPaused: 'Paused',
        statusCanceled: 'Canceled',
        statusFree: 'Free plan',
        yearlyBilling: 'Annual billing',
        ownerPlan: 'Owner',
        ownerNote: 'Not charged. Not a credit balance',
        freePlanName: 'Free',
        loading: 'Loading',
        creditsUnavailable: 'Balance could not be read. Retry',
        freeAllowance: 'Free allowance',
        freeProposalsLabel: 'Free proposal',
        freeCvsLabel: 'Free CV',
        howCreditsWork: 'How credits work',
        actionsLeft: (n: number, cost: number) => `${n} actions left (${cost} credits each)`,
        ofLimit: (limit: number) => `monthly limit ${limit.toLocaleString('en-US')}`,
        freeBreakdown: (p: number, c: number) => `${p} proposal · ${c} CV`,
        howCreditsWorkDesc: (cost: number) => `Each proposal or CV generation uses ${cost} credits. Every account has one free proposal and one free CV; credits are only deducted for successful generations.`,
        navPipeline: 'Pipeline',
        switchMode: 'Switch mode',
        segmentFreelancer: '💼 Freelancer',
        segmentCorporate: '🏢 Corporate',
      },
      tr: {
        welcome: 'Tekrar hoş geldin',
        welcomeGuest: 'Hoş geldin',
        memberWorkspace: 'Çalışma alanın hazır. İş ilanlarını analiz et, güçlü teklifler ve CV’ler oluştur, kredilerini tek yerden takip et.',
        creditBalance: 'Kredi bakiyesi',
        buyCredits: 'Kredi satın al',
        currentPlan: 'Mevcut plan',
        proposalQuota: 'Teklif kullanımı',
        activeMode: 'Aktif mod',
        desktopReady: 'Mod değiştir',
        quickActions: 'Hızlı işlemler',
        quickActionsDesc: 'İhtiyacın olan araca doğrudan geç.',
        membershipTitle: 'Üyelik özeti',
        membershipDesc: 'Plan durumunu, kalan haklarını ve yükseltme seçeneklerini buradan takip et.',
        statusActive: 'Aktif',
        statusTrial: 'Deneme sürümü',
        statusPastDue: 'Ödeme bekleniyor',
        statusPaused: 'Duraklatıldı',
        statusCanceled: 'İptal edildi',
        statusFree: 'Ücretsiz plan',
        proposalsRemaining: 'Teklif',
        downloadsRemaining: 'İndirme',
        creditsReady: 'Kredi',
        usageToday: 'Bugünkü kullanım',
        monthlyBilling: 'Aylık faturalama',
        yearlyBilling: 'Yıllık faturalama',
        monthlyPlan: 'Aylık faturalama',
        freePlanHint: 'Daha fazla kredi ve gelişmiş özellikler için bir plan seç.',
        proPlanHint: 'Daha derin strateji ve iletişim araçları için Elite planına geç.',
        elitePlanHint: 'Tüm premium araçlara sahip en üst plandasın.',
        upgradeNow: 'Planları incele',
        topUpNow: 'Kredi yükle',
        startGenerating: 'Yeni teklif oluştur',
        startGeneratingDesc: 'İş ilanını yapıştır; saniyeler içinde sana özel bir teklif hazırla.',
        viewHistory: 'Geçmişi aç',
        viewHistoryDesc: 'Kayıtlı tekliflerini görüntüle ve kaldığın yerden devam et.',
        editProfile: 'Profili düzenle',
        editProfileDesc: 'Uzmanlığını, yeteneklerini ve fiyat bilgilerini güncelle.',
        managePlan: 'Planı yönet',
        managePlanDesc: 'Gerektiğinde planını yükselt veya kredi satın al.',
        freelancerMode: 'Freelancer',
        corporateMode: 'Kurumsal',
        availableNow: 'Şu an kullanılabilir',
        unlimited: 'Yönetici yetkisi',
        legacyMarker: 'Eski ömür boyu plan',
        legacyNote: 'Eski bir işaret olarak saklanır, kredi sayısı değildir',
        ownerPlan: 'Yönetici',
        ownerNote: 'Ücretlendirilmez. Kredi bakiyesi değildir',
        freePlanName: 'Ücretsiz',
        loading: 'Yükleniyor',
        creditsUnavailable: 'Bakiye okunamadı. Yeniden dene',
        freeAllowance: 'Ücretsiz haklar',
        freeProposalsLabel: 'Ücretsiz teklif',
        freeCvsLabel: 'Ücretsiz CV',
        howCreditsWork: 'Krediler nasıl kullanılır?',
        paymentProvider: 'Kart ödemeleri geçici olarak kullanılamıyor.',
        creditHealthyTitle: 'Kredi bakiyen yeterli',
        creditHealthyDesc: 'Teklif ve CV üretimi için yeterli kredin var.',
        creditLowTitle: 'Kredin azalıyor',
        creditLowDesc: 'Kesinti yaşamamak için yakında kredi yüklemeni öneririz.',
        creditEmptyTitle: 'Krediniz tükendi',
        creditEmptyDesc: 'Yeni teklif veya CV üretmeye devam etmek için kredi yükle.',
        navCvBuilder: 'CV oluştur',
        navPipeline: 'Başvuru takibi',
        switchMode: 'Mod değiştir',
        segmentFreelancer: '💼 Freelancer',
        segmentCorporate: '🏢 Kurumsal',
        actionsLeft: (n: number, cost: number) => `${n} işlem hakkı (işlem başına ${cost} kredi)`,
        ofLimit: (limit: number) => `aylık limit ${limit.toLocaleString('tr-TR')}`,
        freeBreakdown: (p: number, c: number) => `${p} teklif · ${c} CV`,
        howCreditsWorkDesc: (cost: number) => `Her teklif veya CV üretimi ${cost} kredi harcar. Hesap başına bir ücretsiz teklif ve bir ücretsiz CV hakkı vardır; yalnızca başarılı üretimlerde kredi düşer.`,
      },
      de: {
        welcome: 'Willkommen zurück',
        welcomeGuest: 'Willkommen',
        memberWorkspace: 'Ihr Mitgliederbereich ist bereit. Analysieren Sie Jobs, erstellen Sie stärkere Vorschläge und verwalten Sie Credits an einem Ort.',
        creditBalance: 'Credit-Guthaben',
        buyCredits: 'Credits kaufen',
        currentPlan: 'Aktueller Plan',
        proposalQuota: 'Proposal-Nutzung',
        activeMode: 'Aktiver Modus',
        desktopReady: 'Breites Desktop-Layout, natürlicher mobiler Hochformatfluss.',
        quickActions: 'Schnellzugriffe',
        quickActionsDesc: 'Direkt zum passenden Tool springen.',
        membershipTitle: 'Mitgliedschaftsübersicht',
        membershipDesc: 'Planstatus, verbleibende Limits und den schnellsten Upgrade-Pfad im Blick behalten.',
        statusActive: 'Aktiv',
        proposalsRemaining: 'Proposals',
        downloadsRemaining: 'Downloads',
        creditsReady: 'Credits',
        usageToday: 'Heutige Nutzung',
        monthlyBilling: 'Monatliche Abrechnung',
        monthlyPlan: 'Monatliche Abrechnung',
        freePlanHint: 'Schalten Sie mit Pro mehr Proposal-Kapazität und besseres Matching frei.',
        proPlanHint: 'Wechseln Sie zu Elite für tiefere Strategie- und Outreach-Funktionen.',
        elitePlanHint: 'Sie nutzen bereits die höchste Stufe mit dem kompletten Premium-Toolkit.',
        upgradeNow: 'Upgrade-Optionen',
        topUpNow: 'Jetzt aufladen',
        startGenerating: 'Jetzt starten',
        startGeneratingDesc: 'Job oder Kundenbriefing einfügen und schnell ein starkes Ergebnis erhalten.',
        viewHistory: 'Verlauf öffnen',
        viewHistoryDesc: 'Gespeicherte Proposals öffnen und nahtlos fortsetzen.',
        editProfile: 'Profil bearbeiten',
        editProfileDesc: 'Positionierung, Skills und Preise aktualisieren.',
        managePlan: 'Plan verwalten',
        managePlanDesc: 'Plan upgraden oder bei Bedarf mehr Credits kaufen.',
        freelancerMode: 'Freelancer',
        corporateMode: 'Unternehmen',
        availableNow: 'Jetzt verfügbar',
        unlimited: 'Inhaberrecht',
        legacyMarker: 'Älterer Lifetime-Plan',
        legacyNote: 'Als alter Marker gespeichert, keine Credit-Anzahl',
        paymentProvider: 'Kartenzahlungen sind vorübergehend nicht verfügbar.',
        creditHealthyTitle: 'Ihr Credit-Guthaben ist solide',
        creditHealthyDesc: 'Sie haben genug Credits für reibungslose Generierung und Exporte.',
        creditLowTitle: 'Warnung: Wenig Credits',
        creditLowDesc: 'Ihr Guthaben wird knapp. Laden Sie bald auf, um Unterbrechungen zu vermeiden.',
        creditEmptyTitle: 'Credits aufgebraucht',
        creditEmptyDesc: 'Laden Sie Credits auf, um Premium-Ausgaben ohne Unterbrechung fortzusetzen.',
        statusTrial: 'Testphase',
        statusPastDue: 'Zahlung ausstehend',
        statusPaused: 'Pausiert',
        statusCanceled: 'Gekündigt',
        statusFree: 'Kostenloser Plan',
        yearlyBilling: 'Jährliche Abrechnung',
        ownerPlan: 'Inhaber',
        ownerNote: 'Nicht berechnet. Kein Guthaben',
        freePlanName: 'Kostenlos',
        loading: 'Wird geladen',
        creditsUnavailable: 'Guthaben konnte nicht gelesen werden. Erneut versuchen',
        freeAllowance: 'Kostenloses Kontingent',
        freeProposalsLabel: 'Kostenloses Proposal',
        freeCvsLabel: 'Kostenloser CV',
        howCreditsWork: 'So funktionieren Credits',
        actionsLeft: (n: number, cost: number) => `${n} Aktionen übrig (je ${cost} Credits)`,
        ofLimit: (limit: number) => `Monatslimit ${limit.toLocaleString('de-DE')}`,
        freeBreakdown: (p: number, c: number) => `${p} Proposal · ${c} CV`,
        howCreditsWorkDesc: (cost: number) => `Jedes Proposal oder jeder CV verbraucht ${cost} Credits. Jedes Konto hat ein kostenloses Proposal und einen kostenlosen CV; Credits werden nur für erfolgreiche Ergebnisse abgezogen.`,
        navPipeline: 'Bewerbungen',
        switchMode: 'Modus wechseln',
        segmentFreelancer: '💼 Freelancer',
        segmentCorporate: '🏢 Unternehmen',
      },
      fr: {
        welcome: 'Bon retour',
        welcomeGuest: 'Bienvenue',
        memberWorkspace: 'Votre espace membre est prêt. Analysez les offres, créez de meilleurs proposals et gérez vos crédits au même endroit.',
        creditBalance: 'Solde de crédits',
        buyCredits: 'Acheter des crédits',
        currentPlan: 'Plan actuel',
        proposalQuota: 'Utilisation des proposals',
        activeMode: 'Mode actif',
        desktopReady: 'Mise en page large sur desktop, fluide en vertical sur mobile.',
        quickActions: 'Accès rapides',
        quickActionsDesc: 'Accédez directement à l\'outil voulu.',
        membershipTitle: 'Aperçu de l\'abonnement',
        membershipDesc: 'Suivez votre plan, vos limites restantes et la meilleure option d\'évolution.',
        statusActive: 'Actif',
        proposalsRemaining: 'Proposals',
        downloadsRemaining: 'Downloads',
        creditsReady: 'Crédits',
        usageToday: 'Utilisation du jour',
        monthlyBilling: 'Facturation mensuelle',
        monthlyPlan: 'Facturation mensuelle',
        freePlanHint: 'Passez à Pro pour plus de capacité et un matching avancé.',
        proPlanHint: 'Passez à Elite pour une stratégie plus poussée et des outils d\'outreach.',
        elitePlanHint: 'Vous utilisez déjà le plus haut niveau avec toute la suite premium.',
        upgradeNow: 'Voir les options',
        topUpNow: 'Recharger maintenant',
        startGenerating: 'Commencer',
        startGeneratingDesc: 'Collez une offre ou un brief client et obtenez vite un résultat solide.',
        viewHistory: 'Voir l\'historique',
        viewHistoryDesc: 'Ouvrez vos proposals enregistrées et reprenez où vous en étiez.',
        editProfile: 'Modifier le profil',
        editProfileDesc: 'Mettez à jour votre positionnement, vos compétences et vos tarifs.',
        managePlan: 'Gérer le plan',
        managePlanDesc: 'Améliorez le plan ou achetez plus de crédits si nécessaire.',
        freelancerMode: 'Freelance',
        corporateMode: 'Entreprise',
        availableNow: 'Disponible maintenant',
        unlimited: 'Droit propriétaire',
        legacyMarker: 'Ancien forfait à vie',
        legacyNote: 'Ancien marqueur, pas un nombre de crédits',
        paymentProvider: 'Les paiements par carte sont temporairement indisponibles.',
        creditHealthyTitle: 'Votre solde de crédits est solide',
        creditHealthyDesc: 'Vous avez assez de crédits pour générer et exporter sans friction.',
        creditLowTitle: 'Alerte crédit faible',
        creditLowDesc: 'Votre solde baisse. Ajoutez bientôt des crédits pour éviter les interruptions.',
        creditEmptyTitle: 'Crédits épuisés',
        creditEmptyDesc: 'Ajoutez des crédits pour continuer à générer des sorties premium sans interruption.',
        statusTrial: 'Essai',
        statusPastDue: 'Paiement en attente',
        statusPaused: 'En pause',
        statusCanceled: 'Annulé',
        statusFree: 'Plan gratuit',
        yearlyBilling: 'Facturation annuelle',
        ownerPlan: 'Propriétaire',
        ownerNote: 'Non facturé. Pas un solde de crédits',
        freePlanName: 'Gratuit',
        loading: 'Chargement',
        creditsUnavailable: 'Solde illisible. Réessayer',
        freeAllowance: 'Quota gratuit',
        freeProposalsLabel: 'Proposal gratuit',
        freeCvsLabel: 'CV gratuit',
        howCreditsWork: 'Fonctionnement des crédits',
        actionsLeft: (n: number, cost: number) => `${n} actions restantes (${cost} crédits chacune)`,
        ofLimit: (limit: number) => `limite mensuelle ${limit.toLocaleString('fr-FR')}`,
        freeBreakdown: (p: number, c: number) => `${p} proposal · ${c} CV`,
        howCreditsWorkDesc: (cost: number) => `Chaque proposal ou CV consomme ${cost} crédits. Chaque compte a un proposal et un CV gratuits ; les crédits ne sont débités que pour les générations réussies.`,
        navPipeline: 'Candidatures',
        switchMode: 'Changer de mode',
        segmentFreelancer: '💼 Freelance',
        segmentCorporate: '🏢 Entreprise',
      },
    };

    return copy[language as keyof typeof copy] || copy.en;
  }, [language]);

  // Credit ledger of the signed-in user (row-level security limits it to their own rows). A failed or timed out read is
  // an explicit error state with a retry, never an empty list that looks like "no activity".
  const fetchCreditActivity = useCallback(async (userId: string) => {
    setCreditActivityStatus((current) => (current === 'ready' ? current : 'loading'));
    const query = (columns: string) => withTimeout(
      supabase
        .from('credit_transactions')
        .select(columns)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(CREDIT_ACTIVITY_LIMIT) as unknown as Promise<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>,
      STARTUP_TIMEOUT_MS * 3,
      null,
    );
    try {
      let result = await query('id, amount, balance_after, created_at, transaction_type, description, reference_type, unit');
      // Databases that do not have the unit column yet (migration not applied): read the older shape.
      if (result?.error && (result.error.code === '42703' || /unit/i.test(result.error.message ?? ''))) {
        result = await query('id, amount, balance_after, created_at, transaction_type, description, reference_type');
      }
      if (!result || result.error) {
        console.warn('Failed to fetch credit activity:', result?.error?.message ?? 'timeout');
        setCreditActivityStatus('error');
        return;
      }
      setCreditActivity((result.data || []) as unknown as CreditActivityItem[]);
      setCreditActivityStatus('ready');
    } catch (err) {
      console.warn('Credit activity fetch error:', err instanceof Error ? err.message : String(err));
      setCreditActivityStatus('error');
    }
  }, []);

  useEffect(() => {
    const ownerId = session?.user?.id || user?.id;
    if (ownerId) void hydrateVoiceProfile(ownerId);
  }, [session?.user?.id, user?.id]);

  // Auth check
  useEffect(() => {

    /** Build a safe fallback profile for newly-registered users. */
    const buildDefaultProfile = (userId: string): Profile => ({
      full_name: null,
      skills: [],
      experience: null,
      hourly_rate: null,
      daily_proposals_used: 0,
      subscription_plan: 'free',
      trial_started_at: null,
      trial_claimed: false,
      onboarding_role: null,
      onboarding_experience: null,
      onboarding_goal: null,
      onboarding_volume: null,
      onboarding_completed: false,
      career_roadmap: null,
      bonus_credits: 0,
      credits_balance: 0,
      remaining_credits: 0,
      monthly_credit_limit: 0,
      _fallback: true,
      user_segment: null,
      platform_type: null,
      profession_cluster: null,
      subscription_expires_at: null,
      billing_period: null,
    });

    /** Fetch profile; if missing (new user / 400) auto-upsert a default row. */
    const fetchOrCreateProfile = async (userId: string, email: string | undefined): Promise<Profile> => {
      if (!userId) return buildDefaultProfile(userId);
      try {
        const { data, error } = await fetchProfileByAuthId<Profile>(userId, '*');

        if (error) {
          console.error('[Sovereign Load Error]:', 'Profile fetch returned error (will create default):', error.message);
        }

        if (data) return data as Profile;

        // No row found — create one so subsequent queries never 400-fail
        const defaultProfile = {
          user_id: userId,
          full_name: email?.split('@')[0] ?? null,
          subscription_plan: 'free',
          daily_proposals_used: 0,
          bonus_credits: 0,
          credits_balance: 0,
          trial_claimed: false,
        };

        const { data: created, error: createErr } = await withTimeout(
          supabase
            .from('profiles')
            .upsert(defaultProfile, { onConflict: 'user_id' })
            .select('id')
            .maybeSingle(),
          STARTUP_TIMEOUT_MS,
          { data: null, error: null },
        );

        if (createErr) {
          console.error('[Sovereign Load Error]:', 'Could not create default profile (non-fatal):', createErr.message);
        }

        if (created) {
          const refreshed = await fetchProfileByAuthId<Profile>(userId, PROFILE_SELECT_WITH_TIER);
          if (refreshed.data) return refreshed.data;
        }

        return buildDefaultProfile(userId);
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'fetchOrCreateProfile error (using in-memory fallback):', err);
        return buildDefaultProfile(userId);
      }
    };

    const watchdog = window.setTimeout(() => {
      setLoading(false);
      setProfile((current) => current ?? buildDefaultProfile(session?.user?.id || ''));
    }, STARTUP_TIMEOUT_MS);

    const checkAuth = async () => {
      if (!sessionReady) return;
      try {
        if (!session?.user?.id) {
          const draft = readGuestDraft();
          if (draft?.jobDescription) setJobDescription(draft.jobDescription);
          if (draft?.generatedProposal) setGeneratedProposal(draft.generatedProposal);
          if (searchParams.get('rewrite') === '1') setShowCVOptimizer(true);
          setLoading(false);
          return;
        }
        setUser(session.user);

        const restoredDraft = readGuestDraft();
        if (restoredDraft?.jobDescription) setJobDescription(restoredDraft.jobDescription);
        if (restoredDraft?.generatedProposal) setGeneratedProposal(restoredDraft.generatedProposal);
        if ((restoredDraft?.jobDescription || restoredDraft?.generatedProposal) && !restoredDraft.cvText) {
          clearGuestDraft();
        }

        // Resume any safe pre-signup intent (e.g. `/pricing?plan=single_pass`) saved before email confirmation.
        const savedRedirect = consumePostAuthRedirect();
        if (savedRedirect) {
          navigate(savedRedirect, { replace: true });
          return;
        }

        const profileData = await fetchOrCreateProfile(session.user.id, session.user.email);
        setProfile(profileData);

        // Restore segment from profile — fall back to onboarding answers for new users
        if (profileData?.user_segment) {
          setUserSegment(profileData.user_segment as UserSegment);
        } else if (profileData?.onboarding_role) {
          // Map onboarding role → freelancer / corporate segment
          const role = profileData.onboarding_role;
          setUserSegment(
            role === 'freelance' || role === 'parttime' ? 'freelancer' : 'corporate',
          );
        }
        if (profileData?.platform_type) {
          setPlatformType(profileData.platform_type as PlatformType);
        } else if (profileData?.onboarding_platform) {
          // Map onboarding platform → platformType
          const platformMap: Record<string, PlatformType> = {
            upwork: 'upwork',
            linkedin: 'direct-client',
            fiverr: 'fiverr',
            other: 'upwork', // sensible default
          };
          const mapped = platformMap[profileData.onboarding_platform];
          if (mapped) setPlatformType(mapped);
        }
        if (profileData?.profession_cluster) {
          setProfessionCluster(profileData.profession_cluster as ClusterCategory);
        }

        await fetchCreditActivity(session.user.id);

        // ── Payment success — poll until the webhook grants the pass ──────
        const paymentParam = searchParams.get('payment');
        if (paymentParam === 'success') {
          const checkoutId = searchParams.get('checkout_id') || searchParams.get('checkoutId');
          setActivatingPass(true);
          setActivatingMessage('Activating your pass...');
          void pollBillingActivation({
            accessToken: session.access_token,
            checkoutId,
            onTick: (status) => setActivatingMessage(status.message || 'Activating your pass...'),
          }).then((status) => {
            setActivatingPass(false);
            if (status.ready) {
              toast.success(tt('Your pass is active. You can generate now.', 'Geçişiniz etkin. Artık üretebilirsiniz.'), { duration: 6000 });
              void fetchCreditActivity(session.user.id);
            } else {
              toast.message(tt('Plan activation is not confirmed yet. Refresh if your plan does not appear.', 'Plan etkinleştirmesi henüz doğrulanmadı. Planınız görünmezse sayfayı yenileyin.'), { duration: 8000 });
            }
            navigate('/dashboard', { replace: true });
          }).catch(() => {
            setActivatingPass(false);
            toast.message(tt('Plan activation is not confirmed yet. Refresh in a moment.', 'Plan etkinleştirmesi henüz doğrulanmadı. Birazdan sayfayı yenileyin.'), { duration: 8000 });
            navigate('/dashboard', { replace: true });
          });
        }

        // The referral program was discontinued: a leftover ?ref= is only cleaned from the URL.
        if (searchParams.get('ref')) {
          navigate('/dashboard', { replace: true });
        }
        if (searchParams.get('rewrite') === '1') {
          setShowCVOptimizer(true);
        }

        try {
          const proposals = await getRecentProposals(session.user.id, 5);
          setRecentProposals(proposals);
        } catch (err) {
          console.warn('Failed to fetch proposals (non-fatal):', err);
        }
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'Dashboard auth/load error:', err);
        setProfile((current) => current ?? buildDefaultProfile(session?.user?.id || ''));
      } finally {
        window.clearTimeout(watchdog);
        setLoading(false);
      }
    };

    void checkAuth();
    return () => window.clearTimeout(watchdog);
  }, [navigate, searchParams, sessionReady, session?.user?.id]);

  // Consume QuickNavUpload job briefs for both guests and signed-in users,
  // including when the user is already on /dashboard.
  useEffect(() => {
    const consumeQuickJob = () => {
      const quickJob = consumeQuickUploadDocument('JOB_POSTINGS');
      if (quickJob?.text) {
        setJobDescription(quickJob.text);
      }
    };
    consumeQuickJob();
    window.addEventListener('sovereign:quick-upload-ready', consumeQuickJob);
    return () => window.removeEventListener('sovereign:quick-upload-ready', consumeQuickJob);
  }, [searchParams]);

  const handleSegmentSelect = useCallback((segment: UserSegment) => {
    setUserSegment((prev) => {
      if (prev === segment) return prev;
      return segment;
    });
    if (user) {
      void supabase.from('profiles').update({ user_segment: segment }).eq('user_id', user.id);
    }
  }, [user]);

  const handlePlatformChange = useCallback((v: PlatformType) => {
    setPlatformType((prev) => (prev === v ? prev : v));
    if (user) {
      void supabase.from('profiles').update({ platform_type: v }).eq('user_id', user.id);
    }
  }, [user]);

  const handleClusterChange = useCallback((v: ClusterCategory) => {
    setProfessionCluster((prev) => {
      if (prev === v) return prev;
      return v;
    });
    setSelectedProfession('');
    setFieldErrors((prev) => {
      if (!prev.category && !prev.profession) return prev;
      return { ...prev, category: undefined, profession: undefined };
    });
    if (user) {
      void supabase.from('profiles').update({ profession_cluster: v }).eq('user_id', user.id);
    }
  }, [user]);

  const handleProfessionChange = useCallback((id: string, label?: string) => {
    setSelectedProfession((prev) => (prev === id ? prev : id));
    if (label) setCustomProfession(label);
    setFieldErrors((prev) => (prev.profession ? { ...prev, profession: undefined } : prev));
  }, []);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/');
  };

  // Auto-fill: AI analyzes job description and fills platform/cluster/tone
  const handleAutoFill = async () => {
    if (!jobDescription.trim() || jobDescription.trim().length < 20) {
      toast.error(tt('Paste a job description first (min 20 characters)', 'Önce bir iş ilanı yapıştırın (en az 20 karakter).'));
      return;
    }
    if (!isProPlan(currentPlan)) {
      setUpgradeFeature('Auto-Fill');
      setShowUpgradeModal(true);
      return;
    }

    setIsAutoFilling(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error(tt('Please sign in to continue.', 'Devam etmek için lütfen giriş yapın.')); return; }

      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/auto-fill-job`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ jobDescription }),
        }
      );

      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error || tt('Auto-fill failed', 'Otomatik doldurma başarısız oldu.'));
        return;
      }

      const { autofill } = result;

      // Apply detected values
      if (autofill.segment) {
        setUserSegment(autofill.segment as UserSegment);
      }
      if (autofill.platformType) {
        setPlatformType(autofill.platformType as PlatformType);
      }
      if (autofill.professionCluster) {
        setProfessionCluster(autofill.professionCluster as ClusterCategory);
      }
      if (autofill.suggestedProfession) {
        setSelectedProfession(autofill.suggestedProfession);
      }
      if (autofill.suggestedTone) {
        setSelectedTone(autofill.suggestedTone);
      }
      if (autofill.detectedLanguage) {
        setOutputLanguage(autofill.detectedLanguage);
      }

      setAutoFillApplied(true);
      setTimeout(() => setAutoFillApplied(false), 3000);

      const confidenceLabel = autofill.confidence > 0.7 ? tt('high', 'yüksek') : autofill.confidence > 0.4 ? tt('medium', 'orta') : tt('low', 'düşük');
      toast.success(tt(`Fields were filled automatically (${confidenceLabel} confidence). Please review them.`, `Alanlar otomatik dolduruldu (güven düzeyi: ${confidenceLabel}). Lütfen kontrol edin.`));

      // Elite: auto-generate after auto-fill
      if (isElitePlan(currentPlan) && !autoGenerateTriggered) {
        setAutoGenerateTriggered(true);
        // Small delay so user sees the auto-fill result
        setTimeout(() => {
          handleGenerate();
        }, 800);
      }
    } catch (err) {
      console.error('Auto-fill error:', err);
      toast.error(tt('Auto-fill failed. Please try again.', 'Otomatik doldurma başarısız oldu. Lütfen tekrar deneyin.'));
    } finally {
      setIsAutoFilling(false);
    }
  };

  const handleGenerate = async () => {
    if (generateLockRef.current) return;
    generateLockRef.current = true;
    try {
    if (!jobDescription.trim()) {
      toast.error(tt('Please enter a job description', 'Lütfen bir iş ilanı girin.'));
      return;
    }

    // Use sessionUser (from SessionContext — always resolved before render) as
    // the canonical auth check. Local `user` state may still be null while the
    // profile fetch is in-flight, which would trigger a false "sign in" wall
    // for already-authenticated users.
    const isGuest = !user && !sessionUser;
    if (isGuest) {
      stashGuestDraft({
        kind: 'proposal',
        path: '/dashboard',
        jobDescription,
        generatedProposal,
      });
      if (!guestCanAct('proposal')) {
        openGuestGate({ kind: 'proposal' });
        return;
      }
    }

    // Credit check — the owner / personal-key exemption is a flag (bypassesCredits); everyone else is checked
    // against the real stored balance here and again, authoritatively, by the server.
    const isUnlimited = bypassesCredits;
    const freeProposals = isGuest ? 0 : freeAllowanceRemaining(profile, 'proposal');
    const usingFreeProposal = !isGuest && !isUnlimited && freeProposals > 0;
    const usingGuestProposal = isGuest && guestCanAct('proposal');
    const effectiveBalance = profile
      ? resolveSpendableCredits(resolveRemainingCredits(profile), profile as unknown as Record<string, unknown>)
      : (remainingCredits ?? 0);
    if (!usingFreeProposal && !usingGuestProposal) {
      const blocked = generationPaywall();
      if (blocked.kind !== 'none') {
        setPaywallKind(blocked.kind);
        return;
      }
      if (!hasCreditsOrUnlimited(effectiveBalance, isUnlimited)) {
        setShowCreditsModal(true);
        return;
      }
    }

    // No client-side "daily proposal cap" here: the server never enforced one, and a made-up cap blocked paying users.
    // The real limits are the free allowance and the credit balance, checked above and again by the server.

    void trackGrowthEvent('proposal_improvement_started', { mode: userSegment || 'freelancer' });
    const wasRefinement = Boolean(generatedProposal.trim());
    setIsGenerating(true);
    setGenerateError(null);
    setProposalVariants(null);
    setActiveVariant('');
    setFreelanceScore(null);
    setCompetitiveScoreResult(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session && !isGuest) {
        openGuestGate({ kind: 'proposal' });
        return;
      }

      const proposalPayload = {
        jobDescription,
        tone: (() => {
          const voice = typeof window !== 'undefined' ? readDeviceVoiceProfile(session?.user?.id || user?.id) : null;
          if (canAccessFeature(currentPlan, 'hasToneOptimization') && selectedTone && selectedTone !== 'professional') return selectedTone;
          if (voice?.enabled) return voice.mode;
          return canAccessFeature(currentPlan, 'hasToneOptimization') ? selectedTone : undefined;
        })(),
        cvText: (() => {
          const ownerId = session?.user?.id || user?.id;
          const saved = ownerId ? listSavedCvs(ownerId)[0]?.text : '';
          if (saved) return saved;
          try { return localStorage.getItem('sovereign_last_cv') || undefined; } catch { return undefined; }
        })(),
        userProfile: profile ? {
          skills: profile?.skills,
          experience: profile?.experience,
          hourly_rate: profile?.hourly_rate,
        } : undefined,
        customProfession: customProfession.trim() || undefined,
        userSegment,
        platformType: userSegment === 'freelancer' ? platformType : undefined,
        professionCluster: userSegment === 'freelancer' ? professionCluster : undefined,
        selectedProfession: userSegment === 'freelancer' ? selectedProfession : undefined,
        outputLanguage: outputLanguage !== 'en' ? outputLanguage : undefined,
        culturalTone: culturalTone !== 'neutral' ? culturalTone : undefined,
      };

      // Exactly one request, to the verified /api/proposal. On ANY failure the
      // operation stops here: no Edge Function fallback, no browser-side OpenAI
      // call, and no retry with a new request id.
      const live = await postLiveProposal(proposalPayload);
      const result: any = live.data;
      const responseOk = live.ok;
      const responseStatus = live.status;
      
      if (!responseOk) {
        console.error('Proposal API error:', responseStatus, result);
        if (responseStatus === 401 && (result?.gate || result?.error === 'guest_limit')) {
          openGuestGate({ kind: 'proposal' });
          return;
        }
        if (String(result?.error || '').includes('Daily limit')) {
          setUpgradeFeature('Monthly Credits');
          setShowUpgradeModal(true);
          return;
        }
        // 402, 409, 429, 5xx, timeout and network failures all end here with a
        // clear message. A client-side "unlimited" flag never overrides a
        // server refusal.
        const failure = paidOperationError(responseStatus, live.error, result);
        setGenerateError(failure.message);
        toast.error(failure.message);
        return;
      }

      const proposalText = readGeneratedText(result, ['proposal', 'proposalText', 'text']);
      if (!proposalText) {
        console.error('No proposal in response:', result);
        toast.error(tt('No proposal was generated. Please try again.', 'Teklif oluşturulamadı. Lütfen tekrar deneyin.'));
        return;
      }

      setGeneratedProposal(proposalText);
      const proposalMeta = {
        source: 'dashboard',
        segment: userSegment || 'freelancer',
        platform: platformType || 'upwork',
        output_language: outputLanguage || 'en',
        is_guest: isGuest,
        used_free_allowance: result?.usedFreeAllowance === true,
      };
      if (wasRefinement) {
        trackEvent('proposal_refined', proposalMeta);
        recordProductActionAndTrackRepeat('proposal', 'refined');
      } else {
        trackEvent('proposal_generated', proposalMeta);
        recordProductActionAndTrackRepeat('proposal', 'generated');
      }
      if (result.freelanceScore) {
        trackEvent('job_analysis_completed', { source: 'dashboard_proposal', segment: userSegment || 'freelancer' });
      }
      // LocalStorage backup — user never loses content even if Supabase is down.
      try { localStorage.setItem('sovereign_last_proposal', proposalText); } catch { /* storage unavailable */ }
      if (isGuest) {
        recordGuestAction('proposal');
        stashGuestDraft({ kind: 'proposal', path: '/dashboard', jobDescription, generatedProposal: proposalText });
      }

      const serverUsedFree = result?.usedFreeAllowance === true;
      const serverCharged = typeof result?.creditsCharged === 'number'
        ? result.creditsCharged > 0
        : typeof result?.creditsRemaining === 'number';
      // What the server reported is the balance. Without a report, nothing is deducted locally for an exempt account
      // (owner / personal key) or a free allowance; only a charge the server confirmed lowers the shown number.
      const balanceBefore = profile ? resolveRemainingCredits(profile) : (remainingCredits ?? 0);
      const nextCredits = usingFreeProposal && (serverUsedFree || !serverCharged)
        ? balanceBefore
        : (typeof result.creditsRemaining === 'number'
          ? result.creditsRemaining
          : balanceBefore);
      let freeProposalsLeft = profile?.free_proposals_left ?? freeProposals;
      // The server ledger is the only place an allowance is spent. The client only
      // mirrors what the server reported and never calls a spend function itself.
      if (usingFreeProposal && serverUsedFree) {
        freeProposalsLeft = Math.max(0, freeProposals - 1);
      }

      if (result.variants && result.variants.length > 0) {
        setProposalVariants(result.variants);
        setActiveVariant(result.variants[0].id);
      }

      // Freelance score — map both legacy and competitive result
      if (result.freelanceScore) {
        setFreelanceScore(result.freelanceScore);
        if (result.freelanceScore.competitiveScore !== undefined) {
          setCompetitiveScoreResult({
            rawScore: result.freelanceScore.rawScore,
            competitiveScore: result.freelanceScore.competitiveScore,
            percentile: result.freelanceScore.percentile,
            interpretation: result.freelanceScore.interpretation,
            competitionLevel: result.freelanceScore.competitionLevel,
            contextLabel: result.freelanceScore.contextLabel,
            optimizedPotential: result.freelanceScore.optimizedPotential,
            competitiveAdjustment: result.freelanceScore.competitiveAdjustment,
            factors: result.freelanceScore.factors,
            suggestions: result.freelanceScore.topSuggestions || [],
          });
        }
      }
      
      if (profile) {
        const updatedProfile = {
          ...profile,
          credits_balance: nextCredits,
          remaining_credits: nextCredits,
          credits_remaining: nextCredits,
          free_proposals_left: freeProposalsLeft,
          daily_proposals_used: result.usage?.used ?? profile?.daily_proposals_used ?? 0,
        };

        setProfile(updatedProfile);
      }
      
      toast.success(txt.proposalGenerated);
      // The charge is recorded by the server; re-read the ledger so the history shows it (and a refund, if any).
      const historyUserId = (user ?? sessionUser)?.id;
      if (historyUserId) void fetchCreditActivity(historyUserId);
    } catch (err: any) {
      const rawMsg = err?.message || err?.toString() || 'Unknown error';
      console.error('[SOVEREIGN_ERR] Dashboard handleGenerate:', rawMsg, err);

      // No fallback of any kind: a failed paid operation stops here with an error.
      const isNetworkError =
        err instanceof TypeError ||
        /fetch|network|CORS|failed to fetch/i.test(rawMsg);
      const raw = isNetworkError
        ? ` (${rawMsg})`
        : ` ${rawMsg}`;
      const msg = publicUserError(raw, isAdmin);
      setGenerateError(msg);
      toast.error(msg);
    } finally {
      setIsGenerating(false);
    }
    } finally {
      generateLockRef.current = false;
    }
  };

  const poachTarget = useMemo(
    () => inspectHiringTarget({ text: jobDescription, title: customProfession }),
    [jobDescription, customProfession],
  );
  const monster = useMemo(
    () => computeMonsterScore({
      jobText: jobDescription,
      proposalText: generatedProposal,
      profile: profile ? { skills: profile.skills || [], experience: profile.experience || '', hourlyRate: profile.hourly_rate } : null,
    }),
    [jobDescription, generatedProposal, profile],
  );

  useEffect(() => {
    const bag = takePoachJob();
    if (!bag?.text) return;
    setJobDescription(bag.text);
    if (bag.title) setCustomProfession(bag.title);
    window.setTimeout(() => {
      document.getElementById('sovereign-generate')?.click();
    }, 250);
  }, []);

  const getActiveProposalText = () => {
    if (proposalVariants && activeVariant) {
      const v = proposalVariants.find(v => v.id === activeVariant);
      return v?.text || generatedProposal;
    }
    return generatedProposal;
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(getActiveProposalText());
    setCopied(true);
    toast.success(txt.copySuccess);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleEmailExport = () => {
    const text = getActiveProposalText();
    if (!text) return;
    const subject = encodeURIComponent('My Application Proposal. Sovereign');
    const body = encodeURIComponent(text);
    window.open(`mailto:?subject=${subject}&body=${body}`, '_self');
    toast.success(txt.emailOpening);
  };

  const handleShareLink = async () => {
    if (!generatedProposal) return;
    if (!user) {
      toast.error(tt('Sign in to create a share link.', 'Paylaşım bağlantısı için giriş yapın.'));
      return;
    }
    try {
      // Generate a unique token
      const token = makeCode();
      
      // Save proposal with share token
      const { error } = await supabase
        .from('proposals')
        .insert({
          user_id: user.id,
          job_description: jobDescription,
          generated_proposal: getActiveProposalText(),
          status: 'approved',
          share_token: token,
        });

      if (error) throw error;

      const shareUrl = `${window.location.origin}/p/${token}`;
      await navigator.clipboard.writeText(shareUrl);
      toast.success(tt('Share link copied to clipboard!', 'Paylaşım bağlantısı panoya kopyalandı.'));
    } catch (err) {
      console.error('Share error:', err);
      toast.error(tt('Failed to create share link', 'Paylaşım bağlantısı oluşturulamadı.'));
    }
  };

  const handleSave = async () => {
    if (!canAccessFeature(currentPlan, 'canSaveHistory')) {
      setUpgradeFeature('Save Proposal History');
      setShowUpgradeModal(true);
      return;
    }

    if (!user || !generatedProposal) return;
    const textToSave = getActiveProposalText();

    try {
      await saveProposal(user.id, jobDescription, textToSave);
      toast.success(txt.saveSuccess);
      
      const proposals = await getRecentProposals(user.id, 5);
      setRecentProposals(proposals);
      
      setJobDescription('');
      setGeneratedProposal('');
    } catch (err) {
      console.error('Save error:', err);
      toast.error(tt('Failed to save proposal', 'Teklif kaydedilemedi.'));
    }
  };

  const handleExport = (proposalText?: string, jobDesc?: string) => {
    const textToExport = proposalText || getActiveProposalText();
    if (!textToExport) return;

    const downloadLimit = getDownloadLimit(currentPlan);
    if (downloadLimit !== Infinity && downloadsUsed >= downloadLimit) {
      setUpgradeFeature('Downloads');
      setShowUpgradeModal(true);
      return;
    }

    const content = `PROPOSAL\n${'='.repeat(50)}\n\n${textToExport}\n\n${'='.repeat(50)}\nGenerated by Sovereign`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proposal-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setDownloadsUsed(incrementDownloadsUsed());
    trackEvent('document_exported', { document_type: 'proposal', format: 'txt', source: 'dashboard' });
    toast.success(txt.proposalDownloaded);
  };

  const handleExportPDF = async () => {
    const textToExport = getActiveProposalText();
    if (!textToExport) return;
    const grant = await authorizePremiumDownload();
    try {
      await exportProposalAsPDF(textToExport, 'proposal', {
        fullName: profile?.full_name || undefined,
        isPaid: grant.watermarkFree,
        type: 'proposal',
      });
    } catch {
      toast.error(tt('PDF download failed. Please try again.', 'PDF indirilemedi. Lütfen tekrar deneyin.'));
      return;
    }
    setDownloadsUsed(incrementDownloadsUsed());
    trackEvent('document_exported', { document_type: 'proposal', format: 'pdf', watermark_free: grant.watermarkFree, source: 'dashboard' });
    toast.success(tt('PDF downloaded!', 'PDF indirildi.'));
  };

  const handleExportDOCX = async () => {
    const textToExport = getActiveProposalText();
    if (!textToExport) return;
    const grant = await authorizePremiumDownload();
    try {
      await exportProposalAsDOCX(textToExport, 'proposal', {
        fullName: profile?.full_name || undefined,
        isPaid: grant.watermarkFree,
        type: 'proposal',
      });
    } catch {
      toast.error(tt('DOCX download failed. Please try again.', 'DOCX indirilemedi. Lütfen tekrar deneyin.'));
      return;
    }
    setDownloadsUsed(incrementDownloadsUsed());
    trackEvent('document_exported', { document_type: 'proposal', format: 'docx', watermark_free: grant.watermarkFree, source: 'dashboard' });
    toast.success(tt('DOCX downloaded!', 'DOCX indirildi.'));
  };

  if ((loading || !sessionReady) && !profile) {
    return (
      <div className="min-h-screen bg-background px-4 py-8">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-muted" />
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="h-28 animate-pulse rounded-2xl bg-muted" />
            <div className="h-28 animate-pulse rounded-2xl bg-muted" />
            <div className="h-28 animate-pulse rounded-2xl bg-muted" />
          </div>
          <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        </div>
      </div>
    );
  }

  // Show segment selector if not chosen yet
  if (!userSegment) {
    const segmentSpendable = profile
      ? resolveSpendableCredits(resolveRemainingCredits(profile), profile as unknown as Record<string, unknown>)
      : (remainingCredits || 0);
    return (
      <AppShell user={user ?? sessionUser} plan={currentPlan} creditsBalance={segmentSpendable || remainingCredits || 0}>
        <div className="min-h-screen bg-background">
          {!sessionUser && !user && (
            <div className="border-b border-amber-400/20 bg-amber-500/10 px-4 py-2 text-center text-sm text-amber-100">
              Guest mode. {guestRemainingLabel('proposal')}. Sign in to keep going.
            </div>
          )}
          <SegmentSelector onSelect={handleSegmentSelect} />
        </div>
      </AppShell>
    );
  }

  const isFreelancer = userSegment === 'freelancer';
  // One source for every number on this screen: the profile row read from the database (or the owner marker).
  // The owner is the only account shown as unlimited; nobody else gets "unlimited" from a plan, trial or stored key.
  const singlePassCount = profile && !profile._fallback
    ? resolveSinglePassCount(profile as unknown as Record<string, unknown>)
    : 0;
  const monthlyCredits = profile && !profile._fallback ? resolveRemainingCredits(profile) : null;
  const profileCredits = profile && !profile._fallback
    ? resolveSpendableCredits(monthlyCredits ?? 0, profile as unknown as Record<string, unknown>)
    : null;
  const creditMeter = resolveCreditMeter({
    state: profileState,
    isOwner: isSuperAdmin,
    balance: profileCredits,
    limit: profile?.monthly_credit_limit,
  });
  const currentCredits = creditMeter.kind === 'limited' ? creditMeter.balance : 0;
  const maxCredits = creditMeter.kind === 'limited' ? (creditMeter.limit ?? 0) : 0;
  const freeAllowances = profileState === 'ready' ? resolveFreeAllowances(profile as unknown as Record<string, unknown>) : null;
  const planLabel = isSuperAdmin ? dashboardUiText.ownerPlan : (displayTier?.label || dashboardUiText.freePlanName);
  const planStatus = resolvePlanStatus({
    isOwner: isSuperAdmin,
    isPaid: Boolean(displayTier?.isPaid),
    subscriptionStatus,
    isTrialActive,
  });
  const billingCycle = resolveBillingCycle(profile?.billing_period, Boolean(displayTier?.isPaid) && !isSuperAdmin);
  const billingLabel = billingCycle === 'monthly'
    ? dashboardUiText.monthlyBilling
    : billingCycle === 'yearly'
      ? dashboardUiText.yearlyBilling
      : null;
  const statusLabels: Record<typeof planStatus, string> = {
    active: dashboardUiText.statusActive,
    trial: dashboardUiText.statusTrial,
    past_due: dashboardUiText.statusPastDue,
    paused: dashboardUiText.statusPaused,
    canceled: dashboardUiText.statusCanceled,
    free: dashboardUiText.statusFree,
  };
  const membershipHint = isElitePlan(currentPlan)
    ? dashboardUiText.elitePlanHint
    : currentPlan === 'pro'
      ? dashboardUiText.proPlanHint
      : dashboardUiText.freePlanHint;
  const guestProposalAvailable = !sessionUser && !user && guestCanAct('proposal');
  const guestCvAvailable = !sessionUser && !user && guestCanAct('cv');
  const guestAllowanceAvailable = guestProposalAvailable || guestCvAvailable;
  const hasFreeAccountAllowance = Boolean(freeAllowances && (freeAllowances.proposals + freeAllowances.cvs) > 0);
  const creditAlert = creditMeter.kind !== 'limited' || bypassesCredits || guestAllowanceAvailable || (creditMeter.level === 'empty' && hasFreeAccountAllowance)
    ? null
    : creditMeter.level === 'empty'
      ? { title: dashboardUiText.creditEmptyTitle, description: dashboardUiText.creditEmptyDesc, className: 'border-destructive/30 bg-destructive/10' }
      : creditMeter.level === 'low'
        ? { title: dashboardUiText.creditLowTitle, description: dashboardUiText.creditLowDesc, className: 'border-primary/20 bg-primary/10' }
        : null;
  const outOfAllowance = profileState === 'ready' && !bypassesCredits && !guestAllowanceAvailable && creditMeter.kind === 'limited'
    && creditMeter.actionsLeft < 1 && (freeAllowances?.proposals ?? 0) < 1;
  // Kept for the child components below that still receive a plain number.
  const creditsBalance = currentCredits;
  const quickActions = [
    {
      title: dashboardUiText.startGenerating,
      description: dashboardUiText.startGeneratingDesc,
      to: '#workspace',
      icon: Send,
      isAnchor: true,
    },
    {
      title: dashboardUiText.viewHistory,
      description: dashboardUiText.viewHistoryDesc,
      to: '/proposals',
      icon: FileText,
    },
    {
      title: dashboardUiText.editProfile,
      description: dashboardUiText.editProfileDesc,
      to: '/profile',
      icon: Settings,
    },
    {
      title: dashboardUiText.managePlan,
      description: dashboardUiText.managePlanDesc,
      to: '/pricing',
      icon: Zap,
    },
  ];

  return (
    <AppShell user={user ?? sessionUser} plan={currentPlan} creditsBalance={creditsBalance}>
    <ActivatingPassOverlay open={activatingPass} message={activatingMessage} />
    <div className="min-h-screen bg-background">
      {!sessionUser && !user && (
        <div className="border-b border-amber-400/20 bg-amber-500/10 px-4 py-2 text-center text-sm text-amber-100">
          Guest mode. {guestRemainingLabel('proposal')}. Sign in to keep going.
        </div>
      )}

      {/* Main Content */}
      <main className="container mx-auto min-w-0 px-4 py-6 pb-24 lg:pb-8 space-y-6">
        <ActivationGuide />
        <NextBestAction />

        <section className="max-w-6xl mx-auto">
          <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
            <div className="relative overflow-hidden rounded-3xl border border-border bg-gradient-to-br from-card via-card to-accent/30 p-6 lg:p-8">
              <div className="hero-glow -top-40 right-[-12rem] opacity-60" />
              <div className="relative z-10">
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                    {dashboardUiText.availableNow}
                  </span>
                  <span className="inline-flex items-center rounded-full border border-border bg-background/60 px-3 py-1 text-xs font-medium text-muted-foreground">
                    {isFreelancer ? dashboardUiText.freelancerMode : dashboardUiText.corporateMode}
                  </span>
                </div>

                <h1 className="text-2xl font-semibold tracking-tight text-white/90 sm:text-3xl lg:text-4xl flex flex-wrap items-center gap-3">
                  <span>{(!sessionUser && !user ? (dashboardUiText?.welcomeGuest ?? 'Welcome') : (dashboardUiText?.welcome ?? 'Welcome back'))}{typeof profile?.full_name === 'string' && profile.full_name.trim() ? `, ${profile.full_name.trim().split(' ')[0]}` : ''} 👋</span>
                  {displayTier ? <TierBadge tier={displayTier} className="text-[11px] px-3 py-1" /> : null}
                </h1>
                {/* Personalised subtitle. uses onboarding answers when available */}
                <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
                  {(() => {
                    const role = profile?.onboarding_role;
                    const platform = profile?.onboarding_platform;
                    const industry = profile?.onboarding_industry;
                    const goal = profile?.onboarding_goal;

                    if (language === 'en' && (role || platform || industry)) {
                      const platformLabel: Record<string, string> = {
                        upwork: 'Upwork', linkedin: 'LinkedIn', fiverr: 'Fiverr', other: 'your platform',
                      };
                      const industryLabel: Record<string, string> = {
                        tech: 'tech & software', design: 'design & creative',
                        marketing: 'marketing & content', other: 'your industry',
                      };
                      const goalLabel: Record<string, string> = {
                        responses: 'more client responses', standout: 'standing out from competitors',
                        writing: 'faster proposal writing', opportunities: 'finding the right opportunities',
                      };
                      const parts: string[] = [];
                      if (platform && platformLabel[platform]) parts.push(`optimised for ${platformLabel[platform]}`);
                      if (industry && industryLabel[industry]) parts.push(`${industryLabel[industry]} focus`);
                      if (goal && goalLabel[goal]) parts.push(`${goalLabel[goal]}`);
                      const tailored = parts.length ? `Tailored for ${parts.join(' · ')}.` : '';
                      return `Your workspace is ready. ${tailored} Draft proposals, review them, and track your pipeline. All in one place.`;
                    }
                    return dashboardUiText.memberWorkspace;
                  })()}
                </p>

                <div className="mt-6 grid gap-3 sm:grid-cols-3" data-testid="dashboard-summary">
                  <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="dashboard-credit-card">
                    <p className="text-xs font-medium text-muted-foreground">{dashboardUiText.creditBalance}</p>
                    {creditMeter.kind === 'loading' ? (
                      <div className="mt-3 h-7 w-20 animate-pulse rounded bg-muted" aria-label={dashboardUiText.loading} />
                    ) : creditMeter.kind === 'unavailable' ? (
                      <>
                        <p className="mt-2 text-2xl font-semibold text-muted-foreground">–</p>
                        <button
                          type="button"
                          onClick={() => window.location.reload()}
                          className="mt-1 text-[11px] text-primary underline underline-offset-2"
                        >
                          {dashboardUiText.creditsUnavailable}
                        </button>
                      </>
                    ) : creditMeter.kind === 'owner' ? (
                      <>
                        <p className="mt-2 text-lg font-semibold text-emerald-400">{dashboardUiText.unlimited}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">{dashboardUiText.ownerNote}</p>
                      </>
                    ) : creditMeter.kind === 'legacy_marker' ? (
                      <>
                        <p className="mt-2 text-lg font-semibold text-foreground">{dashboardUiText.legacyMarker}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">{dashboardUiText.legacyNote}</p>
                      </>
                    ) : (
                      <>
                        <p className={`mt-2 text-2xl font-semibold tabular-nums ${creditMeter.level === 'empty' && !hasFreeAccountAllowance && singlePassCount < 1 ? 'text-destructive' : 'text-foreground'}`}>
                          {creditMeter.balance.toLocaleString()}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {creditMeter.level === 'empty' && hasFreeAccountAllowance
                            ? tt(
                                `Free allowance ready · ${COST_PER_ACTION} credits / generation after free runs`,
                                `Ücretsiz hak hazır · Ücretsiz hak sonrası ${COST_PER_ACTION} kredi / üretim`,
                              )
                            : dashboardUiText.actionsLeft(creditMeter.actionsLeft, COST_PER_ACTION)}
                          {creditMeter.limit ? ` · ${dashboardUiText.ofLimit(creditMeter.limit)}` : ''}
                        </p>
                        {singlePassCount > 0 && (
                          <p className="mt-1 text-[11px] font-medium text-amber-400" data-testid="dashboard-single-pass-badge">
                            {tt(
                              `Monthly: ${(monthlyCredits ?? 0).toLocaleString()} · Single Pass: ${singlePassCount} (${singlePassCount * COST_PER_ACTION} credits)`,
                              `Aylık: ${(monthlyCredits ?? 0).toLocaleString()} · Single Pass: ${singlePassCount} (${singlePassCount * COST_PER_ACTION} kredi)`,
                            )}
                          </p>
                        )}
                        {creditMeter.percent !== null && (
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full rounded-full transition-all ${creditMeter.level === 'empty' && !hasFreeAccountAllowance ? 'bg-destructive' : creditMeter.level === 'low' ? 'bg-amber-500' : 'bg-primary'}`}
                              style={{ width: `${creditMeter.percent}%` }}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="dashboard-plan-card">
                    <p className="text-xs font-medium text-muted-foreground">{dashboardUiText.currentPlan}</p>
                    {profileState === 'loading' && !isSuperAdmin ? (
                      <div className="mt-3 h-7 w-24 animate-pulse rounded bg-muted" aria-label={dashboardUiText.loading} />
                    ) : (
                      <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground">{planLabel}</p>
                    )}
                  </div>
                  <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="dashboard-free-card">
                    <p className="text-xs font-medium text-muted-foreground">{dashboardUiText.freeAllowance}</p>
                    {isSuperAdmin ? (
                      <p className="mt-2 text-2xl font-semibold text-foreground">–</p>
                    ) : freeAllowances ? (
                      <>
                        <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
                          {freeAllowances.proposals + freeAllowances.cvs}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {dashboardUiText.freeBreakdown(freeAllowances.proposals, freeAllowances.cvs)}
                        </p>
                      </>
                    ) : profileState === 'loading' ? (
                      <div className="mt-3 h-7 w-12 animate-pulse rounded bg-muted" aria-label={dashboardUiText.loading} />
                    ) : (
                      <p className="mt-2 text-2xl font-semibold text-muted-foreground">–</p>
                    )}
                  </div>
                </div>
                <div className="mt-6 flex flex-wrap gap-3">
                  <a href="#workspace">
                    <Button variant="gold" size="lg">
                      <Send className="w-4 h-4 mr-2" />
                      {dashboardUiText.startGenerating}
                    </Button>
                  </a>
                  <Button variant="outline" size="lg" onClick={() => setShowCVOptimizer(true)}>
                    <Wand2 className="w-4 h-4 mr-2" />
                    {tt('Optimize CV', 'CV Optimize Et')}
                  </Button>
                  <Link to="/pricing">
                    <Button variant="ghost" size="lg">
                      <Zap className="w-4 h-4 mr-2" />
                      {dashboardUiText.buyCredits}
                    </Button>
                  </Link>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <Card className="overflow-hidden rounded-3xl border-border bg-card">
                <CardHeader className="pb-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <CardTitle className="text-lg text-foreground">{dashboardUiText.membershipTitle}</CardTitle>
                      <CardDescription className="mt-1">{dashboardUiText.membershipDesc}</CardDescription>
                    </div>
                    <div className="rounded-2xl border border-primary/20 bg-primary/10 p-3 text-primary">
                      <Crown className="w-5 h-5" />
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={planStatus === 'active' || planStatus === 'trial' ? 'default' : 'secondary'}
                      className="gap-1 px-3 py-1 text-xs font-medium"
                      data-testid="dashboard-status-chip"
                    >
                      <span>{statusLabels[planStatus]}</span>
                    </Badge>
                    {displayTier && !isSuperAdmin ? (
                      <Badge variant="outline" className="px-3 py-1 text-xs font-medium border-0">
                        <TierBadge tier={displayTier} />
                      </Badge>
                    ) : null}
                    {billingLabel ? (
                      <Badge variant="secondary" className="px-3 py-1 text-xs font-medium">
                        {billingLabel}
                      </Badge>
                    ) : null}
                  </div>

                  {!isSuperAdmin && freeAllowances && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="min-w-0 rounded-2xl border border-border bg-background/60 p-3">
                        <p className="truncate text-xs text-muted-foreground">{dashboardUiText.freeProposalsLabel}</p>
                        <p className="mt-1.5 text-lg font-semibold tabular-nums text-foreground">{freeAllowances.proposals}</p>
                      </div>
                      <div className="min-w-0 rounded-2xl border border-border bg-background/60 p-3">
                        <p className="truncate text-xs text-muted-foreground">{dashboardUiText.freeCvsLabel}</p>
                        <p className="mt-1.5 text-lg font-semibold tabular-nums text-foreground">{freeAllowances.cvs}</p>
                      </div>
                    </div>
                  )}

                  {creditAlert && (
                    <div className={`rounded-2xl border p-4 ${creditAlert.className}`} data-testid="dashboard-credit-alert">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-foreground">{creditAlert.title}</p>
                          <p className="mt-1 text-sm text-muted-foreground">{creditAlert.description}</p>
                          <p className="mt-2 text-xs text-muted-foreground">{dashboardUiText.paymentProvider}</p>
                        </div>
                        <Link to="/pricing">
                          <Button variant="gold" size="sm">
                            <Zap className="mr-2 h-4 w-4" />
                            {dashboardUiText.topUpNow}
                          </Button>
                        </Link>
                      </div>
                    </div>
                  )}

                  <div className="rounded-2xl border border-border bg-background/40 p-4">
                    <p className="text-sm font-semibold text-foreground">{dashboardUiText.howCreditsWork}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{dashboardUiText.howCreditsWorkDesc(COST_PER_ACTION)}</p>
                  </div>
                  <div className="rounded-2xl border border-primary/20 bg-primary/10 p-4">
                    <p className="text-sm font-medium text-foreground">{membershipHint}</p>
                    {!isElitePlan(currentPlan) && (
                      <div className="mt-3">
                        <Link to="/pricing">
                          <Button variant="gold" size="sm">
                            <Zap className="mr-2 h-4 w-4" />
                            {dashboardUiText.upgradeNow}
                          </Button>
                        </Link>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <div className="rounded-3xl border border-border bg-card p-6">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground">{dashboardUiText.quickActions}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{dashboardUiText.quickActionsDesc}</p>
                  </div>
                  <div className="rounded-2xl border border-primary/20 bg-primary/10 p-3 text-primary">
                    <Sparkles className="w-5 h-5" />
                  </div>
                </div>

                <div className="mt-5 grid gap-3">
                  {quickActions.map((action) => {
                    const Icon = asIcon(action.icon);

                    if (action.isAnchor) {
                      return (
                        <a
                          key={action.title}
                          href={action.to}
                          className="group rounded-2xl border border-border bg-background/60 p-4 transition-all hover:border-primary/40 hover:bg-accent/40"
                        >
                          <div className="flex items-start gap-3">
                            <div className="rounded-xl bg-primary/10 p-2 text-primary">
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-foreground">{action.title}</p>
                              <p className="mt-1 text-sm text-muted-foreground">{action.description}</p>
                            </div>
                            <ArrowRight className="w-4 h-4 text-muted-foreground transition-transform group-hover:translate-x-1" />
                          </div>
                        </a>
                      );
                    }

                    return (
                      <Link
                        key={action.title}
                        to={action.to}
                        className="group rounded-2xl border border-border bg-background/60 p-4 transition-all hover:border-primary/40 hover:bg-accent/40"
                      >
                        <div className="flex items-start gap-3">
                          <div className="rounded-xl bg-primary/10 p-2 text-primary">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-foreground">{action.title}</p>
                            <p className="mt-1 text-sm text-muted-foreground">{action.description}</p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-muted-foreground transition-transform group-hover:translate-x-1" />
                        </div>
                      </Link>
                    );
                  })}
                </div>

                <div className="mt-5 rounded-2xl border border-border bg-background/60 p-4">
                  <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{dashboardUiText.activeMode}</p>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <p className="text-lg font-semibold text-foreground">
                      {isFreelancer ? dashboardUiText.freelancerMode : dashboardUiText.corporateMode}
                    </p>
                    <button
                      onClick={() => setUserSegment(null)}
                      className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {dashboardUiText.switchMode}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-6xl mx-auto">
          <CreditActivityPanel
            meter={creditMeter}
            status={creditActivityStatus}
            items={creditActivity}
            rowLimit={CREDIT_ACTIVITY_LIMIT}
            guestProposalAvailable={guestProposalAvailable}
            onRetry={() => { const uid = (user ?? sessionUser)?.id; if (uid) void fetchCreditActivity(uid); }}
          />
        </section>

        {user ? (
          <section className="max-w-5xl mx-auto mb-6">
            <FitScorePanicTester variant="dashboard" signedIn />
          </section>
        ) : null}

        {/* Page Title + CV Optimize Button */}
        <div id="workspace" className="text-center mb-6 scroll-mt-24">
          <h1 className="text-xl md:text-2xl font-bold text-foreground mb-3">
            {isFreelancer ? txt.freelanceTitle : txt.analyzeTitle}
          </h1>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const guest = !user && !sessionUser;
              if (guest) {
                if (!guestCanAct('cv')) {
                  stashGuestDraft({ kind: 'cv', path: '/dashboard' });
                  openGuestGate({ kind: 'cv' });
                  return;
                }
                setShowCVOptimizer(true);
                return;
              }
              const freeCvs = freeAllowanceRemaining(profile, 'cv');
              if (freeCvs < 1) {
                const blockedOptimize = generationPaywall();
                if (blockedOptimize.kind !== 'none') {
                  setPaywallKind(blockedOptimize.kind);
                  return;
                }
                if (!hasCreditsOrUnlimited(resolveRemainingCredits(profile), bypassesCredits)) {
                  setShowCreditsModal(true);
                  return;
                }
              }
              setShowCVOptimizer(true);
            }}
            className="gap-2 border-primary/30 text-primary hover:bg-primary/10"
          >
            <Sparkles className="w-4 h-4" />
            {txt.optimizeCV}
          </Button>
        </div>

        {/* Free Plan Upgrade Teaser */}
        {isFreePlan && (
          <div className="max-w-5xl mx-auto mb-6">
            <div className="relative rounded-xl border border-primary/20 bg-gradient-to-r from-primary/5 via-card to-primary/5 p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <Zap className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {txt.upgradeProMsg}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {dashboardUiText.freePlanHint}
                  </p>
                </div>
              </div>
              <Button variant="gold" size="sm" onClick={() => { setShowUpgradeModal(true); setUpgradeFeature('Pro Plan'); }}>
                {txt.upgradeBtn}
                <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </div>
        )}

        {/* Guided Job URL -> Job-Specific Proposal Workflow */}
        <div className="max-w-5xl mx-auto">
          <JobUrlProposalWorkflow
            userId={(user ?? sessionUser)?.id || null}
            userEmail={(user ?? sessionUser)?.email || null}
            userProfile={profile ? {
              fullName: profile.full_name,
              profession: customProfession || selectedProfession || profile.onboarding_role || null,
              bio: profile.onboarding_experience || null,
              skills: profile.skills,
              experience: profile.experience,
              portfolioProjects: Array.isArray((profile as unknown as { portfolio_projects?: unknown[] }).portfolio_projects)
                ? ((profile as unknown as { portfolio_projects?: Array<{ title?: string; description?: string; outcome?: string; url?: string }> }).portfolio_projects ?? [])
                : [],
              hourlyRate: profile.hourly_rate,
            } : null}
            outputLanguage={outputLanguage}
            culturalTone={culturalTone}
            platformType={platformType}
            canGenerate={!outOfAllowance}
            onSyncDashboard={(payload) => {
              if (payload.jobDescription !== undefined) setJobDescription(payload.jobDescription);
              if (payload.generatedProposal !== undefined) setGeneratedProposal(payload.generatedProposal);
              if (payload.platformType) setPlatformType(payload.platformType as PlatformType);
            }}
            onCreditsUpdated={({ creditsRemaining, usedFreeAllowance }) => {
              if (profile) {
                const nextCredits = typeof creditsRemaining === 'number'
                  ? creditsRemaining
                  : resolveRemainingCredits(profile);
                const nextFree = usedFreeAllowance
                  ? Math.max(0, (profile.free_proposals_left ?? 0) - 1)
                  : (profile.free_proposals_left ?? 0);
                setProfile({
                  ...profile,
                  credits_balance: nextCredits,
                  remaining_credits: nextCredits,
                  credits_remaining: nextCredits,
                  free_proposals_left: nextFree,
                });
              }
              const historyUserId = (user ?? sessionUser)?.id;
              if (historyUserId) void fetchCreditActivity(historyUserId);
            }}
            onInsufficientCredits={() => setShowCreditsModal(true)}
            onRequireAuth={() => navigate('/auth?next=%2Fdashboard')}
          />
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl mx-auto">
          {/* Left: Input */}
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-5">
              {/* Freelance-specific inputs */}
              {isFreelancer && (
                <div className="mb-4 pb-4 border-b border-border">
                  <FreelanceInputs
                    platformType={platformType}
                    professionCluster={professionCluster}
                    selectedProfession={selectedProfession}
                    errors={{
                      category: professionCluster ? undefined : fieldErrors.category,
                      profession: selectedProfession ? undefined : fieldErrors.profession,
                    }}
                    onPlatformChange={handlePlatformChange}
                    onClusterChange={handleClusterChange}
                    onProfessionChange={handleProfessionChange}
                  />
                </div>
              )}

              {/* Profession / specialty. corporate only (freelancer uses FreelanceInputs chips) */}
              {!isFreelancer && (
              <div className="mb-4 pb-4 border-b border-border">
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block flex items-center gap-1.5">
                  <Wand2 className="w-3 h-3" />
                  Your Profession / Specialty
                  <span className="ml-1 text-[10px] text-muted-foreground/60">(adapts tone & terminology)</span>
                </label>
                <input
                  type="text"
                  value={customProfession}
                  onChange={(e) => setCustomProfession(e.target.value)}
                  placeholder='e.g. Full-stack Developer, Gastronomy Specialist, B2B Sales Consultant…'
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                {/* Quick-select suggestion chips */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    'Full-stack Developer', 'UI/UX Designer', 'Copywriter', 'SEO Specialist',
                    'Digital Marketer', 'Data Analyst', 'Video Editor', 'Chef / Gastronomy',
                    'B2B Sales Consultant', 'Graphic Designer', 'Product Manager', 'DevOps Engineer',
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setCustomProfession(chip)}
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        customProfession === chip
                          ? 'border-primary/60 bg-primary/15 text-primary'
                          : 'border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground'
                      }`}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
              )}

              <label className="text-sm font-medium text-foreground mb-3 flex items-center justify-between">
                <span>{isFreelancer ? txt.clientBrief : txt.inputLabel}</span>
                {isProPlan(currentPlan) && (
                  <button
                    onClick={handleAutoFill}
                    disabled={isAutoFilling || !jobDescription.trim()}
                    className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full transition-all ${
                      autoFillApplied
                        ? 'bg-green-500/20 text-green-500'
                        : isAutoFilling
                        ? 'bg-muted text-muted-foreground'
                        : 'bg-primary/10 text-primary hover:bg-primary/20'
                    }`}
                  >
                    {isAutoFilling ? (
                      <><Loader2 className="w-3 h-3 animate-spin" /> {txt.autoFilling}</>
                    ) : autoFillApplied ? (
                      <><Check className="w-3 h-3" /> {txt.autoFilled}</>
                    ) : (
                      <><Wand2 className="w-3 h-3" /> {txt.autoFill}</>
                    )}
                  </button>
                )}
                {!isProPlan(currentPlan) && (
                  <button
                    onClick={() => { setUpgradeFeature('Auto-Fill'); setShowUpgradeModal(true); }}
                    className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full bg-muted text-muted-foreground hover:text-foreground transition-all"
                  >
                    <Lock className="w-3 h-3" />
                    <Wand2 className="w-3 h-3" />
                    {txt.autoFill}
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/20 text-primary font-medium">Pro</span>
                  </button>
                )}
              </label>
              <div className="mb-3">
                <PoachBanner target={poachTarget} busy={isGenerating} onDeploy={handleGenerate} />
              </div>
              <Textarea
                placeholder={isFreelancer ? txt.clientBriefPlaceholder : txt.inputPlaceholder}
                value={jobDescription}
                onChange={(e) => {
                  setJobDescription(e.target.value);
                  setAutoGenerateTriggered(false);
                }}
                onPaste={(e) => {
                  // Elite: auto-trigger auto-fill after paste
                  if (isElitePlan(currentPlan)) {
                    setTimeout(() => {
                      handleAutoFill();
                    }, 300);
                  }
                }}
                className="min-h-[250px] resize-none text-sm"
              />

              {/* Output Language Selector */}
              <div className="mt-3">
                <OutputLanguageSelector
                  plan={currentPlan}
                  selectedLanguage={outputLanguage}
                  culturalTone={culturalTone}
                  onLanguageChange={setOutputLanguage}
                  onCulturalToneChange={setCulturalTone}
                />
              </div>

              {/* Tone Selector - Pro/Elite only */}
              {canAccessFeature(currentPlan, 'hasToneOptimization') && (
                <ToneSelector
                  selectedTone={selectedTone}
                  onToneChange={setSelectedTone}
                  hasProposal={!!generatedProposal}
                />
              )}
              <div className="mt-4">
                <ResumeArmorPanel jobText={jobDescription} seedResume={profile?.experience || ''} />
              </div>
              <Button
                id="sovereign-generate"
                variant="gold"
                className="w-full mt-4"
                onClick={handleGenerate}
                disabled={isGenerating}
                size="lg"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    {txt.analyzing}
                  </>
                ) : outOfAllowance ? (
                  <>
                    <Lock className="w-4 h-4 mr-2" />
                    {txt.limitReached}
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 mr-2" />
                    {isFreelancer ? txt.generateProposal : txt.analyzeButton}
                  </>
                )}
              </Button>
              {!sessionUser && !user && (
                <div className="mt-2 flex justify-center">
                  <GuestRemainingBadge kind="proposal" />
                </div>
              )}

              {/* Retry banner. shown after a failed generation attempt */}
              {generateError && !isGenerating && (
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                  <span className="flex-1 text-red-300">{generateError}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleGenerate}
                    className="gap-1.5 border-red-500/40 text-red-300 hover:bg-red-500/10 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Retry
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Right: Output */}
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-5 min-h-[400px] flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-medium text-foreground">{txt.resultTitle}</h2>
                {generatedProposal && (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={handleCopy} aria-label={copied ? 'Copied' : 'Copy proposal'}>
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={handleEmailExport} title="Email" aria-label="Email proposal">
                      <Mail className="w-4 h-4" />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={handleGenerate} disabled={isGenerating} aria-label="Regenerate proposal">
                      <RefreshCw className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />
                    </Button>
                  </div>
                )}
              </div>

              {generatedProposal ? (
                <div className="flex-1 flex flex-col">
                  {/* Multi-variant tabs for Pro/Elite */}
                  {proposalVariants && proposalVariants.length > 1 ? (
                    <Tabs value={activeVariant} onValueChange={setActiveVariant} className="flex-1 flex flex-col">
                      <TabsList className="w-full flex-wrap h-auto gap-1 mb-3">
                        {proposalVariants.map((v) => (
                          <TabsTrigger key={v.id} value={v.id} className="text-xs px-3 py-1.5 flex items-center gap-1.5">
                            <span className={`inline-block w-2 h-2 rounded-full ${v.id === 'technical' ? 'bg-blue-400' : v.id === 'persuasive' ? 'bg-green-400' : v.id === 'standout' ? 'bg-purple-400' : 'bg-amber-400'}`} />
                            <span>{v.badge}</span>
                          </TabsTrigger>
                        ))}
                      </TabsList>
                      {proposalVariants.map((v) => {
                        const labelColors: Record<string, string> = {
                          technical: 'bg-blue-500/10 text-blue-400 border border-blue-500/20',
                          persuasive: 'bg-green-500/10 text-green-400 border border-green-500/20',
                          standout: 'bg-purple-500/10 text-purple-400 border border-purple-500/20',
                          strategic: 'bg-amber-500/10 text-amber-400 border border-amber-500/20',
                        };
                        return (
                          <TabsContent key={v.id} value={v.id} className="flex-1 flex flex-col mt-0">
                            <div className="flex items-center justify-between mb-2">
                              <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${labelColors[v.id] || 'bg-muted text-muted-foreground'}`}>
                                {v.label}
                              </span>
                              <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => {
                                const subject = encodeURIComponent(`${v.label}. Sovereign`);
                                const body = encodeURIComponent(v.text);
                                window.open(`mailto:?subject=${subject}&body=${body}`, '_self');
                                toast.success(txt.emailOpening);
                              }}>
                                <Mail className="w-3 h-3" />
                                Email
                              </Button>
                            </div>
                            <p className="text-xs text-muted-foreground mb-2 italic">{v.description}</p>
                            <ProposalDocumentView text={v.text} className="mb-4" maxHeightClass="max-h-[240px]" />
                          </TabsContent>
                        );
                      })}
                    </Tabs>
                  ) : (
                    <>
                      <ProposalDocumentView text={generatedProposal} className="mb-4 flex-1" />
                    </>
                  )}
                  <div className="pt-3 border-t border-border flex flex-wrap gap-2">
                    <Button variant="gold" className="flex-1" onClick={handleSave}>
                      <Check className="w-4 h-4 mr-2" />
                      {txt.save}
                    </Button>
                    <Button variant="outline" onClick={handleExportPDF} title="PDF">
                      <Download className="w-4 h-4 mr-1" />
                      PDF
                    </Button>
                    <Button variant="outline" onClick={handleExportDOCX} title="DOCX">
                      <Download className="w-4 h-4 mr-1" />
                      DOCX
                    </Button>
                    <Button variant="outline" onClick={() => handleExport()} title="TXT" aria-label="Download TXT">
                      <Download className="w-4 h-4" />
                    </Button>
                    <Button variant="outline" onClick={handleEmailExport} aria-label="Email proposal">
                      <Mail className="w-4 h-4" />
                    </Button>
                    <Button variant="outline" onClick={handleShareLink} title="Share link" aria-label="Share link">
                      <LinkIcon className="w-4 h-4" />
                    </Button>
                  </div>

                  <div className="mt-4">
                    <WritingFeedbackBar
                      documentKind="proposal"
                      currentText={getActiveProposalText()}
                      jobText={jobDescription}
                      userId={session?.user?.id || user?.id}
                      evidence={buildEvidenceContext({
                        cvText: (() => {
                          const ownerId = session?.user?.id || user?.id;
                          const saved = ownerId ? listSavedCvs(ownerId)[0]?.text : '';
                          if (saved) return saved;
                          try { return localStorage.getItem('sovereign_last_cv') || ''; } catch { return ''; }
                        })(),
                        skills: Array.isArray(profile?.skills) ? profile.skills : [],
                        experience: String(profile?.experience || ''),
                        profession: String(profile?.profession_cluster || profile?.onboarding_role || ''),
                      })}
                      onApplyRevision={(text) => {
                        setGeneratedProposal(text);
                        if (proposalVariants && activeVariant) {
                          setProposalVariants((prev) => prev?.map((variant) => variant.id === activeVariant ? { ...variant, text } : variant) || null);
                        }
                      }}
                    />
                  </div>

                  {/* Follow-up Kit */}
                  {isPaidPlan(currentPlan) && (
                    <FollowUpKit
                      proposal={getActiveProposalText()}
                      jobDescription={jobDescription}
                      plan={currentPlan}
                    />
                  )}

                  {/* Upgrade Banner */}
                  {currentPlan !== 'elite' && currentPlan !== SUPERADMIN_PLAN_TYPE && !isSuperAdmin && (
                    <div className="mt-4">
                      <UpgradeBanner currentPlan={currentPlan} />
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center text-muted-foreground">
                  <div className="text-center">
                    <FileText className="w-10 h-10 mx-auto mb-3 opacity-30" />
                    <p className="text-sm">{txt.emptyResult}</p>
                  </div>
                </div>
              )}
            </div>

            {generatedProposal ? <MonsterScore score={monster.score} /> : null}

            {/* Freelance Score Display */}
            {freelanceScore && isFreelancer && (
              <FreelanceScoreDisplay
                score={freelanceScore}
                competitiveScore={competitiveScoreResult}
                plan={currentPlan}
                onUpgrade={() => { setShowUpgradeModal(true); setUpgradeFeature('Full Score Analysis'); }}
              />
            )}

            {/* Interview Prep */}
            {generatedProposal && isPaidPlan(currentPlan) && (
              <InterviewPrep
                jobDescription={jobDescription}
                proposal={getActiveProposalText()}
                plan={currentPlan}
                userProfile={profile ? { skills: profile.skills, experience: profile.experience } : undefined}
              />
            )}
          </div>
        </div>

        {/* Elite Analytics Panel */}
        {generatedProposal && isElitePlan(currentPlan) && (
          <div className="max-w-5xl mx-auto mt-8">
            <div className="rounded-xl border border-amber-500/30 bg-gradient-to-br from-amber-500/5 to-card p-5">
              <div className="flex items-center gap-2 mb-4">
                <Sparkles className="w-5 h-5 text-amber-500" />
                <h2 className="font-semibold text-foreground">
                  {txt.eliteAnalytics}
                </h2>
              </div>
              <EliteAnalytics />
            </div>

            {/* Elite: Company Apply Link */}
            {(() => {
              const jd = jobDescription.toLowerCase();
              let applyUrl = '';
              let platform = '';
              let platformLabel = '';
              let platformColor = '';

              if (jd.includes('upwork.com') || jd.includes('upwork')) {
                const upworkMatch = jobDescription.match(/https?:\/\/[^\s]*upwork\.com\/[^\s]*/i);
                applyUrl = upworkMatch ? upworkMatch[0] : 'https://www.upwork.com/nx/search/jobs';
                platform = 'Upwork';
                platformLabel = txt.applyUpwork;
                platformColor = 'border-green-500/30 bg-green-500/5 text-green-500 hover:bg-green-500/10';
              } else if (jd.includes('linkedin.com') || jd.includes('linkedin')) {
                const liMatch = jobDescription.match(/https?:\/\/[^\s]*linkedin\.com\/[^\s]*/i);
                applyUrl = liMatch ? liMatch[0] : 'https://www.linkedin.com/jobs/';
                platform = 'LinkedIn';
                platformLabel = txt.applyLinkedIn;
                platformColor = 'border-blue-500/30 bg-blue-500/5 text-blue-500 hover:bg-blue-500/10';
              } else if (jd.includes('fiverr')) {
                applyUrl = 'https://www.fiverr.com/';
                platform = 'Fiverr';
                platformLabel = txt.respondFiverr;
                platformColor = 'border-emerald-500/30 bg-emerald-500/5 text-emerald-500 hover:bg-emerald-500/10';
              } else {
                const companyPatterns = [
                  /at\s+([A-Z][a-zA-Z0-9]+(?:\s[A-Z][a-zA-Z0-9]+)?)/,
                  /company:\s*([A-Za-z0-9\s]+)/i,
                  /([A-Z][a-zA-Z0-9]+)\s+is\s+(?:looking|hiring|seeking)/,
                ];
                let companyName = '';
                for (const pattern of companyPatterns) {
                  const match = jobDescription.match(pattern);
                  if (match) { companyName = match[1].trim(); break; }
                }
                if (companyName) {
                  applyUrl = `https://www.google.com/search?q=${encodeURIComponent(companyName + ' careers jobs apply')}`;
                  platform = companyName;
                  platformLabel = `${txt.findCareers}. ${companyName}`;
                  platformColor = 'border-amber-500/30 bg-amber-500/5 text-amber-500 hover:bg-amber-500/10';
                }
              }

              if (!applyUrl) return null;

              return (
                <div className="mt-4 rounded-xl border border-amber-500/20 bg-gradient-to-br from-amber-500/5 to-card p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <Building2 className="w-4 h-4 text-amber-500" />
                    <span className="text-sm font-semibold text-foreground">
                      {txt.eliteDirectApply}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    {txt.proposalReady}
                  </p>
                  <a
                    href={applyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium transition-all ${platformColor}`}
                  >
                    <ExternalLink className="w-4 h-4" />
                    {platformLabel}
                    <span className="text-xs opacity-70">. {platform}</span>
                  </a>
                </div>
              );
            })()}
          </div>
        )}

        {/* Smart Match & Apply - Pro/Elite */}
        {jobDescription.trim().length >= 20 && (
          <div className="max-w-5xl mx-auto mt-8">
            <SmartMatchPanel
              jobDescription={jobDescription}
              plan={currentPlan}
              outputLanguage={outputLanguage}
              skills={profile?.skills || []}
              experience={profile?.experience || ''}
              onUpgrade={() => { setShowUpgradeModal(true); setUpgradeFeature('Smart Match'); }}
            />
          </div>
        )}

        {/* Job Recommendations - Pro/Elite */}
        {generatedProposal && isPaidPlan(currentPlan) && (
          <div className="max-w-5xl mx-auto mt-8">
            <JobRecommendations
              proposal={getActiveProposalText()}
              jobDescription={jobDescription}
              plan={currentPlan}
              userSegment={userSegment}
              platformType={platformType}
              professionCluster={professionCluster}
            />
          </div>
        )}

        {/* Detailed Analysis Report - Pro/Elite */}
        {generatedProposal && isPaidPlan(currentPlan) && (
          <div className="max-w-5xl mx-auto mt-8">
            <DetailedAnalysisReport
              plan={currentPlan}
              isElite={isElitePlan(currentPlan)}
            />
          </div>
        )}

        {/* Optimization Tools */}
        {generatedProposal && (
          <div className="max-w-5xl mx-auto mt-8">
            <div className="rounded-xl border border-border bg-card p-5">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-primary" />
                  <h2 className="font-semibold text-foreground">
                    {txt.optimizationTools}
                  </h2>
                </div>
                {isFreePlan && (
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => setShowUpgradeModal(true)}
                    className="text-primary border-primary/30"
                  >
                    {txt.upgradeHint}
                    <ArrowRight className="w-4 h-4 ml-1" />
                  </Button>
                )}
              </div>
              <FeaturePanel 
                currentPlan={currentPlan} 
                generatedProposal={generatedProposal}
                jobDescription={jobDescription}
                onProposalUpdate={setGeneratedProposal}
              />
            </div>
          </div>
        )}

        {/* Career Roadmap - Pro/Elite only */}
        {isProPlan(currentPlan) && user && profile && (
          <div className="max-w-5xl mx-auto mt-8">
            <CareerRoadmap
              userId={user.id}
              profile={profile}
              onRoadmapGenerated={async () => {
                const { data: profileData } = await fetchProfileByAuthId<Profile>(user.id, PROFILE_SELECT_WITH_TIER);
                if (profileData) setProfile(profileData);
              }}
            />
          </div>
        )}

        {/* Review Form */}
        {generatedProposal && user && (
          <div className="max-w-5xl mx-auto mt-8">
            <ReviewForm userId={user.id} userName={profile?.full_name} />
          </div>
        )}
      </main>

      {/* Upgrade Modal */}
      <FeatureUpgradeModal
        open={showUpgradeModal}
        onOpenChange={setShowUpgradeModal}
        currentPlan={currentPlan}
        featureName={upgradeFeature}
      />

      <InsufficientCreditsModal
        open={showCreditsModal}
        onOpenChange={setShowCreditsModal}
        balance={currentCredits || 0}
        actionLabel="This generation"
      />
      <PaywallModal
        open={!!paywallKind}
        kind={paywallKind ?? 'saas_upgrade'}
        onOpenChange={(next) => { if (!next) setPaywallKind(null); }}
      />

      {/* CV Optimizer Modal */}
      <CVOptimizerModal
        open={showCVOptimizer}
        onOpenChange={setShowCVOptimizer}
        userPlan={currentPlan}
        creditsBalance={currentCredits || 0}
        onCreditsConsumed={(remaining) => {
          if (profile) {
            const next = typeof remaining === 'number'
              ? remaining
              : resolveRemainingCredits(profile);
            setProfile({
              ...profile,
              remaining_credits: next,
              credits_remaining: next,
              credits_balance: next,
            });
          }
        }}
      />

      {/* ATS Gap Analyzer. B2C single-CV tool */}
      <div className="max-w-5xl mx-auto mt-8">
        {!showATSAnalyzer ? (
          <button
            onClick={() => setShowATSAnalyzer(true)}
            className="w-full flex items-center justify-between px-5 py-4 rounded-2xl border border-border bg-card hover:border-primary/40 hover:bg-primary/5 transition-all group"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center">
                <Target className="w-5 h-5 text-primary" />
              </div>
              <div className="text-left">
                <p className="text-sm font-semibold text-foreground">ATS Gap Analyzer & 1-Click CV Fix</p>
                <p className="text-xs text-muted-foreground">Compare your resume with a job description. Document match, gaps, and rewritten bullets.</p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
          </button>
        ) : (
          <ATSAnalyzer
            prefillJD={jobDescription}
            plan={currentPlan}
            onUpgrade={() => { setShowUpgradeModal(true); setUpgradeFeature('ATS Analysis'); }}
          />
        )}
      </div>

      {/* Support Chatbot */}

      {/* Mobile Nav */}
      {/* MobileBottomNav handled by AppShell */}
    </div>
    </AppShell>
  );
};

export default Dashboard;
