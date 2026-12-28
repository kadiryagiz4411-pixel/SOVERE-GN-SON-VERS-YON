import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Target,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import {
  analyzeJobListing,
  validateClientJobUrl,
  type JobAnalysisResult,
  type ProposalExperienceMatch,
  type UserProfileForMatch,
} from '@/lib/jobWorkflow';
import { getProposalWorkflowCopy, type ProposalLivePhase } from '@/lib/jobWorkflowText';
import { listSavedCvs, type SavedCvRecord } from '@/lib/savedCvStore';
import { PaidOperationError, runPaidProposal } from '@/lib/paidOperations';
import { newRequestId, postLiveOptimizeProposal } from '@/lib/liveGenerate';
import { saveProposal } from '@/lib/proposals';
import { openUpworkJob } from '@/lib/upwork';
import { authorizePremiumDownload } from '@/lib/downloads';
import { exportProposalAsDOCX, exportProposalAsPDF } from '@/lib/cvExport';
import { ProposalDocumentView } from '@/components/documents/DocumentViews';
import { recordProductActionAndTrackRepeat, trackEvent } from '@/lib/analytics';
import { guestCanAct, openGuestGate, recordGuestAction, stashGuestDraft } from '@/lib/guestMode';
import { readDeviceVoiceProfile } from '@/lib/writingProfileStore';

export interface JobUrlProposalWorkflowProps {
  userId?: string | null;
  userEmail?: string | null;
  userProfile?: UserProfileForMatch | null;
  outputLanguage?: string;
  culturalTone?: string;
  platformType?: string;
  canGenerate: boolean;
  onSyncDashboard?: (payload: {
    jobDescription?: string;
    generatedProposal?: string;
    platformType?: string;
  }) => void;
  onCreditsUpdated?: (info: { creditsRemaining?: number; usedFreeAllowance?: boolean }) => void;
  onInsufficientCredits?: () => void;
  onRequireAuth?: () => void;
}

type Stage = 'input' | 'analysis' | 'editor';

export function JobUrlProposalWorkflow({
  userId,
  userEmail,
  userProfile,
  outputLanguage = 'en',
  culturalTone = 'professional',
  platformType = 'upwork',
  canGenerate,
  onSyncDashboard,
  onCreditsUpdated,
  onInsufficientCredits,
  onRequireAuth,
}: JobUrlProposalWorkflowProps) {
  const { language } = useLanguage();
  const copy = getProposalWorkflowCopy(language);

  const [jobUrl, setJobUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [livePhase, setLivePhase] = useState<ProposalLivePhase>('idle');
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [manualJobDescription, setManualJobDescription] = useState('');

  const [savedCvs, setSavedCvs] = useState<SavedCvRecord[]>([]);
  const [selectedCvId, setSelectedCvId] = useState<string>('');

  const [stage, setStage] = useState<Stage>('input');
  const [analysis, setAnalysis] = useState<JobAnalysisResult | null>(null);
  const [experienceMatch, setExperienceMatch] = useState<ProposalExperienceMatch | null>(null);

  const [generating, setGenerating] = useState(false);
  const [refining, setRefining] = useState<string | null>(null);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [lastRequestId, setLastRequestId] = useState<string | null>(null);
  const [proposalText, setProposalText] = useState('');
  const [editorMode, setEditorMode] = useState<'edit' | 'preview'>('edit');
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToHistory, setSavedToHistory] = useState(false);

  useEffect(() => {
    const list = listSavedCvs(userId);
    setSavedCvs(list);
    if (list.length > 0 && !selectedCvId) {
      setSelectedCvId(list[0].id);
    }
  }, [userId, selectedCvId]);

  const selectedCv = savedCvs.find((item) => item.id === selectedCvId) || null;

  const buildProfilePayload = (): UserProfileForMatch => ({
    fullName: userProfile?.fullName || null,
    profession: userProfile?.profession || null,
    bio: userProfile?.bio || null,
    skills: userProfile?.skills || [],
    experience: userProfile?.experience || null,
    portfolioProjects: userProfile?.portfolioProjects || [],
    cvText: selectedCv?.text || userProfile?.cvText || null,
    hourlyRate: userProfile?.hourlyRate ?? null,
  });

  const runAnalysis = async (mode: 'url' | 'manual', overrideCvText?: string) => {
    setUrlError(null);
    setGenerateError(null);

    let normalizedUrl = jobUrl.trim();
    if (mode === 'url') {
      const check = validateClientJobUrl(normalizedUrl);
      if (check.ok === false) {
        setUrlError(check.message);
        return;
      }
      normalizedUrl = check.url;
      setJobUrl(normalizedUrl);
      setFallbackOpen(false);
      setFallbackReason(null);
    } else if (manualJobDescription.trim().length < 40) {
      setUrlError(copy.errDescriptionShort);
      return;
    }

    const profilePayload = buildProfilePayload();
    if (overrideCvText !== undefined) {
      profilePayload.cvText = overrideCvText || null;
    }

    setAnalyzing(true);
    setLivePhase(mode === 'url' ? 'fetching_job' : 'analyzing_job');
    try {
      const result = await analyzeJobListing({
        mode,
        workflow: 'proposal',
        url: normalizedUrl || undefined,
        jobDescription: mode === 'manual' ? manualJobDescription.trim() : undefined,
        cvText: profilePayload.cvText || undefined,
        userProfile: profilePayload,
      });

      if (result.ok === false) {
        if (result.code === 'auth_expired') {
          setUrlError(result.error);
          onRequireAuth?.();
          return;
        }
        if (result.fallbackRequired) {
          setFallbackOpen(true);
          setFallbackReason(result.error);
        } else {
          setUrlError(result.error);
        }
        return;
      }

      setLivePhase('analyzing_job');
      setAnalysis(result.analysis);
      setExperienceMatch(result.experienceMatch);
      setManualJobDescription(result.analysis.jobDescription);
      setFallbackOpen(false);
      setFallbackReason(null);
      setStage('analysis');

      onSyncDashboard?.({
        jobDescription: result.analysis.jobDescription,
        platformType: result.analysis.isUpworkJob ? 'upwork' : platformType,
      });
    } finally {
      setAnalyzing(false);
      setLivePhase('idle');
    }
  };

  const handleGenerateProposal = async (isRetry = false) => {
    if (!analysis) {
      setGenerateError(copy.errAnalyzeFirst);
      return;
    }
    if (!userId && !guestCanAct('proposal')) {
      openGuestGate({ kind: 'proposal' });
      return;
    }
    if (userId && !canGenerate) {
      onInsufficientCredits?.();
      return;
    }

    const requestId = isRetry && lastRequestId ? lastRequestId : newRequestId();
    setLastRequestId(requestId);
    setGenerating(true);
    setLivePhase('generating_proposal');
    setGenerateError(null);
    setSavedToHistory(false);

    trackEvent('job_proposal_generation_started', {
      source: 'dashboard_proposal',
      extraction_mode: analysis.extractionMode,
      platform: analysis.platform,
      is_upwork: analysis.isUpworkJob,
    });

    const profilePayload = buildProfilePayload();
    const resolvedPlatform = analysis.isUpworkJob ? 'upwork' : platformType;

    try {
      const { text, data } = await runPaidProposal(
        {
          jobDescription: analysis.jobDescription,
          pageUrl: analysis.sourceUrl || undefined,
          platformType: resolvedPlatform,
          outputLanguage: outputLanguage || language,
          culturalTone,
          tone: (() => {
            const voice = readDeviceVoiceProfile(userId);
            return voice.enabled ? voice.mode : undefined;
          })(),
          customProfession: profilePayload.profession || undefined,
          userProfile: {
            skills: profilePayload.skills || [],
            experience: [profilePayload.bio, profilePayload.experience].filter(Boolean).join('\n') || undefined,
            hourly_rate: profilePayload.hourlyRate ?? undefined,
          },
          cvText: profilePayload.cvText || undefined,
          clientQuestions: analysis.clientQuestions,
          proposalInstructions: analysis.proposalInstructions,
          deliverables: analysis.deliverables,
        },
        { requestId },
      );

      setProposalText(text);
      setLastRequestId(null);
      setEditorMode('edit');
      setStage('editor');

      if (!userId) {
        recordGuestAction('proposal');
        stashGuestDraft({
          kind: 'proposal',
          path: '/dashboard',
          jobDescription: analysis.jobDescription,
          generatedProposal: text,
        });
      }

      onSyncDashboard?.({
        jobDescription: analysis.jobDescription,
        generatedProposal: text,
        platformType: resolvedPlatform,
      });

      onCreditsUpdated?.({
        creditsRemaining: typeof data.creditsRemaining === 'number' ? data.creditsRemaining : undefined,
        usedFreeAllowance: data.usedFreeAllowance === true,
      });

      trackEvent('job_proposal_generation_completed', {
        source: 'dashboard_proposal',
        extraction_mode: analysis.extractionMode,
        platform: analysis.platform,
        is_upwork: analysis.isUpworkJob,
      });
      trackEvent('proposal_generated', {
        source: 'dashboard_proposal',
        platform: resolvedPlatform,
        output_language: outputLanguage || language,
        is_guest: !userId,
        used_free_allowance: data.usedFreeAllowance === true,
      });
      recordProductActionAndTrackRepeat('proposal', 'generated');
    } catch (err) {
      if (err instanceof PaidOperationError) {
        if (err.code === 'credits') {
          onInsufficientCredits?.();
        } else if (err.gate) {
          openGuestGate({ kind: 'proposal' });
        } else if (err.code === 'auth') {
          onRequireAuth?.();
        }
        setGenerateError(err.message);
      } else {
        setGenerateError(err instanceof Error ? err.message : copy.errAnalyzeFirst);
      }
    } finally {
      setGenerating(false);
      setLivePhase('idle');
    }
  };

  const handleRefine = async (style: 'shorten' | 'expand' | 'executive' | 'direct' | 'warm') => {
    if (!proposalText.trim() || !analysis) return;
    setRefining(style);
    setLivePhase('refining');
    try {
      const res = await postLiveOptimizeProposal({
        type: 'tone-optimization',
        optimizationType: 'tone-optimization',
        refinementStyle: style,
        proposal: proposalText,
        jobDescription: analysis.jobDescription,
        outputLanguage: outputLanguage || language,
      });
      if (!res.ok || typeof res.data?.result !== 'string' || !res.data.result.trim()) {
        toast.error(res.error || copy.errAnalyzeFirst);
        return;
      }
      setProposalText(res.data.result.trim());
      setSavedToHistory(false);
      onSyncDashboard?.({ generatedProposal: res.data.result.trim() });
      trackEvent('proposal_refined', {
        source: 'dashboard_proposal',
        action_type: style,
        platform: analysis.platform,
      });
      recordProductActionAndTrackRepeat('proposal', 'refined');
      toast.success(copy.toastRefined);
    } finally {
      setRefining(null);
      setLivePhase('idle');
    }
  };

  const handleCopy = async () => {
    if (!proposalText.trim()) return;
    try {
      await navigator.clipboard.writeText(proposalText);
      setCopied(true);
      toast.success(copy.toastCopied);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(copy.errCopyFailed);
    }
  };

  const handleSaveHistory = async () => {
    if (!userId) return;
    if (!proposalText.trim() || !analysis) return;
    setSaving(true);
    try {
      const jdWithSource = analysis.sourceUrl
        ? `Job URL: ${analysis.sourceUrl}\nRole: ${analysis.jobTitle}\n\n${analysis.jobDescription}`
        : `${analysis.jobTitle}\n\n${analysis.jobDescription}`;
      await saveProposal(userId, jdWithSource, proposalText.trim());
      setSavedToHistory(true);
      toast.success(copy.toastSaved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.errAnalyzeFirst);
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    if (!proposalText.trim()) return;
    setLivePhase('exporting');
    try {
      const grant = await authorizePremiumDownload();
      const slug = (analysis?.jobTitle || 'job-proposal')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'job-proposal';
      const opts = {
        fullName: userProfile?.fullName || undefined,
        email: userEmail || undefined,
        isPaid: grant.watermarkFree,
      };
      if (format === 'pdf') await exportProposalAsPDF(proposalText, slug, opts);
      else await exportProposalAsDOCX(proposalText, slug, opts);
      trackEvent('document_exported', {
        document_type: 'proposal',
        format,
        watermark_free: grant.watermarkFree,
        source: 'dashboard_proposal',
      });
      toast.success(copy.toastExported(format));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.errCopyFailed);
    } finally {
      setLivePhase('idle');
    }
  };

  return (
    <section
      aria-label="Create a proposal for a specific job"
      data-testid="job-url-proposal-workflow"
      className="mb-6 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm"
    >
      <div className="h-1 bg-primary" />
      <div className="p-4 sm:p-6 space-y-4">
        {/* Compact Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
            {copy.heading}
          </h2>
          {stage !== 'input' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setStage(stage === 'editor' ? 'analysis' : 'input')}
              className="border-border bg-background/60 text-foreground hover:bg-muted shrink-0"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              {stage === 'editor' ? copy.revisitAnalysis : copy.changeJobUrl}
            </Button>
          )}
        </div>

        {/* Live stage-driven status pill */}
        {livePhase !== 'idle' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="proposal-live-status"
            className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-foreground"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
            <span>{copy.phaseStatus[livePhase]}</span>
          </div>
        )}

        {/* INPUT STAGE */}
        {stage === 'input' && (
          <div className="space-y-3">
            <div className="space-y-2">
              <label htmlFor="proposal-job-url-input" className="text-sm font-semibold text-foreground block">
                {copy.jobUrlLabel}
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="proposal-job-url-input"
                    type="url"
                    value={jobUrl}
                    onChange={(e) => {
                      setJobUrl(e.target.value);
                      if (urlError) setUrlError(null);
                    }}
                    placeholder="https://company.com/careers/job-title"
                    className="pl-9 h-11 border-border bg-background text-foreground placeholder:text-muted-foreground"
                  />
                </div>
                <Button
                  type="button"
                  onClick={() => void runAnalysis('url')}
                  disabled={analyzing}
                  className="h-11 bg-primary text-primary-foreground font-semibold hover:bg-primary/90 px-6 shrink-0"
                >
                  {analyzing ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> {copy.analyzing}</>
                  ) : (
                    <><Target className="h-4 w-4 mr-2" /> {copy.analyzeJob}</>
                  )}
                </Button>
              </div>
            </div>

            {userId && savedCvs.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-xs">
                <FileText className="h-3.5 w-3.5 text-primary" />
                <span className="font-medium text-muted-foreground">{copy.experienceSourceCv}:</span>
                <select
                  aria-label={copy.experienceSourceCv}
                  value={selectedCvId}
                  onChange={(e) => setSelectedCvId(e.target.value)}
                  className="rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
                >
                  <option value="">{copy.profileOnly}</option>
                  {savedCvs.map((cv) => (
                    <option key={cv.id} value={cv.id}>{cv.label}</option>
                  ))}
                </select>
              </div>
            )}

            {urlError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
                <span>{urlError}</span>
              </div>
            )}

            {fallbackOpen && (
              <div
                data-testid="proposal-job-url-fallback"
                className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-primary mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">{copy.fallbackTitle}</p>
                    <p className="text-xs text-muted-foreground">{fallbackReason || copy.fallbackDefaultReason}</p>
                  </div>
                </div>
                <Textarea
                  value={manualJobDescription}
                  onChange={(e) => setManualJobDescription(e.target.value)}
                  placeholder={copy.fallbackPlaceholder}
                  className="min-h-[150px] border-border bg-background text-foreground placeholder:text-muted-foreground"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => void runAnalysis('manual')}
                    disabled={analyzing}
                    className="bg-primary text-primary-foreground font-semibold hover:bg-primary/90"
                  >
                    {analyzing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Target className="h-4 w-4 mr-2" />}
                    {copy.analyzePastedBrief}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ANALYSIS STAGE */}
        {stage === 'analysis' && analysis && experienceMatch && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-background/60 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-primary/15 text-primary border border-primary/30 hover:bg-primary/20">
                    {analysis.isUpworkJob ? copy.upworkBadge : analysis.platform}
                  </Badge>
                  {analysis.budget && (
                    <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
                      {copy.budgetLabel}: {analysis.budget}
                    </Badge>
                  )}
                  {analysis.deadline && (
                    <Badge variant="outline" className="border-border text-muted-foreground">
                      {copy.timelineLabel}: {analysis.deadline}
                    </Badge>
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">{analysis.jobTitle}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{analysis.clientOutcome}</p>
                </div>
                {analysis.deliverables.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      {copy.deliverablesHeading}
                    </p>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {analysis.deliverables.slice(0, 4).map((d, i) => (
                        <li key={i}>• {d}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.clientQuestions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-primary mb-1">
                      {copy.clientQuestionsHeading}
                    </p>
                    <ul className="space-y-1 text-xs text-foreground">
                      {analysis.clientQuestions.map((q, i) => (
                        <li key={i}>? {q}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.proposalInstructions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      {copy.instructionsHeading}
                    </p>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {analysis.proposalInstructions.map((inst, i) => (
                        <li key={i}>• {inst}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 to-card p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                    {copy.matchedExperienceHeading}
                  </p>
                  {userId && savedCvs.length > 0 && (
                    <select
                      aria-label={copy.experienceSourceCv}
                      value={selectedCvId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedCvId(nextId);
                        const nextCv = savedCvs.find((c) => c.id === nextId);
                        void runAnalysis('manual', nextCv?.text || '');
                      }}
                      className="rounded border border-border bg-background px-2 py-0.5 text-[11px] text-foreground"
                    >
                      <option value="">{copy.profileOnly}</option>
                      {savedCvs.map((cv) => (
                        <option key={cv.id} value={cv.id}>{cv.label}</option>
                      ))}
                    </select>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{experienceMatch.summary}</p>
                {experienceMatch.matchedSkills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {experienceMatch.matchedSkills.map((skill) => (
                      <span key={skill} className="rounded-md border border-emerald-500/25 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
                {experienceMatch.strongestSellingPoints.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-foreground mb-1">
                      {copy.sellingPointsHeading}
                    </p>
                    <ul className="space-y-1 text-xs text-muted-foreground">
                      {experienceMatch.strongestSellingPoints.map((pt, i) => (
                        <li key={i}>• {pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {experienceMatch.experienceGaps.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      {copy.gapsHeading}
                    </p>
                    <p className="text-xs text-muted-foreground">{experienceMatch.experienceGaps.join(', ')}</p>
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">{copy.truthfulnessNote}</p>
              </div>
            </div>

            {generateError && (
              <div className="flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
                <span className="flex-1">{generateError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleGenerateProposal(true)}
                  className="border-red-500/40 bg-background/60 text-red-300 hover:bg-red-500/15 shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" /> {copy.retry}
                </Button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
              <p className="text-xs text-muted-foreground">{copy.allowanceNote}</p>
              <Button
                type="button"
                size="lg"
                aria-label="Generate Job-Specific Proposal"
                onClick={() => void handleGenerateProposal(false)}
                disabled={generating}
                className="bg-primary text-primary-foreground font-bold hover:bg-primary/90 px-8 shrink-0"
              >
                {generating ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> {copy.generatingProposal}</>
                ) : (
                  <><Sparkles className="h-4 w-4 mr-2" /> {copy.generateProposal}</>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* EDITOR STAGE */}
        {stage === 'editor' && proposalText && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={editorMode === 'edit' ? 'default' : 'outline'}
                  onClick={() => setEditorMode('edit')}
                  className={editorMode === 'edit' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border bg-background/60 text-foreground hover:bg-muted'}
                >
                  <Edit3 className="h-3.5 w-3.5 mr-1.5" /> {copy.edit}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={editorMode === 'preview' ? 'default' : 'outline'}
                  onClick={() => setEditorMode('preview')}
                  className={editorMode === 'preview' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border bg-background/60 text-foreground hover:bg-muted'}
                >
                  <Eye className="h-3.5 w-3.5 mr-1.5" /> {copy.preview}
                </Button>
                <span className="mx-1 h-4 w-px bg-border hidden sm:inline-block" />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('shorten')}
                  disabled={refining !== null}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  {refining === 'shorten' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Minimize2 className="h-3.5 w-3.5 mr-1" />}
                  {copy.shorten}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('expand')}
                  disabled={refining !== null}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  {refining === 'expand' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Maximize2 className="h-3.5 w-3.5 mr-1" />}
                  {copy.expand}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('executive')}
                  disabled={refining !== null}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  {refining === 'executive' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1" />}
                  {copy.refineTone}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleGenerateProposal(false)}
                  disabled={generating}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${generating ? 'animate-spin' : ''}`} />
                  {copy.regenerate}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleCopy()}
                  className="bg-primary text-primary-foreground font-semibold hover:bg-primary/90"
                >
                  {copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
                  {copied ? copy.copied : copy.copyProposal}
                </Button>
              </div>
            </div>

            {editorMode === 'edit' ? (
              <Textarea
                value={proposalText}
                onChange={(e) => {
                  setProposalText(e.target.value);
                  setSavedToHistory(false);
                  onSyncDashboard?.({ generatedProposal: e.target.value });
                }}
                className="min-h-[280px] text-sm leading-relaxed border-border bg-background text-foreground"
              />
            ) : (
              <ProposalDocumentView text={proposalText} />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
              <div className="flex flex-wrap items-center gap-2">
                {userId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSaveHistory()}
                    disabled={saving || savedToHistory}
                    className="border-border bg-background/60 text-foreground hover:bg-muted"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                    {savedToHistory ? copy.savedToHistory : copy.saveToHistory}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('pdf')}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> PDF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('docx')}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> DOCX
                </Button>
              </div>

              {analysis?.isUpworkJob && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openUpworkJob(analysis.sourceUrl)}
                  className="border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                  {copy.openOnUpwork}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
