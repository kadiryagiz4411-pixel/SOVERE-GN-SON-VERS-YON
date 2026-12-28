import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  ArrowLeft,
  BookmarkCheck,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  GitCompare,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { fileExtension, isSupportedDocument, readDocumentText } from '@/lib/documentText';
import {
  analyzeJobListing,
  validateClientJobUrl,
  type CvJobComparison,
  type JobAnalysisResult,
} from '@/lib/jobWorkflow';
import { getCvWorkflowCopy, type CvLivePhase } from '@/lib/jobWorkflowText';
import {
  deleteSavedCv,
  listSavedCvs,
  saveOriginalCv,
  saveTailoredCv,
  type SavedCvRecord,
} from '@/lib/savedCvStore';
import { PaidOperationError, runPaidCv } from '@/lib/paidOperations';
import { readDeviceVoiceProfile } from '@/lib/writingProfileStore';
import { newRequestId } from '@/lib/liveGenerate';
import { authorizePremiumDownload } from '@/lib/downloads';
import { exportCVAsDOCX, exportCVAsPDF } from '@/lib/cvExport';
import { CVDocumentView } from '@/components/documents/DocumentViews';
import { CVDiffViewer } from '@/components/dashboard/CVDiffViewer';
import {
  fileTypeFromName,
  recordProductActionAndTrackRepeat,
  scoreBucket,
  trackEvent,
} from '@/lib/analytics';
import { guestCanAct, openGuestGate, recordGuestAction, stashGuestDraft } from '@/lib/guestMode';

export interface JobUrlCvWorkflowProps {
  userId?: string | null;
  userEmail?: string | null;
  fullName?: string;
  phone?: string;
  location?: string;
  outputLanguage?: string;
  isPaid: boolean;
  canGenerate: boolean;
  initialCvText?: string;
  onSyncFields?: (fields: {
    targetRole?: string;
    targetCompany?: string;
    jobDescription?: string;
    uploadedText?: string;
  }) => void;
  onCreditsUpdated?: (info: { creditsRemaining?: number; usedFreeAllowance?: boolean }) => void;
  onInsufficientCredits?: () => void;
  onRequireAuth?: () => void;
}

type WorkflowStage = 'input' | 'comparison' | 'result';

export function JobUrlCvWorkflow({
  userId,
  userEmail,
  fullName = '',
  phone = '',
  location = '',
  outputLanguage = 'en',
  isPaid,
  canGenerate,
  initialCvText = '',
  onSyncFields,
  onCreditsUpdated,
  onInsufficientCredits,
  onRequireAuth,
}: JobUrlCvWorkflowProps) {
  const { language } = useLanguage();
  const copy = getCvWorkflowCopy(language);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [cvText, setCvText] = useState(initialCvText);
  const [cvFileName, setCvFileName] = useState('');
  const [cvSourceLabel, setCvSourceLabel] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [showRawCv, setShowRawCv] = useState(false);
  const [savedCvs, setSavedCvs] = useState<SavedCvRecord[]>([]);
  const [selectedSavedCvId, setSelectedSavedCvId] = useState<string | null>(null);

  const [jobUrl, setJobUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [livePhase, setLivePhase] = useState<CvLivePhase>('idle');
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [manualJobDescription, setManualJobDescription] = useState('');

  const [stage, setStage] = useState<WorkflowStage>('input');
  const [analysis, setAnalysis] = useState<JobAnalysisResult | null>(null);
  const [comparison, setComparison] = useState<CvJobComparison | null>(null);

  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [lastGenerateRequestId, setLastGenerateRequestId] = useState<string | null>(null);
  const [tailoredCv, setTailoredCv] = useState('');
  const [viewMode, setViewMode] = useState<'preview' | 'edit' | 'diff'>('preview');
  const [tailoredSaved, setTailoredSaved] = useState(false);
  const [optimizedScore, setOptimizedScore] = useState<number | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'docx' | null>(null);

  useEffect(() => {
    setSavedCvs(listSavedCvs(userId));
  }, [userId]);

  useEffect(() => {
    if (initialCvText && !cvText) {
      setCvText(initialCvText);
      setCvSourceLabel(copy.cvReady);
    }
  }, [initialCvText, cvText, copy.cvReady]);

  const handleCvFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    const ext = fileExtension(file.name);
    if (!isSupportedDocument(file) || (ext !== 'pdf' && ext !== 'docx' && ext !== 'txt')) {
      setUploadError(copy.errUnsupportedFormat);
      return;
    }

    setUploadBusy(true);
    setLivePhase('reading_cv');
    setUploadProgress(25);
    try {
      setUploadProgress(60);
      const extracted = await readDocumentText(file);
      setUploadProgress(100);
      setCvText(extracted);
      setCvFileName(file.name);
      setCvSourceLabel(file.name);
      setSelectedSavedCvId(null);
      onSyncFields?.({ uploadedText: extracted });
      trackEvent('cv_uploaded', { file_type: fileTypeFromName(file.name), source: 'cv_builder' });
      toast.success(copy.toastCvLoaded(file.name));
    } catch (err) {
      setUploadProgress(0);
      setUploadError(err instanceof Error ? err.message : copy.errReadFile);
    } finally {
      setUploadBusy(false);
      setLivePhase('idle');
    }
  };

  const handleSelectSavedCv = (record: SavedCvRecord) => {
    setUploadError(null);
    setCvText(record.text);
    setCvFileName(record.fileName || '');
    setCvSourceLabel(record.label);
    setSelectedSavedCvId(record.id);
    setUploadProgress(100);
    onSyncFields?.({ uploadedText: record.text });
    toast.success(copy.toastCvLoaded(record.label));
  };

  const handleSaveCurrentOriginalCv = () => {
    if (!userId) {
      toast.error(copy.errSignInToSave);
      return;
    }
    if (cvText.trim().length < 20) {
      toast.error(copy.errCvRequired);
      return;
    }
    const saved = saveOriginalCv(userId, {
      label: cvFileName || fullName || 'CV',
      text: cvText,
      fileName: cvFileName || null,
    });
    if (saved) {
      setSavedCvs(listSavedCvs(userId));
      setSelectedSavedCvId(saved.id);
      toast.success(copy.toastOriginalSaved);
    }
  };

  const handleRemoveCv = () => {
    setCvText('');
    setCvFileName('');
    setCvSourceLabel('');
    setSelectedSavedCvId(null);
    setUploadProgress(0);
    setUploadError(null);
    setComparison(null);
    onSyncFields?.({ uploadedText: '' });
  };

  const runAnalysis = async (mode: 'url' | 'manual') => {
    setUrlError(null);
    setGenerateError(null);

    if (cvText.trim().length < 20) {
      setUploadError(copy.errCvRequired);
      return;
    }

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

    setAnalyzing(true);
    setLivePhase(mode === 'url' ? 'fetching_job' : 'analyzing_job');
    try {
      const result = await analyzeJobListing({
        mode,
        workflow: 'cv',
        url: normalizedUrl || undefined,
        jobDescription: mode === 'manual' ? manualJobDescription.trim() : undefined,
        cvText: cvText.trim(),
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
      setComparison(result.cvComparison);
      setManualJobDescription(result.analysis.jobDescription);
      setFallbackOpen(false);
      setFallbackReason(null);
      setStage('comparison');
      onSyncFields?.({
        targetRole: result.analysis.jobTitle,
        targetCompany: result.analysis.companyName !== 'Not specified' ? result.analysis.companyName : '',
        jobDescription: result.analysis.jobDescription,
        uploadedText: cvText.trim(),
      });
    } finally {
      setAnalyzing(false);
      setLivePhase('idle');
    }
  };

  const handleCreateTailoredCv = async (isRetry = false) => {
    if (!analysis || cvText.trim().length < 20) {
      setGenerateError(copy.errAnalyzeBeforeGenerate);
      return;
    }

    if (!userId && !guestCanAct('cv')) {
      openGuestGate({ kind: 'cv' });
      return;
    }
    if (userId && !canGenerate) {
      onInsufficientCredits?.();
      return;
    }

    const requestId = isRetry && lastGenerateRequestId ? lastGenerateRequestId : newRequestId();
    setLastGenerateRequestId(requestId);
    setGenerating(true);
    setLivePhase('tailoring_cv');
    setGenerateError(null);
    setTailoredSaved(false);

    trackEvent('tailored_cv_generation_started', {
      source: 'cv_builder',
      extraction_mode: analysis.extractionMode,
      platform: analysis.platform,
    });

    try {
      const { text, data } = await runPaidCv(
        {
          mode: 'optimize',
          existingCvText: cvText.trim(),
          targetRole: analysis.jobTitle,
          targetCompany: analysis.companyName !== 'Not specified' ? analysis.companyName : '',
          jobDescription: analysis.jobDescription,
          outputLanguage: outputLanguage || language,
          tone: (() => {
            const voice = readDeviceVoiceProfile(userId);
            return voice.enabled ? voice.mode : undefined;
          })(),
        },
        { requestId },
      );

      setTailoredCv(text);
      setOptimizedScore(null);
      const rescored = await analyzeJobListing({
        mode: 'manual',
        workflow: 'cv',
        jobDescription: analysis.jobDescription,
        cvText: text,
      });
      if (rescored.ok && rescored.cvComparison) setOptimizedScore(rescored.cvComparison.fitScoreEstimate);
      setLastGenerateRequestId(null);
      setViewMode('preview');
      setStage('result');

      if (!userId) {
        recordGuestAction('cv');
        stashGuestDraft({ kind: 'cv', path: '/cv-builder', cvText: text });
      }

      onCreditsUpdated?.({
        creditsRemaining: typeof data.creditsRemaining === 'number' ? data.creditsRemaining : undefined,
        usedFreeAllowance: data.usedFreeAllowance === true,
      });

      trackEvent('tailored_cv_generation_completed', {
        source: 'cv_builder',
        extraction_mode: analysis.extractionMode,
        platform: analysis.platform,
        score_bucket: comparison ? scoreBucket(comparison.fitScoreEstimate) : 'unknown',
      });
      trackEvent('cv_optimized', {
        source: 'cv_builder',
        output_language: outputLanguage || language,
        is_guest: !userId,
        used_free_allowance: data.usedFreeAllowance === true,
      });
      recordProductActionAndTrackRepeat('cv', 'optimized');
      toast.success(copy.toastTailoredReady);
    } catch (err) {
      if (err instanceof PaidOperationError) {
        if (err.code === 'credits') {
          onInsufficientCredits?.();
        } else if (err.gate) {
          openGuestGate({ kind: 'cv' });
        } else if (err.code === 'auth') {
          onRequireAuth?.();
        }
        setGenerateError(err.message);
      } else {
        setGenerateError(err instanceof Error ? err.message : copy.errReadFile);
      }
    } finally {
      setGenerating(false);
      setLivePhase('idle');
    }
  };

  const handleSaveTailoredSeparately = () => {
    if (!userId) {
      toast.error(copy.errSignInToSave);
      return;
    }
    if (tailoredCv.trim().length < 20) return;
    const saved = saveTailoredCv(userId, {
      text: tailoredCv,
      jobTitle: analysis?.jobTitle,
      companyName: analysis?.companyName,
      jobUrl: analysis?.sourceUrl,
    });
    if (saved) {
      setSavedCvs(listSavedCvs(userId));
      setTailoredSaved(true);
      toast.success(copy.toastTailoredSaved);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    if (!tailoredCv.trim()) return;
    setExporting(format);
    setLivePhase('exporting');
    try {
      const grant = await authorizePremiumDownload();
      const slug = (analysis?.jobTitle || 'tailored-cv')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'tailored-cv';
      const opts = {
        fullName: fullName || undefined,
        email: userEmail || undefined,
        phone: phone || undefined,
        location: location || undefined,
        isPaid: isPaid || grant.watermarkFree,
      };
      if (format === 'pdf') {
        await exportCVAsPDF(tailoredCv, slug, opts);
      } else {
        await exportCVAsDOCX(tailoredCv, slug, opts);
      }
      trackEvent('document_exported', {
        document_type: 'cv',
        format,
        watermark_free: grant.watermarkFree,
        source: 'cv_builder',
      });
      toast.success(copy.toastExported(format));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.errReadFile);
    } finally {
      setExporting(null);
      setLivePhase('idle');
    }
  };

  const wordCount = cvText.trim() ? cvText.trim().split(/\s+/).length : 0;

  return (
    <section
      aria-label="Create a CV tailored to a job"
      data-testid="job-url-cv-workflow"
      className="mb-8 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm"
    >
      <div className="h-1 bg-primary" />
      <div className="p-4 sm:p-6 space-y-5">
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
              onClick={() => setStage(stage === 'result' ? 'comparison' : 'input')}
              className="border-border bg-background/60 text-foreground hover:bg-muted shrink-0"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              {stage === 'result' ? copy.backToAnalysis : copy.editCvOrUrl}
            </Button>
          )}
        </div>

        {/* Live stage-driven status pill */}
        {livePhase !== 'idle' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="cv-live-status"
            className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-medium text-foreground"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
            <span>{copy.phaseStatus[livePhase]}</span>
          </div>
        )}

        {/* INPUT STAGE */}
        {stage === 'input' && (
          <div className="space-y-5">
            {/* CV Upload / Saved CV */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{copy.cvLabel}</span>
                {cvText.trim().length >= 20 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRawCv((v) => !v)}
                      className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    >
                      {showRawCv ? copy.hideCvText : copy.reviewCvText}
                    </button>
                    {userId && !selectedSavedCvId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleSaveCurrentOriginalCv}
                        className="h-7 text-xs border-border bg-background/60 text-foreground hover:bg-muted"
                      >
                        <Save className="h-3 w-3 mr-1" /> {copy.saveOriginalCv}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {userId && savedCvs.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{copy.savedCvsHeading}:</span>
                  {savedCvs.slice(0, 6).map((item) => {
                    const isSelected = selectedSavedCvId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                          isSelected
                            ? 'border-primary/60 bg-primary/15 text-foreground font-semibold'
                            : 'border-border bg-background/60 text-foreground hover:border-primary/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectSavedCv(item)}
                          className="inline-flex items-center gap-1.5 text-left"
                        >
                          <FileText className="h-3.5 w-3.5 text-primary" />
                          <span className="max-w-[160px] truncate">{item.label}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {item.kind === 'tailored' ? copy.tailoredBadge : copy.originalBadge}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${item.label}`}
                          onClick={() => {
                            deleteSavedCv(userId, item.id);
                            setSavedCvs(listSavedCvs(userId));
                            if (selectedSavedCvId === item.id) setSelectedSavedCvId(null);
                          }}
                          className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  void handleCvFile(file);
                }}
              />

              {cvText.trim().length >= 20 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {cvSourceLabel || copy.cvReady}
                        </p>
                        <p className="text-xs text-muted-foreground">{copy.wordsExtracted(wordCount)}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="border-border bg-background/60 text-foreground hover:bg-muted"
                      >
                        <RefreshCw className="h-3.5 w-3.5 mr-1" /> {copy.replace}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleRemoveCv}
                        className="border-border bg-background/60 text-muted-foreground hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> {copy.remove}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(false);
                    void handleCvFile(event.dataTransfer.files?.[0]);
                  }}
                  className={`flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
                    dragOver
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-background/40 hover:border-primary/50 hover:bg-primary/5'
                  }`}
                >
                  <Upload className="mb-1.5 h-5 w-5 text-primary" />
                  <span className="text-sm font-semibold text-foreground">
                    {uploadBusy ? copy.dropzoneReading : copy.dropzoneIdle}
                  </span>
                  <span className="mt-0.5 text-xs text-muted-foreground">{copy.dropzoneHint}</span>
                  <span className="mt-2.5 inline-flex h-8 items-center rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground">
                    {copy.chooseFile}
                  </span>
                </button>
              )}

              {uploadBusy && (
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}

              {uploadError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{uploadError}</span>
                </div>
              )}

              {(showRawCv || (!cvText && uploadError)) && (
                <Textarea
                  value={cvText}
                  onChange={(e) => {
                    setCvText(e.target.value);
                    if (!cvSourceLabel) setCvSourceLabel(copy.cvReady);
                    onSyncFields?.({ uploadedText: e.target.value });
                  }}
                  placeholder={copy.pasteCvPlaceholder}
                  className="min-h-[140px] border-border bg-background text-foreground placeholder:text-muted-foreground"
                />
              )}
            </div>

            {/* Job URL Input */}
            <div className="space-y-2.5 border-t border-border pt-4">
              <label htmlFor="cv-job-url-input" className="text-sm font-semibold text-foreground block">
                {copy.jobUrlLabel}
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="cv-job-url-input"
                    type="url"
                    value={jobUrl}
                    onChange={(e) => {
                      setJobUrl(e.target.value);
                      if (urlError) setUrlError(null);
                    }}
                    placeholder="https://company.com/careers/job-title"
                    aria-label="Paste the job listing URL"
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

              {urlError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{urlError}</span>
                </div>
              )}

              {fallbackOpen && (
                <div
                  data-testid="cv-job-url-fallback"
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
                      {copy.analyzePastedJob}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* COMPARISON STAGE */}
        {stage === 'comparison' && analysis && comparison && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-xl border border-border bg-background/60 p-4 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-primary/15 text-primary border border-primary/30 hover:bg-primary/20">{analysis.seniority}</Badge>
                  <Badge variant="outline" className="border-border text-muted-foreground">
                    {analysis.workArrangement !== 'unspecified' ? analysis.workArrangement : analysis.location}
                  </Badge>
                  <Badge variant="outline" className="border-border text-muted-foreground">
                    {analysis.extractionMode === 'url' ? copy.extractedFromUrl : copy.manualJobText}
                  </Badge>
                </div>
                <h3 className="text-lg font-bold text-foreground">{analysis.jobTitle}</h3>
                <p className="text-sm text-muted-foreground">
                  {analysis.companyName} · {analysis.location}
                </p>
                {analysis.experienceRequirements !== 'Not explicitly stated' && (
                  <p className="text-xs text-muted-foreground">
                    <strong className="text-foreground">{copy.experienceLabel}:</strong> {analysis.experienceRequirements}
                  </p>
                )}
                {analysis.educationRequirements !== 'Not explicitly stated' && (
                  <p className="text-xs text-muted-foreground">
                    <strong className="text-foreground">{copy.educationLabel}:</strong> {analysis.educationRequirements}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-primary/30 bg-gradient-to-br from-primary/10 to-card p-4 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                    {copy.fitScoreHeading}
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-4xl font-extrabold text-foreground">{comparison.fitScoreEstimate}%</span>
                    <span className="text-xs font-semibold text-primary">{comparison.fitLabel}</span>
                  </div>
                </div>
                <p className="mt-2.5 text-[11px] leading-relaxed text-muted-foreground">{comparison.fitDisclaimer}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  {copy.matchingSkillsHeading}
                </p>
                {comparison.matchedSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {comparison.matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-md border border-emerald-500/25 bg-emerald-500/15 px-2 py-1 text-xs font-medium text-emerald-300"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{copy.limitedOverlap}</p>
                )}
                {comparison.matchingExperienceHighlights.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">
                    {comparison.matchingExperienceHighlights.slice(0, 3).map((line, i) => (
                      <li key={i}>• {line}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-border bg-background/60 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  {copy.missingKeywordsHeading}
                </p>
                {comparison.missingKeywords.length > 0 || comparison.weaklyRepresentedKeywords.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {comparison.weaklyRepresentedKeywords.map((kw) => (
                      <span
                        key={`w-${kw}`}
                        className="rounded-md border border-primary/30 bg-primary/15 px-2 py-1 text-xs font-medium text-primary"
                      >
                        {kw} ({copy.weakTag})
                      </span>
                    ))}
                    {comparison.missingKeywords.map((kw) => (
                      <span
                        key={`m-${kw}`}
                        className="rounded-md border border-border bg-muted px-2 py-1 text-xs font-medium text-foreground"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-emerald-400">{copy.allKeywordsPresent}</p>
                )}
                <p className="text-[11px] text-muted-foreground pt-1">{copy.truthfulnessNote}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-background/60 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  {copy.improvementsHeading}
                </p>
                <ul className="space-y-1.5 text-xs text-muted-foreground">
                  {comparison.improvementOpportunities.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      <span>{item}</span>
                    </li>
                  ))}
                  {comparison.atsReadabilityChecks
                    .filter((c) => c.status === 'improve')
                    .map((c, idx) => (
                      <li key={`ats-${idx}`} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground" />
                        <span><strong className="text-foreground">{c.area}:</strong> {c.detail}</span>
                      </li>
                    ))}
                </ul>
              </div>

              <div className="rounded-xl border border-border bg-background/60 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                  {copy.keyRequirementsHeading}
                </p>
                <ul className="space-y-1.5 text-xs text-muted-foreground">
                  {(analysis.requiredQualifications.length > 0
                    ? analysis.requiredQualifications
                    : analysis.responsibilities
                  ).slice(0, 5).map((req, idx) => (
                    <li key={idx}>• {req}</li>
                  ))}
                  {analysis.requiredQualifications.length === 0 && analysis.responsibilities.length === 0 && (
                    <li className="text-muted-foreground">{copy.requirementsFallbackNote}</li>
                  )}
                </ul>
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
                  onClick={() => void handleCreateTailoredCv(true)}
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
                aria-label="Create My Tailored CV"
                onClick={() => void handleCreateTailoredCv(false)}
                disabled={generating}
                className="bg-primary text-primary-foreground font-bold hover:bg-primary/90 px-8 shrink-0"
              >
                {generating ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> {copy.creatingTailoredCv}</>
                ) : (
                  <><Sparkles className="h-4 w-4 mr-2" /> {copy.createTailoredCv}</>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* RESULT STAGE */}
        {stage === 'result' && tailoredCv && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'preview' ? 'default' : 'outline'}
                  onClick={() => setViewMode('preview')}
                  className={viewMode === 'preview' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border bg-background/60 text-foreground hover:bg-muted'}
                >
                  <Eye className="h-3.5 w-3.5 mr-1.5" /> {copy.preview}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'edit' ? 'default' : 'outline'}
                  onClick={() => setViewMode('edit')}
                  className={viewMode === 'edit' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border bg-background/60 text-foreground hover:bg-muted'}
                >
                  <Edit3 className="h-3.5 w-3.5 mr-1.5" /> {copy.editCv}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'diff' ? 'default' : 'outline'}
                  onClick={() => setViewMode('diff')}
                  className={viewMode === 'diff' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border bg-background/60 text-foreground hover:bg-muted'}
                >
                  <GitCompare className="h-3.5 w-3.5 mr-1.5" /> {copy.compareOriginal}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {userId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleSaveTailoredSeparately}
                    disabled={tailoredSaved}
                    className="border-border bg-background/60 text-foreground hover:bg-muted"
                  >
                    {tailoredSaved ? (
                      <><BookmarkCheck className="h-3.5 w-3.5 mr-1.5 text-emerald-400" /> {copy.savedSeparately}</>
                    ) : (
                      <><Save className="h-3.5 w-3.5 mr-1.5" /> {copy.saveNewCv}</>
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleExport('pdf')}
                  disabled={exporting !== null}
                  className="bg-primary text-primary-foreground font-semibold hover:bg-primary/90"
                >
                  {exporting === 'pdf' ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1.5" />}
                  {copy.exportPdf}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('docx')}
                  disabled={exporting !== null}
                  className="border-border bg-background/60 text-foreground hover:bg-muted"
                >
                  {exporting === 'docx' ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1.5" />}
                  {copy.exportDocx}
                </Button>
              </div>
            </div>

            {viewMode === 'preview' && (
              <CVDocumentView
                text={tailoredCv}
                title={fullName || analysis?.jobTitle || 'CV'}
                subtitle={
                  analysis?.companyName && analysis.companyName !== 'Not specified'
                    ? `${copy.tailoredFor(analysis.jobTitle)} · ${analysis.companyName}`
                    : copy.tailoredFor(analysis?.jobTitle || 'Role')
                }
                paper={false}
              />
            )}

            {viewMode === 'edit' && (
              <Textarea
                value={tailoredCv}
                onChange={(e) => {
                  setTailoredCv(e.target.value);
                  setTailoredSaved(false);
                }}
                className="min-h-[420px] font-mono text-xs leading-relaxed border-border bg-background text-foreground"
              />
            )}

            {viewMode === 'diff' && (
              <div className="rounded-xl border border-border bg-background/80 p-4 text-foreground">
                <CVDiffViewer
                  originalCV={cvText}
                  optimizedCV={tailoredCv}
                  originalScore={comparison?.fitScoreEstimate ?? null}
                  optimizedScore={optimizedScore}
                  injectedKeywords={comparison?.matchedSkills.slice(0, 8) ?? []}
                  quantifiedBullets={0}
                  isPaid={isPaid}
                  onUnlock={() => onInsufficientCredits?.()}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
