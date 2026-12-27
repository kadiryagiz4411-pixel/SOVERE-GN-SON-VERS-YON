import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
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
import {
  PROPOSAL_ANALYSIS_PROGRESS_STEPS,
  analyzeJobListing,
  validateClientJobUrl,
  type JobAnalysisResult,
  type ProposalExperienceMatch,
  type UserProfileForMatch,
} from '@/lib/jobWorkflow';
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
  const [jobUrl, setJobUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressStepIdx, setProgressStepIdx] = useState(0);
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [manualJobDescription, setManualJobDescription] = useState('');

  // Saved CV background selector for authenticated users
  const [savedCvs, setSavedCvs] = useState<SavedCvRecord[]>([]);
  const [selectedCvId, setSelectedCvId] = useState<string>('');

  // Analysis & Experience match
  const [stage, setStage] = useState<Stage>('input');
  const [analysis, setAnalysis] = useState<JobAnalysisResult | null>(null);
  const [experienceMatch, setExperienceMatch] = useState<ProposalExperienceMatch | null>(null);

  // Proposal generation & editor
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

  useEffect(() => {
    if (!analyzing) return;
    setProgressStepIdx(0);
    const interval = window.setInterval(() => {
      setProgressStepIdx((prev) => (prev < PROPOSAL_ANALYSIS_PROGRESS_STEPS.length - 1 ? prev + 1 : prev));
    }, 900);
    return () => window.clearInterval(interval);
  }, [analyzing]);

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

    if (mode === 'url') {
      const check = validateClientJobUrl(jobUrl);
      if (check.ok === false) {
        setUrlError(check.message);
        return;
      }
      setFallbackOpen(false);
      setFallbackReason(null);
    } else if (manualJobDescription.trim().length < 40) {
      setUrlError('Please paste the full job or project description (at least 40 characters) so Sovereign can analyze it.');
      return;
    }

    const profilePayload = buildProfilePayload();
    if (overrideCvText !== undefined) {
      profilePayload.cvText = overrideCvText || null;
    }

    setAnalyzing(true);
    try {
      const result = await analyzeJobListing({
        mode,
        workflow: 'proposal',
        url: jobUrl.trim() || undefined,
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
      toast.success(`Analyzed "${result.analysis.jobTitle}". Review your matched experience below.`);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerateProposal = async (isRetry = false) => {
    if (!analysis) {
      setGenerateError('Analyze a job listing first.');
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
          outputLanguage,
          culturalTone,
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
        output_language: outputLanguage,
        is_guest: !userId,
        used_free_allowance: data.usedFreeAllowance === true,
      });
      recordProductActionAndTrackRepeat('proposal', 'generated');
      toast.success('Job-specific proposal generated. Review and customize before sending.');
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
        setGenerateError(err instanceof Error ? err.message : 'Could not generate proposal. Your job analysis is preserved.');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleRefine = async (style: 'shorten' | 'expand' | 'executive' | 'direct' | 'warm') => {
    if (!proposalText.trim() || !analysis) return;
    setRefining(style);
    try {
      const res = await postLiveOptimizeProposal({
        type: 'tone-optimization',
        optimizationType: 'tone-optimization',
        refinementStyle: style,
        proposal: proposalText,
        jobDescription: analysis.jobDescription,
        outputLanguage,
      });
      if (!res.ok || typeof res.data?.result !== 'string' || !res.data.result.trim()) {
        toast.error(res.error || 'Could not refine the proposal right now. Your draft is preserved.');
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
      toast.success(`Proposal updated (${style}).`);
    } finally {
      setRefining(null);
    }
  };

  const handleCopy = async () => {
    if (!proposalText.trim()) return;
    try {
      await navigator.clipboard.writeText(proposalText);
      setCopied(true);
      toast.success('Proposal copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not access clipboard. Select and copy the text manually.');
    }
  };

  const handleSaveHistory = async () => {
    if (!userId) {
      toast.error('Sign in to save proposals to your history.');
      return;
    }
    if (!proposalText.trim() || !analysis) return;
    setSaving(true);
    try {
      const jdWithSource = analysis.sourceUrl
        ? `Job URL: ${analysis.sourceUrl}\nRole: ${analysis.jobTitle}\n\n${analysis.jobDescription}`
        : `${analysis.jobTitle}\n\n${analysis.jobDescription}`;
      await saveProposal(userId, jdWithSource, proposalText.trim());
      setSavedToHistory(true);
      toast.success('Saved to your proposal history.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save to proposal history.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    if (!proposalText.trim()) return;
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
      toast.success(`Proposal exported as ${format.toUpperCase()}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not export ${format.toUpperCase()}.`);
    }
  };

  const stepIndex = stage === 'editor' ? 4 : stage === 'analysis' ? 2 : 1;

  return (
    <section
      aria-label="Create a proposal for a specific job"
      data-testid="job-url-proposal-workflow"
      className="mb-6 overflow-hidden rounded-2xl border border-stone-200 bg-white text-black shadow-sm"
    >
      <div className="h-1.5 bg-amber-400" />
      <div className="p-5 sm:p-6 space-y-5">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 mb-2">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Guided Job-to-Proposal Workflow
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-black">
              Create a proposal for a specific job
            </h2>
            <p className="mt-1 text-sm text-stone-600 max-w-2xl">
              Paste the job listing URL. Sovereign will analyze the project and create a proposal based on your actual experience and skills.
            </p>
          </div>
          {stage !== 'input' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setStage(stage === 'editor' ? 'analysis' : 'input')}
              className="border-stone-300 bg-white text-black hover:bg-stone-100 shrink-0"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              {stage === 'editor' ? 'Revisit Job Analysis' : 'Change Job URL'}
            </Button>
          )}
        </div>

        {/* Guided Steps */}
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {[
            { num: 1, label: 'Paste Job URL' },
            { num: 2, label: 'Analyze & Match' },
            { num: 3, label: 'Generate Proposal' },
            { num: 4, label: 'Edit & Save / Copy' },
          ].map((item) => {
            const active = stepIndex === item.num || (stage === 'analysis' && item.num === 3);
            const done = stepIndex > item.num;
            return (
              <li
                key={item.num}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 font-medium ${
                  active
                    ? 'border-amber-400 bg-amber-50 text-black'
                    : done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-stone-200 bg-stone-50 text-stone-500'
                }`}
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    active
                      ? 'bg-amber-400 text-black'
                      : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-stone-200 text-stone-600'
                  }`}
                >
                  {done ? <Check className="h-3 w-3" /> : item.num}
                </span>
                <span className="truncate">{item.label}</span>
              </li>
            );
          })}
        </ol>

        {/* STAGE 1: JOB URL INPUT */}
        {stage === 'input' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="proposal-job-url-input" className="text-sm font-semibold text-black block">
                Paste the job listing URL
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
                  <Input
                    id="proposal-job-url-input"
                    type="url"
                    value={jobUrl}
                    onChange={(e) => {
                      setJobUrl(e.target.value);
                      if (urlError) setUrlError(null);
                    }}
                    placeholder="https://company.com/careers/job-title"
                    className="pl-9 h-11 border-stone-300 bg-white text-black placeholder:text-stone-400"
                  />
                </div>
                <Button
                  type="button"
                  onClick={() => void runAnalysis('url')}
                  disabled={analyzing}
                  className="h-11 bg-amber-400 text-black font-semibold hover:bg-amber-300 px-6 shrink-0"
                >
                  {analyzing ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Analyzing…</>
                  ) : (
                    <><Target className="h-4 w-4 mr-2" /> Analyze Job</>
                  )}
                </Button>
              </div>
              <p className="text-xs text-stone-500">
                Works with public career pages, project briefs, and Upwork links (with instant manual fallback if a site blocks automated access).
              </p>
            </div>

            {userId && savedCvs.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-xs">
                <FileText className="h-3.5 w-3.5 text-amber-600" />
                <span className="font-medium text-stone-700">Experience source CV:</span>
                <select
                  aria-label="Select saved CV for experience matching"
                  value={selectedCvId}
                  onChange={(e) => setSelectedCvId(e.target.value)}
                  className="rounded border border-stone-300 bg-white px-2 py-1 text-xs text-black"
                >
                  <option value="">Profile skills & experience only</option>
                  {savedCvs.map((cv) => (
                    <option key={cv.id} value={cv.id}>
                      {cv.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {analyzing && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2" role="status" aria-live="polite">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                  Analyzing project & matching your experience
                </p>
                <ul className="space-y-1.5">
                  {PROPOSAL_ANALYSIS_PROGRESS_STEPS.map((label, idx) => (
                    <li
                      key={label}
                      className={`flex items-center gap-2 text-xs ${
                        idx < progressStepIdx
                          ? 'text-emerald-800 font-medium'
                          : idx === progressStepIdx
                            ? 'text-black font-semibold'
                            : 'text-stone-400'
                      }`}
                    >
                      {idx < progressStepIdx ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : idx === progressStepIdx ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                      ) : (
                        <span className="h-3.5 w-3.5 rounded-full border border-stone-300 inline-block" />
                      )}
                      {label}…
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {urlError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                <span>{urlError}</span>
              </div>
            )}

            {fallbackOpen && (
              <div
                data-testid="proposal-job-url-fallback"
                className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-black">
                      Automatic extraction was unavailable for this link
                    </p>
                    <p className="text-xs text-stone-700">
                      {fallbackReason || 'Your URL is preserved. Paste the job or project description below to continue through the exact same analysis and proposal pipeline.'}
                    </p>
                  </div>
                </div>
                <Textarea
                  value={manualJobDescription}
                  onChange={(e) => setManualJobDescription(e.target.value)}
                  placeholder="Paste the client brief, deliverables, required skills, and any client questions here…"
                  className="min-h-[170px] border-stone-300 bg-white text-black placeholder:text-stone-400"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => void runAnalysis('manual')}
                    disabled={analyzing}
                    className="bg-black text-white hover:bg-stone-800"
                  >
                    {analyzing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Target className="h-4 w-4 mr-2" />}
                    Analyze Pasted Brief
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 2: PROJECT SUMMARY & TRUTHFUL EXPERIENCE MATCH */}
        {stage === 'analysis' && analysis && experienceMatch && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Project Summary */}
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-black text-white hover:bg-black">
                    {analysis.isUpworkJob ? 'Upwork Job' : analysis.platform}
                  </Badge>
                  {analysis.budget && (
                    <Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-950">
                      Budget: {analysis.budget}
                    </Badge>
                  )}
                  {analysis.deadline && (
                    <Badge variant="outline" className="border-stone-300 text-stone-700">
                      Timeline: {analysis.deadline}
                    </Badge>
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-black">{analysis.jobTitle}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-stone-700">{analysis.clientOutcome}</p>
                </div>
                {analysis.deliverables.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-600 mb-1">
                      Deliverables & Scope
                    </p>
                    <ul className="space-y-1 text-xs text-stone-700">
                      {analysis.deliverables.slice(0, 4).map((d, i) => (
                        <li key={i}>• {d}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.clientQuestions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-900 mb-1">
                      Client Questions to Address
                    </p>
                    <ul className="space-y-1 text-xs text-stone-800">
                      {analysis.clientQuestions.map((q, i) => (
                        <li key={i}>? {q}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {analysis.proposalInstructions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-600 mb-1">
                      Proposal Instructions
                    </p>
                    <ul className="space-y-1 text-xs text-stone-700">
                      {analysis.proposalInstructions.map((inst, i) => (
                        <li key={i}>• {inst}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Truthful User Experience Match */}
              <div className="rounded-xl border border-amber-300 bg-amber-50/50 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-950">
                    Your Matched Experience (Truthful Only)
                  </p>
                  {userId && savedCvs.length > 0 && (
                    <select
                      aria-label="Switch saved CV"
                      value={selectedCvId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedCvId(nextId);
                        const nextCv = savedCvs.find((c) => c.id === nextId);
                        void runAnalysis('manual', nextCv?.text || '');
                      }}
                      className="rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] text-black"
                    >
                      <option value="">Profile only</option>
                      {savedCvs.map((cv) => (
                        <option key={cv.id} value={cv.id}>{cv.label}</option>
                      ))}
                    </select>
                  )}
                </div>
                <p className="text-xs text-stone-700">{experienceMatch.summary}</p>
                {experienceMatch.matchedSkills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {experienceMatch.matchedSkills.map((skill) => (
                      <span key={skill} className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-900">
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
                {experienceMatch.strongestSellingPoints.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-700 mb-1">
                      Strongest Truthful Selling Points
                    </p>
                    <ul className="space-y-1 text-xs text-stone-800">
                      {experienceMatch.strongestSellingPoints.map((pt, i) => (
                        <li key={i}>• {pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {experienceMatch.experienceGaps.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-600 mb-1">
                      Gaps Not Claimed (Honest Scope)
                    </p>
                    <p className="text-xs text-stone-600">
                      {experienceMatch.experienceGaps.join(', ')}
                    </p>
                  </div>
                )}
                <p className="text-[11px] text-stone-600">
                  Sovereign never invents past clients, portfolio items, years of experience, or achievements.
                </p>
              </div>
            </div>

            {generateError && (
              <div className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                <span className="flex-1">{generateError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleGenerateProposal(true)}
                  className="border-red-300 bg-white text-red-800 hover:bg-red-100 shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" /> Retry
                </Button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
              <p className="text-xs text-stone-600">
                Uses your standard proposal allowance (free first proposal, Single Pass, or 20 credits). You always review and submit manually.
              </p>
              <Button
                type="button"
                size="lg"
                onClick={() => void handleGenerateProposal(false)}
                disabled={generating}
                className="bg-amber-400 text-black font-bold hover:bg-amber-300 px-8 shrink-0"
              >
                {generating ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Generating Proposal…</>
                ) : (
                  <><Sparkles className="h-4 w-4 mr-2" /> Generate Job-Specific Proposal</>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STAGE 3: EDITABLE PROPOSAL EDITOR */}
        {stage === 'editor' && proposalText && (
          <div className="space-y-4">
            {/* Refinement & View Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={editorMode === 'edit' ? 'default' : 'outline'}
                  onClick={() => setEditorMode('edit')}
                  className={editorMode === 'edit' ? 'bg-black text-white hover:bg-stone-800' : 'border-stone-300 bg-white text-black hover:bg-stone-100'}
                >
                  <Edit3 className="h-3.5 w-3.5 mr-1.5" /> Edit
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={editorMode === 'preview' ? 'default' : 'outline'}
                  onClick={() => setEditorMode('preview')}
                  className={editorMode === 'preview' ? 'bg-black text-white hover:bg-stone-800' : 'border-stone-300 bg-white text-black hover:bg-stone-100'}
                >
                  <Eye className="h-3.5 w-3.5 mr-1.5" /> Preview
                </Button>
                <span className="mx-1 h-4 w-px bg-stone-200" />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('shorten')}
                  disabled={refining !== null}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  {refining === 'shorten' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Minimize2 className="h-3.5 w-3.5 mr-1" />}
                  Shorten
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('expand')}
                  disabled={refining !== null}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  {refining === 'expand' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Maximize2 className="h-3.5 w-3.5 mr-1" />}
                  Expand
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefine('executive')}
                  disabled={refining !== null}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  {refining === 'executive' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1" />}
                  Refine Tone
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleGenerateProposal(false)}
                  disabled={generating}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${generating ? 'animate-spin' : ''}`} />
                  Regenerate
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleCopy()}
                  className="bg-amber-400 text-black font-semibold hover:bg-amber-300"
                >
                  {copied ? <Check className="h-3.5 w-3.5 mr-1.5" /> : <Copy className="h-3.5 w-3.5 mr-1.5" />}
                  {copied ? 'Copied' : 'Copy Proposal'}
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
                className="min-h-[280px] text-sm leading-relaxed border-stone-300 bg-white text-black"
              />
            ) : (
              <ProposalDocumentView text={proposalText} />
            )}

            {/* Footer actions: Save to History, Export, Manual Upwork Open */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200">
              <div className="flex flex-wrap items-center gap-2">
                {userId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSaveHistory()}
                    disabled={saving || savedToHistory}
                    className="border-stone-300 bg-white text-black hover:bg-stone-100"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                    {savedToHistory ? 'Saved to History' : 'Save to Proposal History'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('pdf')}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  <Download className="h-3.5 w-3.5 mr-1" /> PDF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('docx')}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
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
                  className="border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                >
                  <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                  Open Job on Upwork (Manual Submit)
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
