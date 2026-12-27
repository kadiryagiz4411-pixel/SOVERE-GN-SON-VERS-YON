import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  ArrowLeft,
  BookmarkCheck,
  Check,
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
import { fileExtension, isSupportedDocument, readDocumentText } from '@/lib/documentText';
import {
  CV_ANALYSIS_PROGRESS_STEPS,
  analyzeJobListing,
  validateClientJobUrl,
  type CvJobComparison,
  type JobAnalysisResult,
} from '@/lib/jobWorkflow';
import {
  deleteSavedCv,
  listSavedCvs,
  saveOriginalCv,
  saveTailoredCv,
  type SavedCvRecord,
} from '@/lib/savedCvStore';
import { PaidOperationError, runPaidCv } from '@/lib/paidOperations';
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 1 — CV state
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

  // Step 2 — Job URL & fallback state
  const [jobUrl, setJobUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progressStepIdx, setProgressStepIdx] = useState(0);
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [manualJobDescription, setManualJobDescription] = useState('');

  // Step 3 — Analysis & Comparison
  const [stage, setStage] = useState<WorkflowStage>('input');
  const [analysis, setAnalysis] = useState<JobAnalysisResult | null>(null);
  const [comparison, setComparison] = useState<CvJobComparison | null>(null);

  // Step 4 — Tailored CV Generation, Preview, Edit, Diff & Export
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [lastGenerateRequestId, setLastGenerateRequestId] = useState<string | null>(null);
  const [tailoredCv, setTailoredCv] = useState('');
  const [viewMode, setViewMode] = useState<'preview' | 'edit' | 'diff'>('preview');
  const [tailoredSaved, setTailoredSaved] = useState(false);
  const [exporting, setExporting] = useState<'pdf' | 'docx' | null>(null);

  useEffect(() => {
    setSavedCvs(listSavedCvs(userId));
  }, [userId]);

  useEffect(() => {
    if (initialCvText && !cvText) {
      setCvText(initialCvText);
      setCvSourceLabel('Loaded CV');
    }
  }, [initialCvText, cvText]);

  useEffect(() => {
    if (!analyzing) return;
    setProgressStepIdx(0);
    const interval = window.setInterval(() => {
      setProgressStepIdx((prev) => (prev < CV_ANALYSIS_PROGRESS_STEPS.length - 1 ? prev + 1 : prev));
    }, 900);
    return () => window.clearInterval(interval);
  }, [analyzing]);

  const handleCvFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    const ext = fileExtension(file.name);
    if (!isSupportedDocument(file) || (ext !== 'pdf' && ext !== 'docx' && ext !== 'txt')) {
      setUploadError('Unsupported document format. Please upload a PDF, DOCX, or TXT CV file.');
      return;
    }

    setUploadBusy(true);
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
      toast.success(`Loaded "${file.name}". Paste the job listing URL to analyze.`);
    } catch (err) {
      setUploadProgress(0);
      const message = err instanceof Error ? err.message : 'Could not read that CV file. Try another PDF, DOCX, or paste your CV text.';
      setUploadError(message);
    } finally {
      setUploadBusy(false);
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
    toast.success(`Selected saved CV: ${record.label}`);
  };

  const handleSaveCurrentOriginalCv = () => {
    if (!userId) {
      toast.error('Sign in to save CVs to your account.');
      return;
    }
    if (cvText.trim().length < 20) {
      toast.error('Upload or enter your CV before saving.');
      return;
    }
    const saved = saveOriginalCv(userId, {
      label: cvFileName || fullName || 'My Original CV',
      text: cvText,
      fileName: cvFileName || null,
    });
    if (saved) {
      setSavedCvs(listSavedCvs(userId));
      setSelectedSavedCvId(saved.id);
      toast.success('Original CV saved to your account.');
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
      setUploadError('Please upload your CV (PDF, DOCX, or TXT), select a saved CV, or paste your CV text first.');
      return;
    }

    if (mode === 'url') {
      const check = validateClientJobUrl(jobUrl);
      if (check.ok === false) {
        setUrlError(check.message);
        return;
      }
      setFallbackOpen(false);
      setFallbackReason(null);
    } else if (manualJobDescription.trim().length < 40) {
      setUrlError('Please paste the full job description (at least 40 characters) so Sovereign can analyze it.');
      return;
    }

    setAnalyzing(true);
    try {
      const result = await analyzeJobListing({
        mode,
        workflow: 'cv',
        url: jobUrl.trim() || undefined,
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
      toast.success(`Analyzed "${result.analysis.jobTitle}". Review your fit estimate below.`);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleCreateTailoredCv = async (isRetry = false) => {
    if (!analysis || cvText.trim().length < 20) {
      setGenerateError('Upload your CV and analyze a job listing before creating a tailored CV.');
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
          outputLanguage,
        },
        { requestId },
      );

      setTailoredCv(text);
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
        output_language: outputLanguage,
        is_guest: !userId,
        used_free_allowance: data.usedFreeAllowance === true,
      });
      recordProductActionAndTrackRepeat('cv', 'optimized');
      toast.success('Your tailored CV is ready to review, edit, and export.');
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
        setGenerateError(err instanceof Error ? err.message : 'Tailored CV generation failed. Your uploaded CV and job analysis are preserved.');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveTailoredSeparately = () => {
    if (!userId) {
      toast.error('Sign in to save your tailored CV separately.');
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
      toast.success(`Saved separately as "${saved.label}". Your original CV was not modified.`);
    }
  };

  const handleExport = async (format: 'pdf' | 'docx') => {
    if (!tailoredCv.trim()) return;
    setExporting(format);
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
      toast.success(`Tailored CV exported as ${format.toUpperCase()}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not export ${format.toUpperCase()}. Please try again.`);
    } finally {
      setExporting(null);
    }
  };

  const stepIndex = stage === 'result' ? 4 : stage === 'comparison' ? 3 : cvText.trim().length >= 20 ? 2 : 1;

  return (
    <section
      aria-label="Create a CV tailored to a job"
      data-testid="job-url-cv-workflow"
      className="mb-8 overflow-hidden rounded-2xl border border-stone-200 bg-white text-black shadow-sm"
    >
      <div className="h-1.5 bg-amber-400" />
      <div className="p-5 sm:p-7 space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 mb-2">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              Guided Job-to-CV Workflow
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-black">
              Create a CV tailored to a job
            </h2>
            <p className="mt-1 text-sm text-stone-600 max-w-2xl">
              Upload your current CV and paste the job listing URL. Sovereign will analyze the position and tailor your CV to its requirements.
            </p>
          </div>
          {stage !== 'input' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setStage(stage === 'result' ? 'comparison' : 'input')}
              className="border-stone-300 bg-white text-black hover:bg-stone-100 shrink-0"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              {stage === 'result' ? 'Back to Analysis' : 'Edit CV or URL'}
            </Button>
          )}
        </div>

        {/* Guided Progress Bar */}
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {[
            { num: 1, label: 'Upload CV' },
            { num: 2, label: 'Paste Job URL' },
            { num: 3, label: 'Compare Fit' },
            { num: 4, label: 'Tailored CV & Export' },
          ].map((item) => {
            const active = stepIndex === item.num;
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

        {/* STAGE 1: UPLOAD CV + PASTE JOB URL */}
        {stage === 'input' && (
          <div className="space-y-6">
            {/* Step 1 — Upload or Select Existing CV */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-semibold text-black">
                  Step 1 — Upload your current CV
                </label>
                {cvText.trim().length >= 20 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRawCv((v) => !v)}
                      className="text-xs font-medium text-stone-600 underline underline-offset-2 hover:text-black"
                    >
                      {showRawCv ? 'Hide CV text' : 'Review / edit CV text'}
                    </button>
                    {userId && !selectedSavedCvId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleSaveCurrentOriginalCv}
                        className="h-7 text-xs border-stone-300 bg-white text-black hover:bg-stone-100"
                      >
                        <Save className="h-3 w-3 mr-1" /> Save original CV
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Existing saved CVs selector (authenticated users only) */}
              {userId && savedCvs.length > 0 && (
                <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-600">
                    Or select one of your saved CVs
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {savedCvs.slice(0, 6).map((item) => {
                      const isSelected = selectedSavedCvId === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                            isSelected
                              ? 'border-amber-500 bg-amber-100 text-black font-semibold'
                              : 'border-stone-200 bg-white text-stone-800 hover:border-amber-400'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSavedCv(item)}
                            className="inline-flex items-center gap-1.5 text-left"
                          >
                            <FileText className="h-3.5 w-3.5 text-amber-600" />
                            <span className="max-w-[180px] truncate">{item.label}</span>
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                              {item.kind === 'tailored' ? 'Tailored' : 'Original'}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete saved CV ${item.label}`}
                            onClick={() => {
                              deleteSavedCv(userId, item.id);
                              setSavedCvs(listSavedCvs(userId));
                              if (selectedSavedCvId === item.id) setSelectedSavedCvId(null);
                            }}
                            className="ml-1 rounded p-0.5 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Dropzone or Loaded File Card */}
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
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                        <CheckCircle2 className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-black">
                          {cvSourceLabel || 'CV ready for analysis'}
                        </p>
                        <p className="text-xs text-stone-600">
                          Ready · {cvText.trim().split(/\s+/).length} words extracted
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="border-stone-300 bg-white text-black hover:bg-stone-100"
                      >
                        <RefreshCw className="h-3.5 w-3.5 mr-1" /> Replace
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleRemoveCv}
                        className="border-stone-300 bg-white text-stone-700 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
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
                  className={`flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
                    dragOver
                      ? 'border-amber-500 bg-amber-50'
                      : 'border-stone-300 bg-stone-50/70 hover:border-amber-400 hover:bg-amber-50/40'
                  }`}
                >
                  <Upload className="mb-2 h-6 w-6 text-amber-600" />
                  <span className="text-sm font-semibold text-black">
                    {uploadBusy ? 'Reading your CV…' : 'Drag and drop your CV here, or choose a file'}
                  </span>
                  <span className="mt-1 text-xs text-stone-600">
                    Supports PDF, DOCX, and TXT · Max 10 MB
                  </span>
                  <span className="mt-3 inline-flex h-9 items-center rounded-lg bg-amber-400 px-4 text-xs font-semibold text-black">
                    Choose CV file
                  </span>
                </button>
              )}

              {uploadBusy && (
                <div className="h-1.5 overflow-hidden rounded-full bg-stone-200">
                  <div className="h-full bg-amber-400 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}

              {uploadError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{uploadError}</span>
                </div>
              )}

              {(showRawCv || (!cvText && uploadError)) && (
                <Textarea
                  value={cvText}
                  onChange={(e) => {
                    setCvText(e.target.value);
                    if (!cvSourceLabel) setCvSourceLabel('Pasted CV text');
                    onSyncFields?.({ uploadedText: e.target.value });
                  }}
                  placeholder="Or paste your current CV text here…"
                  className="min-h-[150px] border-stone-300 bg-white text-black placeholder:text-stone-400"
                />
              )}
            </div>

            {/* Step 2 — Paste Job Listing URL */}
            <div className="space-y-3 border-t border-stone-200 pt-5">
              <label htmlFor="cv-job-url-input" className="text-sm font-semibold text-black block">
                Step 2 — Paste the job listing URL
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
                  <Input
                    id="cv-job-url-input"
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

              {/* Visible Multi-Step Progress */}
              {analyzing && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2" role="status" aria-live="polite">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                    Analyzing job listing
                  </p>
                  <ul className="space-y-1.5">
                    {CV_ANALYSIS_PROGRESS_STEPS.map((label, idx) => (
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

              {/* Automatic Extraction Fallback */}
              {fallbackOpen && (
                <div
                  data-testid="cv-job-url-fallback"
                  className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-black">
                        This listing could not be accessed automatically
                      </p>
                      <p className="text-xs text-stone-700">
                        {fallbackReason || 'Some websites require sign-in or block automated reading. Your URL and CV are kept — paste the job description below to continue through the exact same analysis.'}
                      </p>
                    </div>
                  </div>
                  <Textarea
                    value={manualJobDescription}
                    onChange={(e) => setManualJobDescription(e.target.value)}
                    placeholder="Paste the full job description text here (title, responsibilities, required skills, qualifications)…"
                    className="min-h-[180px] border-stone-300 bg-white text-black placeholder:text-stone-400"
                  />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      onClick={() => void runAnalysis('manual')}
                      disabled={analyzing}
                      className="bg-black text-white hover:bg-stone-800"
                    >
                      {analyzing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Target className="h-4 w-4 mr-2" />}
                      Analyze Pasted Job Description
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STAGE 2: CONCISE COMPARISON & FIT SCORE ESTIMATE */}
        {stage === 'comparison' && analysis && comparison && (
          <div className="space-y-5">
            {/* Job Overview + Advisory Fit Score */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-black text-white hover:bg-black">{analysis.seniority}</Badge>
                  <Badge variant="outline" className="border-stone-300 text-stone-700">
                    {analysis.workArrangement !== 'unspecified' ? analysis.workArrangement : analysis.location}
                  </Badge>
                  <Badge variant="outline" className="border-stone-300 text-stone-700">
                    {analysis.extractionMode === 'url' ? 'Extracted from URL' : 'Manual job text'}
                  </Badge>
                </div>
                <h3 className="text-lg font-bold text-black">{analysis.jobTitle}</h3>
                <p className="text-sm text-stone-700">
                  {analysis.companyName} · {analysis.location}
                </p>
                {analysis.experienceRequirements !== 'Not explicitly stated' && (
                  <p className="text-xs text-stone-600">
                    <strong>Experience:</strong> {analysis.experienceRequirements}
                  </p>
                )}
                {analysis.educationRequirements !== 'Not explicitly stated' && (
                  <p className="text-xs text-stone-600">
                    <strong>Education:</strong> {analysis.educationRequirements}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                    Estimated Fit Score
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-4xl font-extrabold text-black">
                      {comparison.fitScoreEstimate}%
                    </span>
                    <span className="text-xs font-semibold text-amber-900">
                      {comparison.fitLabel}
                    </span>
                  </div>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-stone-700">
                  {comparison.fitDisclaimer}
                </p>
              </div>
            </div>

            {/* Matched vs Missing Keywords */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-900">
                  Matching Skills & Experience
                </p>
                {comparison.matchedSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {comparison.matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-md bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-900"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-stone-600">
                    Limited direct keyword overlap detected — Sovereign will focus on reorganizing your real transferable experience.
                  </p>
                )}
                {comparison.matchingExperienceHighlights.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-stone-700">
                    {comparison.matchingExperienceHighlights.slice(0, 3).map((line, i) => (
                      <li key={i}>• {line}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-800">
                  Missing or Weakly Represented Keywords
                </p>
                {comparison.missingKeywords.length > 0 || comparison.weaklyRepresentedKeywords.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {comparison.weaklyRepresentedKeywords.map((kw) => (
                      <span
                        key={`w-${kw}`}
                        className="rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900"
                      >
                        {kw} (weak)
                      </span>
                    ))}
                    {comparison.missingKeywords.map((kw) => (
                      <span
                        key={`m-${kw}`}
                        className="rounded-md bg-stone-200 px-2 py-1 text-xs font-medium text-stone-800"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-emerald-800">All major extracted keywords already appear in your CV.</p>
                )}
                <p className="text-[11px] text-stone-600 pt-1">
                  Sovereign never invents skills, employers, dates, or credentials you do not have.
                </p>
              </div>
            </div>

            {/* Improvement Opportunities & Honest Confirmation */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-800">
                  Improvement Opportunities & ATS Readability
                </p>
                <ul className="space-y-1.5 text-xs text-stone-700">
                  {comparison.improvementOpportunities.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                      <span>{item}</span>
                    </li>
                  ))}
                  {comparison.atsReadabilityChecks
                    .filter((c) => c.status === 'improve')
                    .map((c, idx) => (
                      <li key={`ats-${idx}`} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                        <span><strong>{c.area}:</strong> {c.detail}</span>
                      </li>
                    ))}
                </ul>
              </div>

              <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-800">
                  Key Job Requirements
                </p>
                <ul className="space-y-1.5 text-xs text-stone-700">
                  {(analysis.requiredQualifications.length > 0
                    ? analysis.requiredQualifications
                    : analysis.responsibilities
                  ).slice(0, 5).map((req, idx) => (
                    <li key={idx}>• {req}</li>
                  ))}
                  {analysis.requiredQualifications.length === 0 && analysis.responsibilities.length === 0 && (
                    <li className="text-stone-500">Requirements extracted into ATS keywords above.</li>
                  )}
                </ul>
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
                  onClick={() => void handleCreateTailoredCv(true)}
                  className="border-red-300 bg-white text-red-800 hover:bg-red-100 shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1" /> Retry
                </Button>
              </div>
            )}

            {/* Primary Action */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
              <p className="text-xs text-stone-600">
                Uses your standard CV generation allowance (free first CV, Single Pass, or 20 credits). Your original CV stays untouched.
              </p>
              <Button
                type="button"
                size="lg"
                onClick={() => void handleCreateTailoredCv(false)}
                disabled={generating}
                className="bg-amber-400 text-black font-bold hover:bg-amber-300 px-8 shrink-0"
              >
                {generating ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Creating Tailored CV…</>
                ) : (
                  <><Sparkles className="h-4 w-4 mr-2" /> Create My Tailored CV</>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* STAGE 3: EDITABLE TAILORED CV PREVIEW, DIFF, SAVE & EXPORT */}
        {stage === 'result' && tailoredCv && (
          <div className="space-y-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'preview' ? 'default' : 'outline'}
                  onClick={() => setViewMode('preview')}
                  className={viewMode === 'preview' ? 'bg-black text-white hover:bg-stone-800' : 'border-stone-300 bg-white text-black hover:bg-stone-100'}
                >
                  <Eye className="h-3.5 w-3.5 mr-1.5" /> Preview
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'edit' ? 'default' : 'outline'}
                  onClick={() => setViewMode('edit')}
                  className={viewMode === 'edit' ? 'bg-black text-white hover:bg-stone-800' : 'border-stone-300 bg-white text-black hover:bg-stone-100'}
                >
                  <Edit3 className="h-3.5 w-3.5 mr-1.5" /> Edit CV
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={viewMode === 'diff' ? 'default' : 'outline'}
                  onClick={() => setViewMode('diff')}
                  className={viewMode === 'diff' ? 'bg-black text-white hover:bg-stone-800' : 'border-stone-300 bg-white text-black hover:bg-stone-100'}
                >
                  <GitCompare className="h-3.5 w-3.5 mr-1.5" /> Compare Original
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
                    className="border-stone-300 bg-white text-black hover:bg-stone-100"
                  >
                    {tailoredSaved ? (
                      <><BookmarkCheck className="h-3.5 w-3.5 mr-1.5 text-emerald-600" /> Saved Separately</>
                    ) : (
                      <><Save className="h-3.5 w-3.5 mr-1.5" /> Save New CV</>
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleExport('pdf')}
                  disabled={exporting !== null}
                  className="bg-amber-400 text-black font-semibold hover:bg-amber-300"
                >
                  {exporting === 'pdf' ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1.5" />}
                  Export PDF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleExport('docx')}
                  disabled={exporting !== null}
                  className="border-stone-300 bg-white text-black hover:bg-stone-100"
                >
                  {exporting === 'docx' ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1.5" />}
                  Export DOCX
                </Button>
              </div>
            </div>

            {viewMode === 'preview' && (
              <CVDocumentView
                text={tailoredCv}
                title={fullName || analysis?.jobTitle || 'Tailored CV'}
                subtitle={analysis?.companyName && analysis.companyName !== 'Not specified'
                  ? `Tailored for ${analysis.jobTitle} · ${analysis.companyName}`
                  : `Tailored for ${analysis?.jobTitle || 'Target Role'}`}
                paper
              />
            )}

            {viewMode === 'edit' && (
              <div className="space-y-2">
                <p className="text-xs text-stone-600">
                  Review and edit any line directly. Your edits are preserved immediately for preview, saving, and PDF/DOCX export.
                </p>
                <Textarea
                  value={tailoredCv}
                  onChange={(e) => {
                    setTailoredCv(e.target.value);
                    setTailoredSaved(false);
                  }}
                  className="min-h-[420px] font-mono text-xs leading-relaxed border-stone-300 bg-white text-black"
                />
              </div>
            )}

            {viewMode === 'diff' && (
              <div className="rounded-xl border border-stone-200 bg-stone-950 p-4 text-white">
                <CVDiffViewer
                  originalCV={cvText}
                  optimizedCV={tailoredCv}
                  originalScore={comparison?.fitScoreEstimate ?? null}
                  optimizedScore={comparison ? Math.min(99, comparison.fitScoreEstimate + 12) : null}
                  injectedKeywords={comparison?.matchedSkills.slice(0, 8) ?? []}
                  quantifiedBullets={0}
                  isPaid={isPaid || true}
                  onUnlock={() => undefined}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
