/**
 * UniversalBatchUpload.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Drag-and-drop uploader for a SINGLE file (PDF, HTML, TXT) containing up to
 * MAX_MULTI_CV_DOCUMENTS CVs (src/config/b2bLimits.ts). Shows real-time 3-step progress and calls onBatchComplete when done.
 * The result is one document report per CV: no score, rank or recommendation.
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { Upload, FileText, Loader2, CheckCircle2, AlertCircle, ChevronRight, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { parseSingleFileToCandidates } from '@/lib/parsers/multiCvParser';
import { analyzeDocumentsBatch, persistBatchResults } from '@/lib/ai/evaluator';
import type { CandidateProfile, AnalyzedDocument } from '@/lib/schemas/candidate';
import { parseRequirements } from '@/lib/b2b/evidenceReport';
import { useSession } from '@/contexts/SessionContext';
import { analyzeFileIntent } from '@/lib/router/smartIntent';
import { logActivity } from '@/lib/memory/activityLogger';
import { MAX_BULK_UPLOAD_FILES, MAX_MULTI_CV_DOCUMENTS } from '@/config/b2bLimits';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BatchCompleteData {
  batchId:         string;
  documents:        AnalyzedDocument[];
  parsedCandidates: CandidateProfile[];
  totalCandidates: number;
  fileName:        string;
  jobContext:      string;
  mode: 'analyze' | 'parse';
}

interface Props {
  onBatchComplete: (data: BatchCompleteData) => void;
  onItem?:         (document: AnalyzedDocument) => void;
  className?:      string;
  /** analyze = a document report per CV. parse = extract only (Analyzer, Builder, Pool). */
  mode?:           'analyze' | 'parse';
  hideJobContext?: boolean;
  ctaLabel?:       string;
  /** Preloaded file (for example CVs scanned by the browser extension). The user still starts the run. */
  initialFile?:    File | null;
}

// ─── Step types ───────────────────────────────────────────────────────────────

type StepStatus = 'idle' | 'active' | 'done' | 'error';

interface Step {
  label:   string;
  status:  StepStatus;
  detail?: string;
}

const INITIAL_STEPS: Step[] = [
  { label: 'Parsing Single Document…',          status: 'idle' },
  { label: 'Detecting CVs in File…',      status: 'idle' },
  { label: 'Analyzing Documents Against Job Requirements…', status: 'idle' },
];

const ACCEPTED = '.pdf,.docx,.html,.htm,.txt,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/html';

// ─── Component ────────────────────────────────────────────────────────────────

export default function UniversalBatchUpload({
  onBatchComplete,
  onItem,
  className,
  mode = 'analyze',
  hideJobContext = false,
  ctaLabel,
  initialFile,
}: Props) {
  const { user } = useSession();
  const [isDragging,   setIsDragging]   = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [jobContext,   setJobContext]    = useState('');
  const [requirementsText, setRequirementsText] = useState('');
  const [isRunning,    setIsRunning]     = useState(false);
  const [steps,        setSteps]         = useState<Step[]>(INITIAL_STEPS);
  const [evalProgress, setEvalProgress]  = useState(0);
  const [evalCount,    setEvalCount]     = useState({ done: 0, total: 0 });
  const inputRef = useRef<HTMLInputElement>(null);

  const updateStep = useCallback((index: number, update: Partial<Step>) => {
    setSteps(prev => prev.map((s, i) => (i === index ? { ...s, ...update } : s)));
  }, []);

  const handleFile = useCallback((file: File) => {
    const allowed = ['pdf', 'docx', 'html', 'htm', 'txt'];
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!allowed.includes(ext) && !file.type.match(/pdf|html|text|wordprocessingml/)) {
      toast.error('Unsupported file type. Please upload a PDF, DOCX, HTML, or TXT file.');
      return;
    }
    setSelectedFile(file);
    setSteps(INITIAL_STEPS);
    setEvalProgress(0);
  }, []);

  useEffect(() => {
    if (initialFile) handleFile(initialFile);
  }, [initialFile, handleFile]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const onInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const runPipeline = async () => {
    if (!selectedFile) return;
    setIsRunning(true);
    setSteps(INITIAL_STEPS);

    try {
      // ── Step 1: Parse ──────────────────────────────────────────────────────
      updateStep(0, { status: 'active', detail: `Reading ${selectedFile.name}…` });
      const parseResult = await parseSingleFileToCandidates(selectedFile);
      const intent = analyzeFileIntent(parseResult.rawText || parseResult.candidates.map(c => c.rawContent).join('\n'));
      if (intent.intent === 'JOB_POSTINGS' && intent.jobHits > intent.resumeHits) {
        toast.message('This file looks like job postings. Routing hint: open Multi-Job Proposal Engine.');
      }
      updateStep(0, { status: 'done', detail: `Parsed via ${parseResult.method}` });

      // ── Step 2: Detect candidates ──────────────────────────────────────────
      updateStep(1, { status: 'active', detail: 'Analysing document structure…' });
      const candidates = parseResult.candidates;
      if (candidates.length === 0) {
        updateStep(1, { status: 'error', detail: 'No candidates detected in this file.' });
        toast.error(parseResult.aiSkipped
          ? 'This file has no clear candidate structure and automatic extraction needs an API key. Add your key in Settings or upload a structured file (one CV per page or separated by a divider).'
          : 'Could not detect any candidates in this file. Try a different format or paste job context.');
        setIsRunning(false);
        return;
      }
      if (mode === 'analyze' && candidates.length > MAX_MULTI_CV_DOCUMENTS) {
        // The server refuses more than this per request (server/_lib/aiPolicy.ts); say so before any work starts.
        updateStep(1, { status: 'error', detail: `${candidates.length} CVs found; the limit is ${MAX_MULTI_CV_DOCUMENTS} per file.` });
        toast.error(`This file contains ${candidates.length} CVs. At most ${MAX_MULTI_CV_DOCUMENTS} can be analyzed from one file. Split it, or use the bulk upload (up to ${MAX_BULK_UPLOAD_FILES} files).`);
        setIsRunning(false);
        return;
      }
      updateStep(1, {
        status: 'done',
        detail: `Detected ${candidates.length} candidate${candidates.length !== 1 ? 's' : ''}`,
      });

      let documents: AnalyzedDocument[] = [];
      let toPersist: Array<CandidateProfile & { report?: AnalyzedDocument['report'] }> = candidates;
      if (mode === 'analyze') {
        updateStep(2, { status: 'active', detail: `Analyzing ${candidates.length} documents…` });
        setEvalCount({ done: 0, total: candidates.length });
        const result = await analyzeDocumentsBatch({
          candidates,
          jobContext,
          requirements: parseRequirements(requirementsText),
          userId: user?.id,
          onProgress: (progress, done, total) => {
            setEvalProgress(Math.round(progress * 100));
            setEvalCount({ done, total });
            updateStep(2, {
              status: 'active',
              detail: `Analyzed ${done}/${total} documents…`,
            });
          },
          onItem,
        });
        documents = result.documents;
        toPersist = documents;
        if (result.partialTextSearch && result.message) toast.message(result.message);
        updateStep(2, { status: 'done', detail: `${documents.length} document reports ready` });
      } else {
        updateStep(2, { status: 'done', detail: 'Parse complete — no analysis (Analyzer / intake mode)' });
      }
      let batchId: string = crypto.randomUUID();
      let persistFailed = false;
      if (user?.id) {
        try {
          const persisted = await persistBatchResults({
            userId:           user.id,
            fileName:         selectedFile.name,
            fileType:         selectedFile.type || 'unknown',
            jobContext,
            documents: toPersist,
          });
          batchId = persisted.batchId;
        } catch (err) {
          console.warn('[BatchUpload] Persist failed:', err instanceof Error ? err.message : 'unknown');
          persistFailed = true;
        }
        void logActivity({
          userId: user.id,
          activityType: mode === 'analyze' ? 'CANDIDATE_EVALUATED' : 'CV_PARSED',
          entityName: selectedFile.name,
          entityId: batchId,
          summary: `${candidates.length} profiles from ${selectedFile.name}`,
          metadata: { mode, count: candidates.length },
        });
      }

      if (persistFailed) {
        // Honest outcome: the results are on screen but were NOT stored, so they will not appear in history.
        toast.warning('Results are shown below but could not be saved to your history. Export them before leaving this page.');
      }
      toast.success(
        mode === 'analyze'
          ? `Analysis complete. ${documents.length} document reports are ready.`
          : `Parsed ${candidates.length} profile${candidates.length === 1 ? '' : 's'}.`,
      );
      onBatchComplete({
        batchId,
        documents,
        parsedCandidates: candidates,
        totalCandidates: candidates.length,
        fileName: selectedFile.name,
        jobContext,
        mode,
      });

    } catch (err) {
      console.error('[UniversalBatchUpload] pipeline error:', err);
      toast.error(`Batch processing failed: ${(err as Error).message}`);
      // mark current active step as error
      setSteps(prev => prev.map(s => s.status === 'active' ? { ...s, status: 'error' } : s));
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className={cn('space-y-5', className)}>
      {/* Drop Zone */}
      <div
        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onClick={() => !isRunning && inputRef.current?.click()}
        className={cn(
          'relative rounded-2xl border-2 border-dashed p-10 text-center transition-all cursor-pointer select-none',
          isDragging
            ? 'border-primary bg-primary/5 scale-[1.01]'
            : selectedFile
            ? 'border-primary/50 bg-primary/5'
            : 'border-border bg-card hover:border-primary/40 hover:bg-accent/30',
          isRunning && 'pointer-events-none opacity-70',
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED}
          className="hidden"
          onChange={onInputChange}
        />

        {selectedFile ? (
          <div className="flex flex-col items-center gap-2">
            <FileText className="w-10 h-10 text-primary" />
            <p className="font-semibold text-foreground">{selectedFile.name}</p>
            <p className="text-xs text-muted-foreground">
              {(selectedFile.size / 1024).toFixed(1)} KB · {selectedFile.type || 'unknown type'}
            </p>
            {!isRunning && (
              <p className="text-xs text-primary mt-1">Click or drop another file to replace</p>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center">
              <Upload className="w-7 h-7 text-primary" />
            </div>
            <div>
              <p className="font-semibold text-foreground">Drop your multi-CV file here</p>
              <p className="text-sm text-muted-foreground mt-1">
                One file containing up to {MAX_MULTI_CV_DOCUMENTS} CVs · PDF, HTML, TXT supported
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              CV boundaries are detected and split automatically
            </p>
          </div>
        )}
      </div>

      {mode === 'analyze' && !hideJobContext && (
        <div className="space-y-4">
          <div>
            <label htmlFor="batch-requirements" className="text-sm font-medium text-foreground block mb-2">
              Job requirements <span className="text-muted-foreground font-normal">(one per line, as you wrote them)</span>
            </label>
            <Textarea
              id="batch-requirements"
              value={requirementsText}
              onChange={e => setRequirementsText(e.target.value)}
              placeholder={'e.g.\n5 years of PostgreSQL\nAWS certification\nTeam leadership'}
              className="min-h-[90px] resize-none text-sm"
              disabled={isRunning}
            />
            <p className="text-xs text-muted-foreground mt-1.5">
              Each report shows where a document mentions each requirement. A requirement with no mention is reported as “no mention found”, which is not a finding about the person.
            </p>
          </div>
          <div>
            <label htmlFor="batch-job-context" className="text-sm font-medium text-foreground block mb-2">
              Job description <span className="text-muted-foreground font-normal">(optional context)</span>
            </label>
            <Textarea
              id="batch-job-context"
              value={jobContext}
              onChange={e => setJobContext(e.target.value)}
              placeholder="Paste the job description here. It helps the extraction read the documents in context."
              className="min-h-[80px] resize-none text-sm"
              disabled={isRunning}
            />
          </div>
        </div>
      )}
      {/* Run Button */}
      <Button
        variant="gold"
        className="w-full h-12 text-base font-semibold gap-2"
        disabled={!selectedFile || isRunning}
        onClick={() => void runPipeline()}
      >
        {isRunning ? (
          <><Loader2 className="w-4 h-4 animate-spin" /> Processing…</>
        ) : (
          <><Sparkles className="w-4 h-4" /> {ctaLabel || (mode === 'parse' ? 'Parse CVs' : 'Analyze documents')}</>
        )}
      </Button>

      {/* Step Progress */}
      {isRunning && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-4">
          <p className="text-sm font-semibold text-foreground">Pipeline Progress</p>
          {steps.map((step, i) => (
            <StepRow
              key={i}
              index={i}
              step={step}
              evalProgress={i === 2 ? evalProgress : undefined}
              evalCount={i === 2 ? evalCount : undefined}
            />
          ))}
        </div>
      )}

      {/* Done summary */}
      {!isRunning && steps.every(s => s.status === 'done') && (
        <div className="flex items-center gap-2 text-sm text-emerald-400 font-medium">
          <CheckCircle2 className="w-4 h-4" />
          All steps complete — results displayed below
        </div>
      )}
    </div>
  );
}

// ─── Step row sub-component ───────────────────────────────────────────────────

function StepRow({
  index, step, evalProgress, evalCount,
}: {
  index: number;
  step: Step;
  evalProgress?: number;
  evalCount?: { done: number; total: number };
}) {
  const icon = {
    idle:   <span className="w-5 h-5 rounded-full border border-border flex items-center justify-center text-xs text-muted-foreground">{index + 1}</span>,
    active: <Loader2 className="w-5 h-5 text-primary animate-spin" />,
    done:   <CheckCircle2 className="w-5 h-5 text-emerald-400" />,
    error:  <AlertCircle className="w-5 h-5 text-destructive" />,
  }[step.status];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-3">
        {icon}
        <div className="flex-1 min-w-0">
          <p className={cn('text-sm font-medium', step.status === 'idle' && 'text-muted-foreground', step.status === 'active' && 'text-foreground', step.status === 'done' && 'text-emerald-400', step.status === 'error' && 'text-destructive')}>
            [{index + 1}/3] {step.label}
          </p>
          {step.detail && (
            <p className="text-xs text-muted-foreground">{step.detail}</p>
          )}
        </div>
        {step.status === 'active' && <ChevronRight className="w-3 h-3 text-muted-foreground animate-pulse" />}
      </div>
      {step.status === 'active' && evalProgress !== undefined && evalCount && (
        <div className="ml-8 space-y-1">
          <Progress value={evalProgress} className="h-1.5" />
          <p className="text-xs text-muted-foreground">{evalCount.done} / {evalCount.total} analyzed</p>
        </div>
      )}
    </div>
  );
}
