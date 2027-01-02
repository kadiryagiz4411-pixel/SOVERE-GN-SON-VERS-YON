import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { CheckoutButton } from '@/components/checkout/CheckoutButton';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { fetchProfileByAuthId, PROFILE_SELECT_WITH_TIER } from '@/lib/profileQuery';
import { STARTUP_TIMEOUT_MS } from '@/lib/withTimeout';
import { useSession } from '@/contexts/SessionContext';
import { OWNER_EMAIL } from '@/lib/superadmin';
import { invokeCvFunction } from '@/lib/edgeFunctions';
import { readDeviceVoiceProfile } from '@/lib/writingProfileStore';
import { jobBriefFromHandoff, readHandoffId, requestExtensionHandoff } from '@/lib/extensionHandoff';
import { useLanguage } from '@/i18n/LanguageContext';
import { isPaidPlan, isElitePlan } from '@/lib/plans';
import { monthlyPriceLabel } from '@/config/money';
import { CV_EXTRA_PRICE } from '@/lib/cvCredits';
import { COST_PER_ACTION, INSUFFICIENT_CREDITS_MESSAGE, hasActionCredits, hasCreditsOrUnlimited, resolveRemainingCredits } from '@/lib/credits';
import { freeAllowanceRemaining } from '@/lib/freeAllowance';
import { readGeneratedText } from '@/lib/liveGenerate';
import { readDocument, readDocumentText } from '@/lib/documentText';
import { resolveCareerPreferences } from '@/lib/careerProfile';
import { getDownloadsUsedToday, incrementDownloadsUsed, authorizePremiumDownload } from '@/lib/downloads';
import { exportCVAsPDF, exportCVAsDOCX } from '@/lib/cvExport';
import { CVDocumentView } from '@/components/documents/DocumentViews';
import { DocumentDropzone } from '@/components/upload/DocumentDropzone';
import { MobileBottomNav, SwipeablePageWrapper } from '@/components/MobileBottomNav';
import { GatedButton } from '@/components/entitlements/FeatureGate';
import {
  Crown, FileText, Upload, PenTool, Loader2, Download, Lock,
  ArrowLeft, Sparkles, CheckCircle, XCircle, Target, Globe,
  AlertCircle, RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { publicUserError } from '@/lib/openaiErrors';
import type { User } from '@supabase/supabase-js';
import { InsufficientCreditsModal } from '@/components/credits/InsufficientCreditsModal';
import { PaywallModal } from '@/components/modals/PaywallModal';
import {
  guestCanAct,
  guestRemainingLabel,
  openGuestGate,
  recordGuestAction,
  stashGuestDraft,
  readGuestDraft,
  clearGuestDraft,
} from '@/lib/guestMode';
import { GuestRemainingBadge } from '@/components/auth/GuestRemainingBadge';
import { paywallFromSession, type PaywallKind } from '@/lib/paywall';
import { resolveSinglePassCount, resolveSpendableCredits } from '@/lib/dashboardEntitlements';
import { consumeQuickUploadDocument } from '@/lib/quickUploadHandoff';
import { trackGrowthEvent } from '@/lib/growth/client';
import { fileTypeFromName, recordProductActionAndTrackRepeat, trackEvent } from '@/lib/analytics';
import UniversalBatchUpload, { type BatchCompleteData } from '@/components/upload/UniversalBatchUpload';
import { JobUrlCvWorkflow } from '@/components/cv/JobUrlCvWorkflow';

/** Languages the CV generation route actually honors (`server/_lib/outputLanguage.ts`). Other codes fall back to English. */
const OUTPUT_LANGUAGES = [
  { code: 'en', name: 'English', flag: '🇺🇸' },
  { code: 'tr', name: 'Türkçe', flag: '🇹🇷' },
  { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
  { code: 'fr', name: 'Français', flag: '🇫🇷' },
  { code: 'es', name: 'Español', flag: '🇪🇸' },
  { code: 'pt', name: 'Português', flag: '🇧🇷' },
  { code: 'it', name: 'Italiano', flag: '🇮🇹' },
  { code: 'nl', name: 'Nederlands', flag: '🇳🇱' },
  { code: 'pl', name: 'Polski', flag: '🇵🇱' },
  { code: 'ru', name: 'Русский', flag: '🇷🇺' },
  { code: 'zh', name: '中文', flag: '🇨🇳' },
  { code: 'ja', name: '日本語', flag: '🇯🇵' },
  { code: 'ko', name: '한국어', flag: '🇰🇷' },
  { code: 'ar', name: 'العربية', flag: '🇸🇦' },
];

const CVBuilder = () => {
  const { t, language } = useLanguage();
  const cv = (t as any).cvBuilder || {} as any;
  const navigate = useNavigate();
  const appSession = useSession();
  const [user, setUser] = useState<User | null>(null);
  const [plan, setPlan] = useState('free');
  const [creditsBalance, setCreditsBalance] = useState(0);
  const [freeCvsLeft, setFreeCvsLeft] = useState(0);
  const [singlePassCredits, setSinglePassCredits] = useState(0);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const generateLockRef = useRef(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [generatedCV, setGeneratedCV] = useState('');
  const [acceptanceScore, setAcceptanceScore] = useState<any>(null);
  const [optimizationNotes, setOptimizationNotes] = useState<{ satisfied: string[]; missing: string[]; guidance: string } | null>(null);
  const [activeTab, setActiveTab] = useState('upload');
  const [showCVLimitModal, setShowCVLimitModal] = useState(false);
  const [showCreditsModal, setShowCreditsModal] = useState(false);
  const [paywallKind, setPaywallKind] = useState<Exclude<PaywallKind, 'none'> | null>(null);
  const [outputLanguage, setOutputLanguage] = useState('en');

  // Target fields
  const [targetRole, setTargetRole] = useState('');
  const [targetCompany, setTargetCompany] = useState('');
  const [jobDescription, setJobDescription] = useState('');

  useEffect(() => {
    const id = readHandoffId(window.location.search);
    if (!id) return;
    let cancelled = false;
    void requestExtensionHandoff(id).then((handoff) => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('handoff');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      if (handoff?.kind === 'cv' && handoff.cv?.text) {
        setUploadedText(handoff.cv.text);
        setActiveTab('upload');
        toast.success('CV loaded from the extension.');
        return;
      }
      if (!handoff || handoff.kind !== 'job') {
        toast.error('The scan from the extension expired. Scan the job again.');
        return;
      }
      const brief = jobBriefFromHandoff(handoff.job);
      if (!brief) return;
      setJobDescription(brief);
      if (handoff.job.title) setTargetRole(handoff.job.title);
      if (handoff.cv?.text) {
        setUploadedText(handoff.cv.text);
        setActiveTab('upload');
      }
      toast.success(handoff.job.title ? `Job loaded for CV optimization: ${handoff.job.title}` : 'Job loaded from the extension.');
    });
    return () => { cancelled = true; };
  }, []);

  // Form mode fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [summary, setSummary] = useState('');
  const [experience, setExperience] = useState('');
  const [education, setEducation] = useState('');
  const [skills, setSkills] = useState('');
  const [certifications, setCertifications] = useState('');

  // Free text mode
  const [freeText, setFreeText] = useState('');

  // Upload mode
  const [uploadedText, setUploadedText] = useState('');

  const isPro = appSession.displayTier.isPaid || isPaidPlan(plan);
  const canOptimizeCv = isPro || freeCvsLeft > 0 || singlePassCredits > 0 || creditsBalance >= COST_PER_ACTION || !user;
  const isEnterprise =
    appSession.displayTier.id === 'enterprise' ||
    appSession.displayTier.id === 'superadmin' ||
    appSession.hasB2BAccess ||
    plan === 'enterprise' ||
    plan === 'B2B_ENTERPRISE';
  const isElite =
    appSession.displayTier.id === 'elite' ||
    appSession.displayTier.id === 'tier_3' ||
    appSession.displayTier.id === 'superadmin' ||
    appSession.displayTier.id === 'enterprise' ||
    isElitePlan(plan);

  useEffect(() => {
    let cancelled = false;
    const watchdog = window.setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, STARTUP_TIMEOUT_MS);

    const init = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (!session?.user?.id) {
          const draft = readGuestDraft();
          if (draft?.cvText) setGeneratedCV(draft.cvText);
          const quickDoc = consumeQuickUploadDocument('CV');
          if (quickDoc?.text) {
            setUploadedText(quickDoc.text);
            setActiveTab('upload');
          }
          return;
        }
        setUser(session.user);

        const draft = readGuestDraft();
        if (draft?.cvText) setGeneratedCV(draft.cvText);

        const { data: profile } = await fetchProfileByAuthId<{
          subscription_plan?: string;
          subscription_tier?: string;
          plan_type?: string;
          subscription_expires_at?: string | null;
          full_name?: string | null;
          profession?: string | null;
          skills?: string[] | null;
          experience?: string | null;
          bio?: string | null;
          career_roadmap?: unknown;
          credits_balance?: number;
        }>(session.user.id, PROFILE_SELECT_WITH_TIER);

        let userPlan = appSession.displayTier.isPaid
          ? appSession.displayTier.id
          : (profile?.subscription_plan || profile?.plan_type || 'free');
        if ((userPlan === 'pro' || userPlan === 'elite') && profile?.subscription_expires_at) {
          if (new Date() > new Date(profile.subscription_expires_at)) userPlan = 'free';
        }
        setPlan(userPlan);
        const passes = resolveSinglePassCount(profile as unknown as Record<string, unknown>);
        setSinglePassCredits(passes);
        const spendable = resolveSpendableCredits(resolveRemainingCredits(profile as any), profile as unknown as Record<string, unknown>);
        setCreditsBalance(spendable);
        const freeCvs = freeAllowanceRemaining(profile as { free_cvs_left?: unknown } | null, 'cv');
        setFreeCvsLeft(freeCvs);
        const hasOptimizeAccess =
          appSession.displayTier.isPaid ||
          isPaidPlan(userPlan) ||
          freeCvs > 0 ||
          passes > 0 ||
          spendable >= COST_PER_ACTION;

        const quickDoc = consumeQuickUploadDocument('CV');
        if (quickDoc?.text) {
          if (hasOptimizeAccess) {
            setUploadedText(quickDoc.text);
            setActiveTab('upload');
          } else {
            setFreeText(quickDoc.text);
            setActiveTab('freetext');
          }
          toast.success(
            language === 'tr'
              ? `${quickDoc.fileName} yüklendi. Metni inceleyip devam edebilirsiniz.`
              : `Loaded ${quickDoc.fileName}. Review the text and continue.`,
          );
        } else if (!hasOptimizeAccess) {
          setActiveTab('form');
        }
        if (profile?.full_name) setFullName(profile.full_name);
        let existingCv = '';
        try { existingCv = localStorage.getItem('sovereign_last_cv') || ''; } catch { /* storage unavailable */ }
        if (!existingCv.trim()) {
          if (Array.isArray(profile?.skills) && profile.skills.length) setSkills((current) => current || profile.skills!.join(', '));
          if (profile?.experience) setExperience((current) => current || String(profile.experience));
          if (profile?.bio) setSummary((current) => current || String(profile.bio));
          const prefs = resolveCareerPreferences(profile, session.user.id).preferences;
          if (prefs.education) setEducation((current) => current || prefs.education);
        }
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'CVBuilder init failed', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    const onRestore = (event: Event) => {
      const draft = (event as CustomEvent<{ cvText?: string }>).detail;
      if (draft?.cvText) setGeneratedCV(draft.cvText);
      clearGuestDraft();
    };
    window.addEventListener('sovereign:restore-guest-draft', onRestore);
    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
      window.removeEventListener('sovereign:restore-guest-draft', onRestore);
    };
  }, [navigate]);

  const handleGenerate = async () => {
    if (generateLockRef.current) return;
    generateLockRef.current = true;
    try {
    // ── Auth guard — must come first ────────────────────────────────────────────
    // Re-read from both React state and live session so stale-closure edge cases
    // are covered.  If neither resolves, ask the user to sign in and bail.
    const liveSession = (await supabase.auth.getSession()).data.session;
    const effectiveUser = user ?? liveSession?.user ?? null;
    const isGuest = !effectiveUser;
    if (isGuest) {
      stashGuestDraft({
        kind: 'cv',
        path: '/cv-builder',
        cvText: generatedCV,
      });
      if (!guestCanAct('cv')) {
        openGuestGate({ kind: 'cv' });
        return;
      }
    }

    // ── Bypass-aware credit gate ────────────────────────────────────────────────
    // The balance is the real stored one. The owner / personal-key exemptions are flags (isCVSuperAdmin below),
    // never a made-up large balance.
    const isCVSuperAdmin =
      effectiveUser?.email === OWNER_EMAIL ||
      appSession.user?.email === OWNER_EMAIL ||
      appSession.isByokUnlimited;
    const usingFreeCv = !isGuest && !isCVSuperAdmin && freeCvsLeft > 0;
    const effectiveCVBalance = appSession.remainingCredits > 0 ? appSession.remainingCredits : creditsBalance;
    if (!isGuest && !usingFreeCv) {
      const blocked = paywallFromSession({
        isOwner: isCVSuperAdmin,
        isUnlimited: isCVSuperAdmin,
        planType: appSession.planType,
        subscriptionTier: appSession.subscriptionTier,
        subscriptionStatus: appSession.subscriptionStatus,
        b2bSubscriptionStatus: appSession.b2bSubscriptionStatus,
        pastDueSince: appSession.pastDueSince,
        remainingCredits: effectiveCVBalance,
        isTrialActive: appSession.isTrialActive,
        trialEndsAt: appSession.trialEndsAt,
        user: appSession.user,
      });
      if (blocked.kind !== 'none') {
        setPaywallKind(blocked.kind);
        return;
      }
      if (!hasCreditsOrUnlimited(effectiveCVBalance, isCVSuperAdmin)) {
        setShowCreditsModal(true);
        return;
      }
    }
    // CV generation is gated by the free allowance and the credit ledger on the server.
    // A browser-only daily counter is not a plan entitlement and must not block a paid generation or a Single Pass.
    let mode: string;
    let existingCvText = '';
    const formData: Record<string, string> = {};

    if (activeTab === 'form') {
      mode = 'generate';
      if (!fullName.trim() && !experience.trim()) {
        toast.error(cv.errorMinName || 'Please fill in at least your name and experience');
        return;
      }
      formData.fullName = fullName;
      formData.email = email;
      formData.phone = phone;
      formData.location = location;
      formData.summary = summary;
      formData.experience = experience;
      formData.education = education;
      formData.skills = skills;
      formData.certifications = certifications;
    } else if (activeTab === 'freetext') {
      mode = 'generate-from-text';
      if (!freeText.trim() || freeText.trim().length < 30) {
        toast.error(cv.errorMinText || 'Please describe your background (min 30 characters)');
        return;
      }
      existingCvText = freeText;
    } else {
      mode = 'optimize';
      if (!uploadedText.trim() || uploadedText.trim().length < 50) {
        toast.error(cv.errorMinCV || 'Please paste your existing CV text (min 50 characters)');
        return;
      }
      existingCvText = uploadedText;
    }

    void trackGrowthEvent('cv_optimization_started', { mode });
    setGenerating(true);
    setGeneratedCV('');
    setGenerateError(null);
    setAcceptanceScore(null);
    setOptimizationNotes(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      // Guests are served by the server under their one free CV; only a signed-in
      // caller needs a session.
      if (!session && !isGuest) {
        toast.error(cv.errorLogin || 'Please log in');
        return;
      }

      const { data: result, error, status, gate } = await invokeCvFunction<{
        cv?: string;
        acceptanceScore?: unknown;
        optimizationNotes?: { satisfied?: unknown; missing?: unknown; guidance?: unknown };
        creditsRemaining?: number;
        error?: string;
      }>({
        mode,
        targetRole,
        targetCompany,
        jobDescription,
        outputLanguage,
        existingCvText,
        formData: activeTab === 'form' ? formData : undefined,
        tone: (() => {
          const voice = readDeviceVoiceProfile(session?.user?.id);
          return voice.enabled ? voice.mode : undefined;
        })(),
      });

      if (error || !result) {
        console.error('[sovereign] CV invoke failed', { status, error });

        // The verified /api/generate-cv is the only path for a paid CV. On ANY
        // failure (401, 402, 409, 429, 5xx, timeout, network) the operation
        // stops here: no Edge Function fallback, no browser-side OpenAI call and
        // no retry with a new request id.
        if (status === 401 && gate) {
          openGuestGate({ kind: 'cv' });
          return;
        }
        toast.error(error || INSUFFICIENT_CREDITS_MESSAGE);
        return;
      }

      const cvText = readGeneratedText(result, ['cv', 'proposal', 'proposalText']);
      if (!cvText) {
        console.error('[sovereign] empty payload', result);
        toast.error('CV generation failed. Please retry.');
        return;
      }
      setGeneratedCV(cvText);
      if (mode === 'optimize') {
        trackEvent('cv_optimized', {
          source: 'cv_builder',
          output_language: outputLanguage,
          is_guest: isGuest,
          used_free_allowance: (result as { usedFreeAllowance?: boolean }).usedFreeAllowance === true,
        });
        recordProductActionAndTrackRepeat('cv', 'optimized');
      } else {
        trackEvent('cv_created', {
          mode,
          source: 'cv_builder',
          output_language: outputLanguage,
          is_guest: isGuest,
          used_free_allowance: (result as { usedFreeAllowance?: boolean }).usedFreeAllowance === true,
        });
        recordProductActionAndTrackRepeat('cv', 'created');
      }
      if (result.acceptanceScore) {
        trackEvent('fit_analysis_completed', { source: 'cv_builder' });
      }
      if (isGuest) {
        recordGuestAction('cv');
        stashGuestDraft({ kind: 'cv', path: '/cv-builder', cvText });
      }
      // LocalStorage backup — user never loses content even if Supabase is down.
      try { localStorage.setItem('sovereign_last_cv', cvText); } catch { /* storage unavailable */ }
      if (result.acceptanceScore) setAcceptanceScore(result.acceptanceScore);
      const notes = result.optimizationNotes;
      setOptimizationNotes(notes ? {
        satisfied: Array.isArray(notes.satisfied) ? notes.satisfied.map((item) => String(item)) : [],
        missing: Array.isArray(notes.missing) ? notes.missing.map((item) => String(item)) : [],
        guidance: String(notes.guidance || ''),
      } : null);
      const serverUsedFree = (result as { usedFreeAllowance?: boolean }).usedFreeAllowance === true;
      // The server ledger is the only place an allowance is spent; the client mirrors it.
      if (usingFreeCv && serverUsedFree) {
        setFreeCvsLeft(Math.max(0, freeCvsLeft - 1));
      } else if (typeof result.creditsRemaining === 'number') {
        setCreditsBalance(result.creditsRemaining);
      }
      toast.success(cv.successMsg || 'CV generated successfully!');
    } catch (err: any) {
      const rawMsg = err?.message || err?.toString() || 'Unknown error';
      console.error('[SOVEREIGN_ERR] CVBuilder handleGenerate:', rawMsg, err);
      const isNetworkErr = err instanceof TypeError || /fetch|network|CORS|failed to fetch/i.test(rawMsg);
      const raw = isNetworkErr
        ? `Connection Timeout: CV service unreachable. Check your internet connection and try again. (${rawMsg})`
        : `CV Generation Failed: ${rawMsg}`;
      const msg = publicUserError(raw);
      setGenerateError(msg);
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
    } finally {
      generateLockRef.current = false;
    }
  };

  const handleDownloadPDF = async () => {
    if (!generatedCV) return;
    const grant = await authorizePremiumDownload();
    try {
      await exportCVAsPDF(generatedCV, fullName || 'cv', {
        fullName,
        email,
        phone,
        location,
        isPaid: grant.watermarkFree,
        type: 'cv',
      });
    } catch {
      toast.error(cv.pdfFailed || 'PDF download failed. Please try again.');
      return;
    }
    if (!isPro && !isElite && grant.watermarkFree && grant.remaining !== null) {
      toast.info(
        language === 'tr'
          ? `Filigransız indirme: ${grant.remaining} hak kaldı`
          : `Watermark-free download: ${grant.remaining} remaining`
      );
    }
    incrementDownloadsUsed();
    trackEvent('document_exported', { document_type: 'cv', format: 'pdf', watermark_free: grant.watermarkFree, source: 'cv_builder' });
    toast.success(cv.pdfDownloaded || 'PDF downloaded!');
  };

  const handleDownloadDOCX = async () => {
    if (!generatedCV) return;
    const grant = await authorizePremiumDownload();
    try {
      await exportCVAsDOCX(generatedCV, fullName || 'cv', {
        fullName,
        email,
        phone,
        location,
        isPaid: grant.watermarkFree,
        type: 'cv',
      });
    } catch {
      toast.error(cv.docxFailed || 'DOCX download failed. Please try again.');
      return;
    }
    if (!isPro && !isElite && grant.watermarkFree && grant.remaining !== null) {
      toast.info(
        language === 'tr'
          ? `Filigransız indirme: ${grant.remaining} hak kaldı`
          : `Watermark-free download: ${grant.remaining} remaining`
      );
    }
    incrementDownloadsUsed();
    trackEvent('document_exported', { document_type: 'cv', format: 'docx', watermark_free: grant.watermarkFree, source: 'cv_builder' });
    toast.success(cv.docxDownloaded || 'DOCX downloaded!');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      toast.error(language === 'tr' ? 'Dosya çok büyük (max 5MB)' : 'File too large (max 5MB)');
      return;
    }

    // TXT files
    if (file.type === 'text/plain' || file.name.endsWith('.txt')) {
      const text = await file.text();
      setUploadedText(text);
      toast.success(cv.cvTextLoaded || 'CV text loaded!');
      return;
    }

    // PDF files use the same text extractor as the other document tools.
    if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
      try {
        const extracted = await readDocument(file);
        if (extracted.text.length > 50) {
          setUploadedText(extracted.text);
          toast.success(extracted.ocrUsed
            ? (language === 'tr' ? 'Taranmış PDF OCR ile okundu. Metni kontrol edin.' : 'Scanned PDF was read with OCR. Please review the text.')
            : (language === 'tr' ? 'PDF yüklendi! Metni kontrol edin.' : 'PDF loaded! Please review the text.'));
          if (extracted.warnings.length) toast.message(extracted.warnings[0]);
        } else {
          toast.error(language === 'tr' ? 'PDF\'den metin çıkarılamadı. Lütfen metni yapıştırın.' : 'Could not extract text from PDF. Please paste manually.');
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : (language === 'tr' ? 'PDF okunamadı.' : 'Could not read PDF.'));
      }
      return;
    }

    // DOCX files use the same decoder as the other document tools, including XML entities.
    if (file.name.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      try {
        const text = await readDocumentText(file);
        if (text.length > 50) {
          setUploadedText(text);
          toast.success(language === 'tr' ? 'DOCX yüklendi!' : 'DOCX loaded!');
        } else {
          toast.error(language === 'tr' ? 'DOCX\'den metin çıkarılamadı.' : 'Could not extract text from DOCX.');
        }
      } catch {
        toast.error(language === 'tr' ? 'DOCX okunamadı.' : 'Could not read DOCX.');
      }
      return;
    }

    toast.error(language === 'tr' ? 'Desteklenmeyen dosya formatı. PDF, DOCX veya TXT kullanın.' : 'Unsupported format. Use PDF, DOCX, or TXT.');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <SwipeablePageWrapper>
      <div className="min-h-screen bg-background pb-24 lg:pb-8">
        {!appSession.user && (
          <div className="border-b border-amber-400/20 bg-amber-500/10 px-4 py-2 text-center text-sm text-amber-100">
            Guest mode. {guestRemainingLabel('cv')}.
          </div>
        )}
        {/* Header */}
        <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-sm border-b border-border">
          <div className="container mx-auto px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Link to="/dashboard">
                <Button variant="ghost" size="icon"><ArrowLeft className="w-5 h-5" /></Button>
              </Link>
              <div className="flex items-center gap-2">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                  isElite ? 'bg-gradient-to-br from-amber-500 to-orange-600' : 'bg-gradient-to-br from-primary to-amber-600'
                }`}>
                  <FileText className="w-4 h-4 text-primary-foreground" />
                </div>
                <span className="text-lg font-bold text-foreground">{cv.title || 'CV Builder'}</span>
              </div>
              <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                isElite ? 'bg-amber-500/20 text-amber-500'
                : isPro ? 'bg-primary/20 text-primary'
                : 'bg-muted text-muted-foreground'
              }`}>
                {appSession.displayTier?.label || 'Free'}
              </span>
            </div>
          </div>
        </header>

        <div className="container mx-auto px-4 py-6 max-w-4xl">
          {/* Tier Info Banner */}
          <div className={`rounded-xl p-4 mb-6 border ${
            isElite ? 'bg-amber-500/5 border-amber-500/20' 
            : isPro ? 'bg-primary/5 border-primary/20'
            : 'bg-muted/50 border-border'
          }`}>
            <div className="flex items-start gap-3">
              <Sparkles className={`w-5 h-5 mt-0.5 ${isElite ? 'text-amber-500' : isPro ? 'text-primary' : 'text-muted-foreground'}`} />
              <div className="flex-1">
                <p className="text-sm font-medium text-foreground">
                  {isElite ? cv.tierElite : isPro ? cv.tierPro : cv.tierFree}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {language === 'tr'
                    ? 'CV oluşturma aylık kredilerinizi, ücretsiz ilk CV hakkını veya bir Single Pass kredisini kullanır. Tarayıcıda ayrı bir günlük CV kotası yoktur.'
                    : 'CV generation uses your monthly credits, the free first CV, or a Single Pass credit. There is no separate daily CV quota in the browser.'}
                </p>
                {!isPro && (
                  <CheckoutButton
                    href="/pricing?plan=pro&cycle=monthly"
                    planId="pro"
                    billingCycle="monthly"
                    variant="link"
                    className="mt-1 inline-block h-auto p-0 text-left text-xs"
                  >
                    {cv.upgradeHint}
                  </CheckoutButton>
                )}
              </div>
            </div>
          </div>

          {/* Guided Job URL -> Tailored CV Workflow */}
          <JobUrlCvWorkflow
            userId={user?.id || appSession.user?.id || null}
            userEmail={user?.email || appSession.user?.email || email || null}
            fullName={fullName}
            phone={phone}
            location={location}
            outputLanguage={outputLanguage}
            isPaid={isPro}
            canGenerate={canOptimizeCv}
            initialCvText={uploadedText}
            onSyncFields={(fields) => {
              if (fields.targetRole !== undefined) setTargetRole(fields.targetRole);
              if (fields.targetCompany !== undefined) setTargetCompany(fields.targetCompany);
              if (fields.jobDescription !== undefined) setJobDescription(fields.jobDescription);
              if (fields.uploadedText !== undefined) setUploadedText(fields.uploadedText);
            }}
            onCreditsUpdated={({ creditsRemaining, usedFreeAllowance }) => {
              if (usedFreeAllowance) {
                setFreeCvsLeft((prev) => Math.max(0, prev - 1));
              } else if (typeof creditsRemaining === 'number') {
                setCreditsBalance(creditsRemaining);
              }
            }}
            onInsufficientCredits={() => setShowCreditsModal(true)}
            onRequireAuth={() => navigate('/auth?next=%2Fcv-builder')}
          />

          {/* Target Fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.targetRole || 'Target Role'}</label>
              <Input
                placeholder="e.g. Senior Frontend Developer"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
              />
            </div>
            <div>
              <label className="text-sm font-medium text-foreground mb-1.5 block">
                {cv.targetCompany || 'Target Company'} {!canOptimizeCv && <Lock className="w-3 h-3 inline text-muted-foreground" />}
              </label>
              <Input
                placeholder={canOptimizeCv ? "e.g. Google" : (cv.proFeature || 'Paid plan or Single Pass')}
                value={targetCompany}
                onChange={(e) => setTargetCompany(e.target.value)}
                disabled={!canOptimizeCv}
              />
            </div>
          </div>

          {/* Job Description (Available for paid plans, Single Pass, and free first CV) */}
          {canOptimizeCv && (
            <div className="mb-6">
              <label className="text-sm font-medium text-foreground mb-1.5 block">
                {cv.jobDescription || 'Job Description'} <span className="text-muted-foreground">({cv.jobDescHint || 'for tailored optimization'})</span>
              </label>
              <Textarea
                placeholder={t.dashboard.inputPlaceholder}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                className="min-h-[100px]"
              />
            </div>
          )}

          {/* Language Selector. gated: paid plan required for non-English */}
          <div className="mb-6">
            <label className="text-sm font-medium text-foreground mb-1.5 flex items-center gap-2">
              <Globe className="w-4 h-4" /> {cv.outputLanguage || 'Output Language'}
              {!isPro && (
                <span className="text-xs text-slate-500 border border-slate-700 rounded px-1.5 py-0.5">🔒 Paid</span>
              )}
            </label>
            <Select
              value={outputLanguage}
              onValueChange={(val) => {
                if (val !== 'en' && !isPro) {
                  // Block non-English for free users — show upgrade hint
                  toast.error('Multi-language CV generation requires a paid plan.');
                  return;
                }
                setOutputLanguage(val);
              }}
            >
              <SelectTrigger className="w-full md:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                {OUTPUT_LANGUAGES.map((l) => (
                  <SelectItem
                    key={l.code}
                    value={l.code}
                    disabled={l.code !== 'en' && !isPro}
                    className={l.code !== 'en' && !isPro ? 'opacity-40 cursor-not-allowed' : ''}
                  >
                    <span className="flex items-center gap-2">
                      <span>{l.flag}</span>
                      <span>{l.name}</span>
                      {l.code !== 'en' && !isPro && <span className="text-xs text-slate-600 ml-auto">🔒</span>}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!isPro && (
              <p className="text-xs text-slate-500 mt-1.5">
                Non-English CV generation requires a{' '}
                <span className="text-violet-400 font-medium">paid plan (starting at {monthlyPriceLabel('standard')})</span>.{' '}
                <Link to="/pricing" className="underline hover:text-violet-300">View plans →</Link>
              </p>
            )}
          </div>

          {/* Input Mode Tabs */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className="mb-6">
            <TabsList className="grid grid-cols-3 w-full">
              <TabsTrigger value="form" className="flex items-center gap-2">
                <PenTool className="w-4 h-4" /> {cv.formTab || 'Form'}
              </TabsTrigger>
              <TabsTrigger value="freetext" className="flex items-center gap-2">
                <FileText className="w-4 h-4" /> {cv.freeTextTab || 'Free Text'}
              </TabsTrigger>
              <TabsTrigger value="upload" className="flex items-center gap-2">
                <Upload className="w-4 h-4" />
                {canOptimizeCv ? (cv.optimizeTab || 'Optimize CV') : (cv.uploadTab || 'Upload')}
                {!canOptimizeCv && <Lock className="w-3 h-3" />}
              </TabsTrigger>
            </TabsList>

            {/* Form Tab */}
            <TabsContent value="form" className="space-y-4 mt-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.fullName || 'Full Name'} *</label>
                  <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="John Doe" />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.email || 'Email'}</label>
                  <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="john@example.com" type="email" />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.phone || 'Phone'}</label>
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 234 567 890" />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.location || 'Location'}</label>
                  <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="New York, NY" />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.summary || 'Professional Summary'}</label>
                <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Brief overview of your career..." className="min-h-[80px]" />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.experience || 'Experience'} *</label>
                <Textarea value={experience} onChange={(e) => setExperience(e.target.value)} placeholder="Company. Role. Dates&#10;• Key achievement 1&#10;• Key achievement 2" className="min-h-[150px]" />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.education || 'Education'}</label>
                <Textarea value={education} onChange={(e) => setEducation(e.target.value)} placeholder="University. Degree. Year" className="min-h-[80px]" />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.skills || 'Skills'}</label>
                <Input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="JavaScript, React, TypeScript, Node.js..." />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground mb-1.5 block">{cv.certifications || 'Certifications'}</label>
                <Input value={certifications} onChange={(e) => setCertifications(e.target.value)} placeholder="AWS Certified, PMP, etc." />
              </div>
            </TabsContent>

            {/* Free Text Tab */}
            <TabsContent value="freetext" className="mt-4">
              <Textarea
                value={freeText}
                onChange={(e) => setFreeText(e.target.value)}
                placeholder={cv.freeTextPlaceholder || 'Describe your background, experience, skills, and career goals...'}
                className="min-h-[300px]"
              />
            </TabsContent>

            {/* Upload/Optimize Tab */}
            <TabsContent value="upload" className="mt-4 space-y-4">
              {!canOptimizeCv ? (
                <div className="text-center py-12 border border-dashed border-border rounded-xl">
                  <Lock className="w-8 h-8 mx-auto mb-3 text-muted-foreground" />
                  <p className="text-muted-foreground mb-3">{cv.uploadLocked || 'CV optimization requires a paid plan or Single Pass credit'}</p>
                  <CheckoutButton href="/pricing?plan=standard&cycle=monthly" planId="standard" billingCycle="monthly" variant="gold" size="sm">
                    {t.pricing.pro.cta}
                  </CheckoutButton>
                </div>
              ) : (
                <>
                  <DocumentDropzone
                    label={language === 'tr' ? 'CV dosyasını bırakın' : 'Drop your CV'}
                    hint={language === 'tr' ? 'PDF, DOCX veya TXT. En fazla 10 MB.' : 'PDF, DOCX, or TXT. Max 10 MB.'}
                    onText={(text, file) => {
                      if (!text) {
                        setUploadedText('');
                        return;
                      }
                      setUploadedText(text);
                      trackEvent('cv_uploaded', { file_type: fileTypeFromName(file.name), source: 'cv_builder' });
                      toast.success(language === 'tr' ? 'Dosya okundu. Metni kontrol edin.' : 'File read. Review the text before optimizing.');
                    }}
                    onError={(message) => toast.error(message)}
                  />
                  <Textarea
                    value={uploadedText}
                    onChange={(e) => setUploadedText(e.target.value)}
                    placeholder={cv.pasteHint || 'Or paste your existing CV text here...'}
                    className="min-h-[250px]"
                  />
                  {isEnterprise && (
                    <div className="pt-4 border-t border-border space-y-2" data-testid="enterprise-multi-cv-import">
                      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                        {language === 'tr' ? 'Agency / Enterprise — Çoklu CV İçe Aktar' : 'Agency / Enterprise — Multi-CV Batch Import'}
                      </p>
                      <UniversalBatchUpload
                        mode="parse"
                        hideJobContext
                        ctaLabel="Upload multi-CV batch"
                        onBatchComplete={(data: BatchCompleteData) => {
                          const first = data.parsedCandidates[0];
                          if (!first) return;
                          setFullName(first.fullName);
                          setEmail(first.email || '');
                          setLocation(first.location || '');
                          setSummary(first.summary);
                          setSkills(first.skills.join(', '));
                          setEducation(first.education || '');
                          setExperience(first.workHistory.map(w => `${w.role} @ ${w.company} (${w.period})`).join('\n'));
                          setUploadedText(first.rawContent || first.summary);
                          setActiveTab('form');
                          toast.success(`Parsed ${first.fullName} into the builder`);
                        }}
                      />
                    </div>
                  )}
                </>
              )}
            </TabsContent>
          </Tabs>

          {/* Generate Button */}
          <Button
            onClick={handleGenerate}
            disabled={generating}
            variant="gold"
            size="xl"
            className="w-full"
          >
            {generating ? (
              <><Loader2 className="w-5 h-5 animate-spin" /> {cv.generating || 'Generating CV...'}</>
            ) : activeTab === 'upload' ? (
              <><Sparkles className="w-5 h-5" /> {cv.optimizeBtn || 'Optimize CV'}</>
            ) : (
              <><Sparkles className="w-5 h-5" /> {cv.generateBtn || 'Generate CV'}</>
            )}
          </Button>
          {!appSession.user && (
            <div className="mt-2 flex justify-center">
              <GuestRemainingBadge kind="cv" />
            </div>
          )}

          {/* Retry banner shown after a generation error */}
          {generateError && !generating && (
            <div className="mt-3 mb-5 flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm">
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
          {!generateError && <div className="mb-8" />}

          {/* Generated CV Output */}
          {generatedCV && (
            <div className="space-y-6">
              {/* Acceptance Score (Elite) */}
              {acceptanceScore && isElite && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-5">
                  <div className="flex items-center gap-3 mb-4">
                    <Target className="w-5 h-5 text-amber-500" />
                    <h3 className="text-lg font-bold text-foreground">{cv.acceptanceScore || 'Fit estimate'}</h3>
                    <span className={`text-2xl font-bold ml-auto ${
                      acceptanceScore.score >= 75 ? 'text-green-500' : acceptanceScore.score >= 50 ? 'text-amber-500' : 'text-red-500'
                    }`}>
                      {acceptanceScore.score}%
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {acceptanceScore.strengths?.length > 0 && (
                      <div>
                        <p className="text-sm font-medium text-green-500 mb-2 flex items-center gap-1">
                          <CheckCircle className="w-4 h-4" /> {cv.strengths || 'Strengths'}
                        </p>
                        <ul className="space-y-1">
                          {acceptanceScore.strengths.map((s: string, i: number) => (
                            <li key={i} className="text-sm text-muted-foreground">• {s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {acceptanceScore.weaknesses?.length > 0 && (
                      <div>
                        <p className="text-sm font-medium text-red-500 mb-2 flex items-center gap-1">
                          <XCircle className="w-4 h-4" /> {cv.weaknesses || 'Weaknesses'}
                        </p>
                        <ul className="space-y-1">
                          {acceptanceScore.weaknesses.map((w: string, i: number) => (
                            <li key={i} className="text-sm text-muted-foreground">• {w}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">This percentage is an estimate from the CV and the job text. It is not a hiring decision.</p>
                  {acceptanceScore.suggestions?.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-border">
                      <p className="text-sm font-medium text-primary mb-2">{cv.suggestions || 'Suggestions'}</p>
                      <ul className="space-y-1">
                        {acceptanceScore.suggestions.map((s: string, i: number) => (
                          <li key={i} className="text-sm text-muted-foreground">→ {s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* CV Preview */}
              <div className="rounded-xl border border-border bg-card p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-bold text-foreground">{cv.generatedTitle || 'Generated CV'}</h3>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={handleDownloadPDF}>
                      <Download className="w-4 h-4 mr-1" /> {cv.downloadPDF || 'PDF'}
                    </Button>
                    <Button variant="outline" size="sm" onClick={handleDownloadDOCX}>
                      <Download className="w-4 h-4 mr-1" /> {cv.downloadDOCX || 'DOCX'}
                    </Button>
                  </div>
                </div>
                <CVDocumentView text={generatedCV} title={fullName || 'Generated CV'} />
                {optimizationNotes && (
                  <div className="mt-4 space-y-1 text-xs text-muted-foreground">
                    {optimizationNotes.satisfied.length > 0 && <p>Already evidenced: {optimizationNotes.satisfied.join(', ')}</p>}
                    {optimizationNotes.missing.length > 0 && <p>Not evidenced in the source: {optimizationNotes.missing.join(', ')}</p>}
                    {optimizationNotes.guidance && <p>{optimizationNotes.guidance}</p>}
                  </div>
                )}
              </div>

              {/* Elite Apply Section */}
              {isElite && targetCompany && (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-5">
                  <div className="flex items-center gap-3 mb-3">
                    <Crown className="w-5 h-5 text-amber-500" />
                    <h3 className="text-lg font-bold text-foreground">{cv.optimizedApply || 'Optimized Apply'}</h3>
                  </div>
                  <p className="text-sm text-muted-foreground mb-4">
                    {cv.optimizedApplyDesc || 'Your CV has been optimized for'} {targetCompany}.
                  </p>
                  <div className="flex gap-3 flex-wrap">
                    <Button variant="gold" onClick={handleDownloadPDF}>
                      <Download className="w-4 h-4 mr-1" /> {cv.downloadOptimized || 'Download Optimized CV (PDF)'}
                    </Button>
                    <Button variant="gold-outline" onClick={handleDownloadDOCX}>
                      <Download className="w-4 h-4 mr-1" /> DOCX
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <MobileBottomNav />

      {/* CV Limit Modal */}
      {showCVLimitModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setShowCVLimitModal(false)}>
          <div className="bg-card border border-border rounded-2xl p-6 max-w-md w-full shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="text-center mb-6">
              <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
                <Lock className="w-7 h-7 text-primary" />
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">
                {language === 'tr' ? 'CV Hakkınız Doldu' : 'CV Limit Reached'}
              </h3>
              <p className="text-sm text-muted-foreground">
                {language === 'tr' 
                  ? 'CV oluşturma aylık kredileri, ücretsiz ilk CV hakkını veya Single Pass kredisini kullanır.'
                  : 'CV generation uses monthly credits, the free first CV, or a Single Pass. This screen does not apply a separate daily quota.'}
              </p>
            </div>

            <div className="space-y-3">
                  {/* Extra CV option: the one-time Single Pass, priced from SINGLE_PASS_USD */}
              <CheckoutButton
                href="/pricing"
                planId="single_pass"
                billingCycle="once"
                className="w-full flex items-center gap-3 p-4 rounded-xl border border-primary/30 bg-primary/5 hover:bg-primary/10 transition-colors text-left h-auto"
              >
                <FileText className="w-5 h-5 text-primary shrink-0" />
                <div className="flex-1">
                  <p className="text-sm font-semibold text-foreground">
                    {language === 'tr' ? `Ek CV Oluştur. $${CV_EXTRA_PRICE}` : `Get Extra CV. $${CV_EXTRA_PRICE}`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {language === 'tr' ? 'Tek seferlik ödeme, hemen kullan' : 'One-time payment, use instantly'}
                  </p>
                </div>
                <ArrowLeft className="w-4 h-4 text-primary rotate-180" />
              </CheckoutButton>

              {/* Upgrade option */}
              {!isPro ? (
                <CheckoutButton
                  href="/pricing"
                  planId="pro"
                  billingCycle="monthly"
                  className="w-full flex items-center gap-3 p-4 rounded-xl border border-primary bg-gradient-to-r from-primary/10 to-primary/5 hover:from-primary/20 hover:to-primary/10 transition-colors text-left h-auto"
                >
                  <Sparkles className="w-5 h-5 text-primary shrink-0" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-foreground">
                      {language === 'tr' ? 'Pro\'ya Yükselt' : 'Upgrade to Pro'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {language === 'tr' ? 'Aylık 2.500 kredi + tavsiye uyum tahmini' : '2,500 monthly credits + advisory fit estimate'}
                    </p>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-primary rotate-180" />
                </CheckoutButton>
              ) : (
                <CheckoutButton
                  href="/pricing"
                  planId="elite"
                  billingCycle="monthly"
                  className="w-full flex items-center gap-3 p-4 rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 to-amber-500/5 hover:from-amber-500/20 hover:to-amber-500/10 transition-colors text-left h-auto"
                >
                  <Crown className="w-5 h-5 text-amber-500 shrink-0" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-foreground">
                      {language === 'tr' ? 'Elite\'e Yükselt. Aylık 5.000 kredi' : 'Upgrade to Elite. 5,000 monthly credits'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {language === 'tr' ? 'Aylık 5.000 kredi ve Elite araçları' : '5,000 monthly credits and Elite tools'}
                    </p>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-amber-500 rotate-180" />
                </CheckoutButton>
              )}
            </div>

            <button 
              onClick={() => setShowCVLimitModal(false)}
              className="w-full mt-4 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              {language === 'tr' ? 'Kapat' : 'Close'}
            </button>
          </div>
        </div>
      )}

      <InsufficientCreditsModal
        open={showCreditsModal}
        onOpenChange={setShowCreditsModal}
        balance={appSession.remainingCredits || creditsBalance || 0}
        actionLabel="CV creation / optimization"
      />
      <PaywallModal
        open={!!paywallKind}
        kind={paywallKind ?? 'saas_upgrade'}
        onOpenChange={(next) => { if (!next) setPaywallKind(null); }}
      />
    </SwipeablePageWrapper>
  );
};

export default CVBuilder;
