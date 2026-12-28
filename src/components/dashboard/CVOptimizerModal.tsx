import { useState, useRef, useEffect } from 'react';
import { monthlyPriceLabel, singlePassLabel } from '@/config/money';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { supabase } from '@/integrations/supabase/client';
import { useSession } from '@/contexts/SessionContext';
import { OWNER_EMAIL } from '@/lib/superadmin';
import { PaidOperationError, runPaidCv } from '@/lib/paidOperations';
import { useLanguage } from '@/i18n/LanguageContext';
import { exportCVAsPDF, exportCVAsDOCX } from '@/lib/cvExport';
import { trackGrowthEvent } from '@/lib/growth/client';
import { authorizePremiumDownload } from '@/lib/downloads';
import { CVDocumentView } from '@/components/documents/DocumentViews';
import { CVDiffViewer } from '@/components/dashboard/CVDiffViewer';
import { GuaranteeBadge } from '@/components/GuaranteeBadge';
import {
  Upload, FileText, PenTool, Loader2, Download, Sparkles,
  CheckCircle, Target, Copy, Check, TrendingUp, Lock, Unlock, AlertTriangle,
  GitCompare, RotateCcw, AlertCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { COST_PER_ACTION, INSUFFICIENT_CREDITS_MESSAGE, hasActionCredits } from '@/lib/credits';
import { freeAllowanceRemaining } from '@/lib/freeAllowance';
import { fetchProfileByAuthId } from '@/lib/profileQuery';
import { InsufficientCreditsModal } from '@/components/credits/InsufficientCreditsModal';
import { PaywallModal } from '@/components/modals/PaywallModal';
import { paywallFromSession, type PaywallKind } from '@/lib/paywall';
import { guestCanAct, openGuestGate, recordGuestAction, stashGuestDraft } from '@/lib/guestMode';
import { GuestRemainingBadge } from '@/components/auth/GuestRemainingBadge';
import { postLiveCv, readGeneratedText } from '@/lib/liveGenerate';
import { readDocumentText } from '@/lib/documentText';
import { fileTypeFromName, recordProductActionAndTrackRepeat, trackEvent } from '@/lib/analytics';
import { analyzeATSMatch } from '@/services/atsService';

type Step = 'input' | 'teaser' | 'full' | 'diff';

interface TeaserResult {
  ats_score: number;
  visible_flaws: string[];
  hidden_flaws_count: number;
  total_flaws: number;
  top_strength: string;
}

interface CVOptimizerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userPlan?: string;
  creditsBalance?: number;
  onCreditsConsumed?: (remaining?: number) => void;
}

export const CVOptimizerModal = ({
  open,
  onOpenChange,
  userPlan = 'free',
  creditsBalance = 0,
  onCreditsConsumed,
}: CVOptimizerModalProps) => {
  const { language } = useLanguage();
  const [step, setStep] = useState<Step>('input');
  const [inputMethod, setInputMethod] = useState<'paste' | 'upload'>('paste');
  const [cvText, setCvText] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [targetRole, setTargetRole] = useState('');
  const [teaserResult, setTeaserResult] = useState<TeaserResult | null>(null);
  const [optimizedCV, setOptimizedCV] = useState('');
  const [score, setScore] = useState<number | null>(null);
  const [improvements, setImprovements] = useState<string[]>([]);
  const [injectedKeywords, setInjectedKeywords] = useState<string[]>([]);
  const [quantifiedBullets, setQuantifiedBullets] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const optimizeLockRef = useRef(false);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);
  const [optimizationNotes, setOptimizationNotes] = useState<{ satisfied: string[]; missing: string[]; guidance: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [rewriteDelivered, setRewriteDelivered] = useState(false);
  const [showCreditsModal, setShowCreditsModal] = useState(false);
  const [paywallKind, setPaywallKind] = useState<Exclude<PaywallKind, 'none'> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const session = useSession();
  const { isByokUnlimited, hasBYOKAccess, user: sessionUser } = session;
  const isModalUnlimited = isByokUnlimited || sessionUser?.email === OWNER_EMAIL;
  const isPaid = userPlan !== 'free';
  // Bypass credit check for superadmin / BYOK users.
  const hasCredits = isModalUnlimited || hasActionCredits(creditsBalance);
  const [freeCvsLeft, setFreeCvsLeft] = useState(0);
  const canUseIncludedCv = !sessionUser ? guestCanAct('cv') : freeCvsLeft > 0;
  const canUnlock = hasCredits || canUseIncludedCv;

  useEffect(() => {
    if (!open || !sessionUser) {
      setFreeCvsLeft(0);
      return;
    }
    let cancelled = false;
    void fetchProfileByAuthId(sessionUser.id, 'free_cvs_left').then(({ data }) => {
      if (!cancelled) setFreeCvsLeft(freeAllowanceRemaining(data as { free_cvs_left?: unknown } | null, 'cv'));
    });
    return () => { cancelled = true; };
  }, [open, sessionUser]);

  const txt = {
    title: language === 'tr' ? 'ATS CV Analiz & Optimize' : language === 'de' ? 'ATS CV Analyse & Optimierung' : 'ATS CV Analysis & Optimization',
    subtitle: language === 'tr' ? 'Ücretsiz belge karşılaştırması. Tam yeniden yazım ücretsiz CV hakkınızı veya 20 krediyi kullanır' : language === 'de' ? 'Kostenloser Dokumentvergleich. Die vollständige Überarbeitung nutzt Ihr kostenloses CV oder 20 Credits' : 'Free document comparison. A full rewrite uses your free CV, or 20 credits after that',
    paste: language === 'tr' ? 'Yapıştır' : 'Paste',
    upload: language === 'tr' ? 'Dosya Yükle' : 'Upload',
    cvPlaceholder: language === 'tr' ? 'CV / Özgeçmiş metninizi yapıştırın...' : 'Paste your CV / Resume text here...',
    jdPlaceholder: language === 'tr' ? 'Hedef iş ilanını yapıştırın (opsiyonel ama önerilir)' : 'Paste the target job description here (optional but recommended)',
    targetRole: language === 'tr' ? 'Hedef pozisyon (opsiyonel)' : 'Target role (optional)',
    analyze: language === 'tr' ? 'Ücretsiz ATS Analizi Yap' : 'Run Free ATS Analysis',
    analyzing: language === 'tr' ? 'Analiz ediliyor...' : 'Analyzing...',
    unlockFull: language === 'tr' ? `Tam Optimizasyonu Aç (${COST_PER_ACTION} kredi)` : `Unlock Full Optimization (${COST_PER_ACTION} credits)`,
    optimizing: language === 'tr' ? 'Optimize ediliyor...' : 'Optimizing...',
    downloadPDF: language === 'tr' ? 'PDF İndir' : 'Download PDF',
    downloadTxt: language === 'tr' ? 'TXT İndir' : 'Download TXT',
    result: language === 'tr' ? 'Optimize Edilmiş CV' : 'Optimized CV',
    copied: language === 'tr' ? 'Kopyalandı!' : 'Copied!',
    uploadHint: language === 'tr' ? 'PDF veya DOCX dosyası seçin' : 'Choose a PDF or DOCX file',
    noCredits: language === 'tr' ? 'Yetersiz kredi. Kredi satın alın veya plan yükseltin.' : 'Insufficient credits. Purchase credits or upgrade your plan.',
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast.error('File too large (max 5MB)'); return; }

    if (file.type === 'text/plain' || file.name.endsWith('.txt') || file.type === 'application/pdf' || file.name.endsWith('.pdf') || file.name.endsWith('.docx') || file.type.includes('wordprocessingml')) {
      try {
        const text = await readDocumentText(file);
        setCvText(text);
        trackEvent('cv_uploaded', { file_type: fileTypeFromName(file.name), source: 'dashboard_modal' });
        toast.success(file.name.endsWith('.pdf') ? 'PDF loaded! Review the text.' : 'File loaded!');
      } catch {
        toast.error('Could not read that file. Please paste the text.');
      }
      return;
    }
    toast.error('Unsupported file format');
  };

  const handleAnalyze = async () => {
    if (!cvText.trim() || cvText.trim().length < 50) {
      toast.error('Enter at least 50 characters');
      return;
    }
    setIsAnalyzing(true);
    setAnalyzeError(null);
    setTeaserResult(null);
    setRewriteDelivered(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const jobText = jobDescription.trim();
        const analysis = await analyzeATSMatch(cvText.trim(), jobText.length >= 20 ? jobText : cvText.trim(), false);
        const flaws = [
          ...analysis.hardSkillGaps.map((gap) => `The job text mentions ${gap.keyword}, which is not evidenced in this CV.`),
          ...analysis.formattingErrors.map((item) => item.issue),
        ];
        setTeaserResult({
          ats_score: jobText.length >= 20 ? analysis.matchScore : 0,
          visible_flaws: flaws.slice(0, 8),
          hidden_flaws_count: 0,
          total_flaws: flaws.length,
          top_strength: analysis.matchedKeywords[0] ? `Includes ${analysis.matchedKeywords[0]}` : '',
        });
        trackEvent('job_analysis_completed', { source: 'cv_optimizer_modal', is_guest: true });
        setStep('teaser');
        return;
      }

      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ats-teaser`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
            'apikey': String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''),
          },
          body: JSON.stringify({
            cvText: cvText.trim(),
            jobDescription: jobDescription.trim() || undefined,
            outputLanguage: language === 'tr' ? 'Turkish' : language === 'de' ? 'German' : language === 'fr' ? 'French' : 'English',
          }),
        }
      );

      // No fallback of any kind. A refused or failed request (401, 402, 403, 5xx) is an
      // error: the browser never retries with its own OpenAI key after the server said no.
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const errMsg = (errBody as any)?.error || `HTTP ${response.status}`;
        console.warn(`[CVOptimizer] ats-teaser failed (${response.status}).`);

        setAnalyzeError(errMsg);
        toast.error(`ATS Analysis Failed: ${errMsg}`);
        return;
      }

      const result = await response.json();
      setTeaserResult(result);
      trackEvent('job_analysis_completed', { source: 'cv_optimizer_modal', is_guest: false });
      setStep('teaser');
    } catch (err: any) {
      const msg = err?.message || err?.toString() || 'ATS Analysis failed. Unexpected error.';
      console.error('[SOVEREIGN_ERR] CVOptimizerModal handleAnalyze:', msg, err);
      setAnalyzeError(msg);
      toast.error('ATS Analysis Failed: ' + msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleUnlockFull = async () => {
    if (optimizeLockRef.current) return;
    optimizeLockRef.current = true;
    try {
    const { data: { user: liveUser } } = await supabase.auth.getUser();
    if (!liveUser) {
      if (!guestCanAct('cv')) {
        stashGuestDraft({ kind: 'cv', path: '/dashboard', cvText });
        openGuestGate({ kind: 'cv' });
        return;
      }
      setIsOptimizing(true);
      try {
        const live = await postLiveCv({
          mode: 'optimize',
          existingCvText: cvText.trim(),
          targetRole: targetRole.trim() || undefined,
          jobDescription: jobDescription.trim() || undefined,
        });
        const text = readGeneratedText(live.data, ['cv', 'proposal', 'optimizedCV']);
        if (!live.ok || !text) {
          if (live.status === 401) openGuestGate({ kind: 'cv' });
          else toast.error(live.error || 'Could not optimize this CV.');
          return;
        }
        setOptimizedCV(text);
        setScore(null);
        setRewriteDelivered(true);
        setStep('diff');
        recordGuestAction('cv');
        trackEvent('cv_optimized', { source: 'dashboard_modal', is_guest: true });
        recordProductActionAndTrackRepeat('cv', 'optimized');
        toast.success('CV optimized.');
      } finally {
        setIsOptimizing(false);
      }
      return;
    }
    const profileRow = liveUser
      ? (await fetchProfileByAuthId(liveUser.id)).data
      : null;
    const freeCvs = freeAllowanceRemaining(profileRow, 'cv');
    const usingFreeCv = !isModalUnlimited && freeCvs > 0;
    if (!usingFreeCv && !canUnlock) {
      const blocked = paywallFromSession({
        isOwner: isModalUnlimited,
        isUnlimited: isModalUnlimited,
        planType: session.planType,
        subscriptionTier: session.subscriptionTier,
        subscriptionStatus: session.subscriptionStatus,
        b2bSubscriptionStatus: session.b2bSubscriptionStatus,
        pastDueSince: session.pastDueSince,
        remainingCredits: creditsBalance,
        isTrialActive: session.isTrialActive,
        trialEndsAt: session.trialEndsAt,
        user: sessionUser,
      });
      if (blocked.kind !== 'none') {
        setPaywallKind(blocked.kind);
        return;
      }
      setShowCreditsModal(true);
      return;
    }

    void trackGrowthEvent('cv_optimization_started', { source: 'dashboard_modal' });
    if (!cvText.trim()) return;
    setIsOptimizing(true);
    setOptimizeError(null);
    setOptimizedCV('');
    setScore(null);
    setImprovements([]);
    setOptimizationNotes(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error('Please log in'); return; }

      const optLang = language === 'tr' ? 'tr' : language === 'de' ? 'de' : language === 'fr' ? 'fr' : 'en';

      // The verified /api/generate-cv (mode "optimize") is the only path for the
      // paid rewrite: it authenticates the caller and reserves/settles credits on
      // the server. The legacy optimize-cv Edge Function is never called, and a
      // failure never falls back to the Edge Function, a browser-side OpenAI call
      // or a retry with a new request id. Nothing here decides a charge: the
      // server alone spends the free allowance or credits.
      const { text, data } = await runPaidCv({
        mode: 'optimize',
        existingCvText: cvText.trim(),
        outputLanguage: optLang,
        targetRole: targetRole.trim() || undefined,
        jobDescription: jobDescription.trim() || undefined,
      });
      setOptimizedCV(text);
      const notes = data.optimizationNotes && typeof data.optimizationNotes === 'object'
        ? data.optimizationNotes as { satisfied?: unknown; missing?: unknown; guidance?: unknown }
        : null;
      setOptimizationNotes(notes ? {
        satisfied: Array.isArray(notes.satisfied) ? notes.satisfied.map((item) => String(item)) : [],
        missing: Array.isArray(notes.missing) ? notes.missing.map((item) => String(item)) : [],
        guidance: String(notes.guidance || ''),
      } : null);
      // The score shown here is a document comparison, not an ATS guarantee.
      setScore(null);
      setRewriteDelivered(true);
      setImprovements([]);
      setInjectedKeywords([]);
      setQuantifiedBullets(0);
      setStep('diff');
      const remaining = typeof data.creditsRemaining === 'number' ? data.creditsRemaining : undefined;
      if (remaining !== undefined || (typeof data.creditsCharged === 'number' && data.creditsCharged > 0)) {
        onCreditsConsumed?.(remaining);
      }
      trackEvent('cv_optimized', { source: 'dashboard_modal', is_guest: false });
      recordProductActionAndTrackRepeat('cv', 'optimized');
      toast.success('CV optimized!');
    } catch (err: unknown) {
      const failure = err instanceof PaidOperationError ? err : null;
      if (failure?.gate) {
        openGuestGate({ kind: 'cv' });
        return;
      }
      const msg = failure?.message || (err instanceof Error ? err.message : '') || 'CV Optimization failed. Unexpected error.';
      console.error('[SOVEREIGN_ERR] CVOptimizerModal handleUnlockFull:', msg, err);
      const displayMsg = failure?.code === 'credits'
        ? `${msg} Add a BYOK key in Profile Settings or choose a plan on the Pricing page.`
        : msg;
      setOptimizeError(displayMsg);
      toast.error(`CV Optimization Failed: ${displayMsg}`);
    } finally {
      setIsOptimizing(false);
    }
    } finally {
      optimizeLockRef.current = false;
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(optimizedCV);
    setCopied(true);
    toast.success(txt.copied);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([optimizedCV], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `optimized-cv-${new Date().toISOString().slice(0, 10)}.txt`; a.click();
    URL.revokeObjectURL(url);
    trackEvent('document_exported', { document_type: 'cv', format: 'txt', source: 'dashboard_modal' });
  };

  const handleDownloadPDF = async () => {
    const grant = await authorizePremiumDownload();
    try {
      await exportCVAsPDF(optimizedCV, `optimized-cv-${new Date().toISOString().slice(0, 10)}`, { isPaid: grant.watermarkFree, type: 'cv' });
    } catch {
      toast.error('PDF download failed. Please try again.');
      return;
    }
    trackEvent('document_exported', { document_type: 'cv', format: 'pdf', watermark_free: grant.watermarkFree, source: 'dashboard_modal' });
  };

  const handleDownloadDOCX = async () => {
    const grant = await authorizePremiumDownload();
    try {
      await exportCVAsDOCX(optimizedCV, `optimized-cv-${new Date().toISOString().slice(0, 10)}`, { isPaid: grant.watermarkFree, type: 'cv' });
    } catch {
      toast.error('DOCX download failed. Please try again.');
      return;
    }
    trackEvent('document_exported', { document_type: 'cv', format: 'docx', watermark_free: grant.watermarkFree, source: 'dashboard_modal' });
  };

  const getScoreColor = (s: number) => s >= 80 ? 'text-green-500' : s >= 60 ? 'text-amber-500' : 'text-red-500';
  const getScoreBarColor = (s: number) => s >= 80 ? 'bg-green-500' : s >= 60 ? 'bg-amber-500' : 'bg-red-500';

  const handleReset = () => { setStep('input'); setTeaserResult(null); setOptimizedCV(''); setScore(null); setImprovements([]); setInjectedKeywords([]); setQuantifiedBullets(0); };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[700px] bg-card border-border max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <Sparkles className="w-5 h-5 text-primary" />
            {txt.title}
          </DialogTitle>
          <p className="text-sm text-muted-foreground">{txt.subtitle}</p>
        </DialogHeader>

        {/* ── STEP 1: Input ── */}
        {step === 'input' && (
          <div className="space-y-4 mt-2">
            <Tabs value={inputMethod} onValueChange={(v) => setInputMethod(v as 'paste' | 'upload')}>
              <TabsList className="w-full">
                <TabsTrigger value="paste" className="flex-1 gap-2"><PenTool className="w-4 h-4" />{txt.paste}</TabsTrigger>
                <TabsTrigger value="upload" className="flex-1 gap-2"><Upload className="w-4 h-4" />{txt.upload}</TabsTrigger>
              </TabsList>
              <TabsContent value="paste" className="mt-3">
                <Textarea placeholder={txt.cvPlaceholder} value={cvText} onChange={(e) => setCvText(e.target.value)} className="min-h-[180px] resize-none text-sm" />
              </TabsContent>
              <TabsContent value="upload" className="mt-3">
                <div onClick={() => fileInputRef.current?.click()} className="border-2 border-dashed border-border rounded-xl p-8 text-center cursor-pointer hover:border-primary/50 transition-colors">
                  <Upload className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                  <p className="text-sm font-medium text-foreground mb-1">{txt.uploadHint}</p>
                  <p className="text-xs text-muted-foreground">PDF, DOCX, TXT. max 5MB</p>
                  <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt,.doc" onChange={handleFileUpload} className="hidden" />
                </div>
                {cvText && (
                  <div className="mt-3 p-3 rounded-lg bg-muted/50 border border-border">
                    <div className="flex items-center gap-2 mb-1">
                      <CheckCircle className="w-4 h-4 text-green-500" />
                      <span className="text-xs font-medium text-foreground">File loaded. {cvText.length} chars</span>
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">{cvText.slice(0, 150)}...</p>
                  </div>
                )}
              </TabsContent>
            </Tabs>

            {/* Job Description */}
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1 block">
                <Target className="w-3 h-3 inline mr-1" />
                Job Description (optional. improves accuracy)
              </label>
              <Textarea placeholder={txt.jdPlaceholder} value={jobDescription} onChange={(e) => setJobDescription(e.target.value)} className="min-h-[100px] resize-none text-sm" />
            </div>

            {/* Target Role */}
            <div>
              <label className="text-xs font-medium text-muted-foreground mb-1 block">
                <Target className="w-3 h-3 inline mr-1" />
                {txt.targetRole}
              </label>
              <Input placeholder="e.g. Frontend Developer, Marketing Manager" value={targetRole} onChange={(e) => setTargetRole(e.target.value)} className="text-sm" />
            </div>

            <Button variant="gold" className="w-full" size="lg" onClick={handleAnalyze} disabled={isAnalyzing || !cvText.trim() || cvText.trim().length < 50}>
              {isAnalyzing ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{txt.analyzing}</> : <><Sparkles className="w-4 h-4 mr-2" />{txt.analyze}</>}
            </Button>

            {analyzeError && !isAnalyzing && (
              <div className="flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                <span className="flex-1 text-red-300">{analyzeError}</span>
                <Button variant="outline" size="sm" onClick={handleAnalyze} className="gap-1.5 border-red-500/40 text-red-300 hover:bg-red-500/10 shrink-0">
                  <RotateCcw className="w-3.5 h-3.5" /> Retry
                </Button>
              </div>
            )}

            <p className="text-center text-xs text-muted-foreground">Free preview • No credits used</p>
          </div>
        )}

        {/* ── STEP 2: Teaser Result ── */}
        {step === 'teaser' && teaserResult && (
          <div className="space-y-5 mt-2">
            {/* ATS Score */}
            <div className="rounded-xl border border-border bg-muted/30 p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-primary" />
                  Document match
                </span>
                <span className={`text-3xl font-black ${getScoreColor(teaserResult.ats_score)}`}>
                  {teaserResult.ats_score}%
                </span>
              </div>
              <Progress value={teaserResult.ats_score} className={`h-2 ${getScoreBarColor(teaserResult.ats_score)}`} />
              {teaserResult.top_strength && (
                <p className="mt-2 text-xs text-muted-foreground">
                  <span className="text-green-500 font-medium">Strength:</span> {teaserResult.top_strength}
                </p>
              )}
            </div>

            {/* Visible Flaws */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                ATS Issues Found ({teaserResult.total_flaws} total)
              </h4>
              {teaserResult.visible_flaws.map((flaw, i) => (
                <div key={i} className="flex items-start gap-2 p-3 rounded-lg bg-red-500/5 border border-red-500/20">
                  <span className="w-5 h-5 rounded-full bg-red-500/20 text-red-500 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                  <p className="text-sm text-foreground">{flaw}</p>
                </div>
              ))}

              {teaserResult.hidden_flaws_count > 0 && (
                <p className="text-xs text-muted-foreground">
                  This preview lists the first issues only. The rewrite uses your CV text and does not open a separate hidden report.
                </p>
              )}
            </div>

            {/* Unlock CTA */}
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3">
              <div className="flex items-start gap-3">
                <Unlock className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Unlock Full CV Optimization</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Rewrite this CV against the job text. Missing requirements stay missing unless your real background already supports them.
                  </p>
                </div>
              </div>

              {canUnlock ? (
                <>
                  <Button variant="gold" className="w-full" size="lg" onClick={handleUnlockFull} disabled={isOptimizing}>
                    {isOptimizing
                      ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{txt.optimizing}</>
                      : <><Sparkles className="w-4 h-4 mr-2" />{isPaid ? 'Rewrite Full CV' : txt.unlockFull}</>
                    }
                  </Button>
                  {!sessionUser && (
                    <div className="flex justify-center">
                      <GuestRemainingBadge kind="cv" />
                    </div>
                  )}
                  {optimizeError && !isOptimizing && (
                    <div className="flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm">
                      <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                      <span className="flex-1 text-red-300">{optimizeError}</span>
                      <Button variant="outline" size="sm" onClick={handleUnlockFull} className="gap-1.5 border-red-500/40 text-red-300 hover:bg-red-500/10 shrink-0">
                        <RotateCcw className="w-3.5 h-3.5" /> Retry
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-2">
                  <Button variant="gold" className="w-full" size="lg" onClick={() => { onOpenChange(false); window.location.href = '/pricing'; }}>
                    <Lock className="w-4 h-4 mr-2" />
                    Unlock Full Optimization. {singlePassLabel()} or from {monthlyPriceLabel('standard')}
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">A full rewrite uses the free CV allowance, or 20 credits after that.</p>
                </div>
              )}
            </div>

            <Button variant="ghost" className="w-full" onClick={handleReset}>← Analyze a Different CV</Button>
          </div>
        )}

        {/* ── STEP 3: Diff View ── */}
        {step === 'diff' && (
          <div className="space-y-4 mt-2">
            {/* Score summary + improvements */}
            {score !== null && (
              <div className="rounded-xl border border-border bg-muted/30 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-foreground flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    Optimized CV Score
                  </span>
                  <span className={`text-2xl font-bold ${getScoreColor(score)}`}>{score}%</span>
                </div>
                <div className="w-full bg-muted rounded-full h-2 mb-3">
                  <div className={`h-2 rounded-full transition-all duration-700 ${getScoreBarColor(score)}`} style={{ width: `${score}%` }} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {improvements.map((imp, i) => (
                    <Badge key={i} variant="secondary" className="text-[10px] gap-1">
                      <CheckCircle className="w-3 h-3 text-green-500" />{imp}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {optimizationNotes && (
              <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
                <p className="text-sm font-medium text-foreground">What this rewrite is based on</p>
                {optimizationNotes.satisfied.length > 0 && (
                  <p className="text-xs text-muted-foreground">Already evidenced: {optimizationNotes.satisfied.join(', ')}</p>
                )}
                {optimizationNotes.missing.length > 0 && (
                  <p className="text-xs text-muted-foreground">Not evidenced in the source CV: {optimizationNotes.missing.join(', ')}</p>
                )}
                <p className="text-xs text-muted-foreground">{optimizationNotes.guidance}</p>
              </div>
            )}

            {/* Diff Viewer */}
            <CVDiffViewer
              originalCV={cvText}
              optimizedCV={optimizedCV}
              originalScore={teaserResult?.ats_score ?? null}
              optimizedScore={score}
              injectedKeywords={injectedKeywords}
              quantifiedBullets={quantifiedBullets}
              isPaid={canUnlock || rewriteDelivered}
              onUnlock={() => { window.location.href = '/pricing'; }}
            />

            {/* Guarantee badge */}
            <GuaranteeBadge />

            {/* Toggle to plain text */}
            <Button variant="ghost" size="sm" className="w-full" onClick={() => setStep('full')}>
              <FileText className="w-4 h-4 mr-2" />View Plain Optimized Text
            </Button>
          </div>
        )}

        {/* ── STEP 4: Full Optimized Plain Text ── */}
        {step === 'full' && (
          <div className="space-y-4 mt-2">
            {score !== null && (
              <div className="rounded-xl border border-border bg-muted/30 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium text-foreground flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-primary" />
                    Optimized CV Score
                  </span>
                  <span className={`text-2xl font-bold ${getScoreColor(score)}`}>{score}%</span>
                </div>
                <div className="w-full bg-muted rounded-full h-2 mb-3">
                  <div className={`h-2 rounded-full transition-all duration-700 ${getScoreBarColor(score)}`} style={{ width: `${score}%` }} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {improvements.map((imp, i) => (
                    <Badge key={i} variant="secondary" className="text-[10px] gap-1">
                      <CheckCircle className="w-3 h-3 text-green-500" />{imp}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-foreground">{txt.result}</h3>
                <Button variant="ghost" size="sm" onClick={handleCopy}>
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
              <CVDocumentView text={optimizedCV} title="Optimized CV" maxHeightClass="max-h-[300px]" />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button variant="gold" className="flex-1" onClick={handleDownloadPDF}><Download className="w-4 h-4 mr-2" />{txt.downloadPDF}</Button>
              <Button variant="outline" className="flex-1" onClick={handleDownloadDOCX}><Download className="w-4 h-4 mr-2" />DOCX</Button>
              <Button variant="outline" className="flex-1" onClick={handleDownloadTxt}><FileText className="w-4 h-4 mr-2" />{txt.downloadTxt}</Button>
            </div>

            <Button variant="ghost" size="sm" className="w-full" onClick={() => setStep('diff')}>
              <GitCompare className="w-4 h-4 mr-2" />View Before/After Diff
            </Button>
            <Button variant="ghost" className="w-full" onClick={handleReset}>← Optimize Another CV</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
    <InsufficientCreditsModal
      open={showCreditsModal}
      onOpenChange={setShowCreditsModal}
      balance={creditsBalance}
      actionLabel="CV Optimization"
    />
    <PaywallModal
      open={!!paywallKind}
      kind={paywallKind ?? 'saas_upgrade'}
      onOpenChange={(next) => { if (!next) setPaywallKind(null); }}
    />
    </>
  );
};
