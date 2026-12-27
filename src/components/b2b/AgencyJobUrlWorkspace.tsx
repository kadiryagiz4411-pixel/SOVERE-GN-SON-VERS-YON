import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileText,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Square,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useLanguage } from "@/i18n/LanguageContext";
import { MAX_BULK_UPLOAD_FILES } from "@/config/b2bLimits";
import {
  createEvaluationRecord,
  createJobPosting,
  downloadOrgCvText,
  extractTextFromFile,
  findExistingEvaluationRecord,
  getDocumentReport,
  resetEvaluationRecordForRetry,
  triggerAIEvaluation,
  updateJobPostingCriteria,
  uploadCV,
  type DocumentRecord,
  type JobPosting,
} from "@/services/b2bEvaluationEngine";
import { fetchDocumentLibrary } from "@/services/b2b/documentSearch";
import {
  buildAgencyRequirementList,
  extractAgencyJob,
  validateClientJobUrl,
  type AgencyExtractedJobDraft,
} from "@/lib/b2b/agencyJobUrl";
import {
  buildPoolItemKey,
  buildUploadItemKey,
  deduplicateTalentPoolRecords,
  mergeBatchItems,
  normalizeDocumentLabel,
  runAgencyBatch,
  type AgencyBatchItem,
  type AgencyBatchItemStatus,
  type AgencyBatchPorts,
} from "@/lib/b2b/agencyBulkProcessor";
import { getAgencyWorkflowCopy } from "@/lib/b2b/agencyStatusText";

interface Props {
  orgId: string;
  activeJob: JobPosting | null;
  onJobSaved: (job: JobPosting, isNew: boolean) => void;
  onDocumentsUpdated: (jobId: string) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

const SENIORITY_OPTIONS: { value: JobPosting["seniority_level"]; label: string }[] = [
  { value: "junior", label: "Junior" },
  { value: "mid", label: "Mid" },
  { value: "senior", label: "Senior" },
  { value: "lead", label: "Lead / Staff" },
  { value: "executive", label: "Executive" },
];

export default function AgencyJobUrlWorkspace({
  orgId,
  activeJob,
  onJobSaved,
  onDocumentsUpdated,
}: Props) {
  const { language } = useLanguage();
  const copy = getAgencyWorkflowCopy(language);

  // URL & Job extraction state
  const [urlInput, setUrlInput] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualText, setManualText] = useState("");
  const [draft, setDraft] = useState<AgencyExtractedJobDraft | null>(null);
  const [savingJob, setSavingJob] = useState(false);
  const [skillInput, setSkillInput] = useState("");
  const [criterionInput, setCriterionInput] = useState("");

  // Talent Pool state
  const [poolOpen, setPoolOpen] = useState(false);
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolDocs, setPoolDocs] = useState<DocumentRecord[]>([]);
  const [poolSearch, setPoolSearch] = useState("");
  const [selectedPoolIds, setSelectedPoolIds] = useState<string[]>([]);

  // Batch processing state
  const [isDragging, setIsDragging] = useState(false);
  const [items, setItems] = useState<AgencyBatchItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showQueueDetails, setShowQueueDetails] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<AgencyBatchItem[]>([]);
  itemsRef.current = items;

  const isSentinelOrg = orgId === "00000000-0000-0000-0000-000000000001";

  const loadPool = useCallback(async () => {
    if (!orgId || isSentinelOrg) return;
    setPoolLoading(true);
    try {
      const raw = await fetchDocumentLibrary(orgId);
      setPoolDocs(deduplicateTalentPoolRecords(raw, orgId));
    } catch {
      toast.error("Could not load organization CV library.");
    } finally {
      setPoolLoading(false);
    }
  }, [orgId, isSentinelOrg]);

  useEffect(() => {
    if (poolOpen && poolDocs.length === 0 && !poolLoading) {
      void loadPool();
    }
  }, [poolOpen, poolDocs.length, poolLoading, loadPool]);

  // Reset batch queue when switching to a different saved job
  useEffect(() => {
    setItems([]);
    setSelectedPoolIds([]);
  }, [activeJob?.id]);

  const statusLabel = useCallback(
    (status: AgencyBatchItemStatus): string => {
      switch (status) {
        case "queued": return copy.statusQueued;
        case "uploading": return copy.statusUploading;
        case "extracting": return copy.statusExtracting;
        case "analyzing": return copy.statusAnalyzing;
        case "retrying": return copy.statusRetrying;
        case "done": return copy.statusDone;
        case "skipped": return copy.statusSkipped;
        case "failed": return copy.statusFailed;
        case "cancelled": return copy.statusCancelled;
      }
    },
    [copy],
  );

  // ── 1. Extract job requirements via shared /api/jobs/analyze ───────────────
  const handleExtract = async (mode: "url" | "manual") => {
    setExtractError(null);
    if (mode === "url") {
      const check = validateClientJobUrl(urlInput);
      if (check.ok === false) {
        setExtractError(check.message);
        return;
      }
    } else if (manualText.trim().length < 40) {
      setExtractError("Paste at least 40 characters of the job description.");
      return;
    }

    setExtracting(true);
    try {
      const outcome = await extractAgencyJob({
        mode,
        url: urlInput.trim() || undefined,
        jobDescription: mode === "manual" ? manualText.trim() : undefined,
      });

      if (outcome.ok === false) {
        setExtractError(outcome.error);
        if (outcome.fallbackRequired) {
          setShowManualFallback(true);
        }
        return;
      }

      setDraft(outcome.draft);
      setShowManualFallback(false);
      setExtractError(null);
    } finally {
      setExtracting(false);
    }
  };

  // ── 2. Save extracted/edited job requirements (create or update) ───────────
  const ensureSavedJob = useCallback(async (forceNew = false): Promise<JobPosting | null> => {
    if (!draft) return activeJob;
    if (isSentinelOrg) {
      toast.error("Connect an organization to save job postings and process CVs.");
      return null;
    }
    const skills = draft.requiredSkills.length > 0 ? draft.requiredSkills : ["General"];
    const mergedNiceToHave = [...new Set([...draft.criteria, ...draft.niceToHaveSkills])].slice(0, 20);

    setSavingJob(true);
    try {
      if (!forceNew && activeJob && activeJob.organization_id === orgId && activeJob.title === draft.title) {
        const updated = await updateJobPostingCriteria({
          jobId: activeJob.id,
          organizationId: orgId,
          title: draft.title.trim() || "Target Position",
          description: draft.description,
          requiredSkills: skills,
          niceToHaveSkills: mergedNiceToHave,
          seniorityLevel: draft.seniorityLevel,
          employmentType: draft.employmentType,
          location: draft.location || null,
        });
        onJobSaved(updated, false);
        setDraft(null);
        return updated;
      }

      const created = await createJobPosting({
        organizationId: orgId,
        title: draft.title.trim() || "Target Position",
        description: draft.description,
        requiredSkills: skills,
        niceToHaveSkills: mergedNiceToHave,
        seniorityLevel: draft.seniorityLevel,
        employmentType: draft.employmentType,
        location: draft.location || undefined,
      });
      onJobSaved(created, true);
      setDraft(null);
      return created;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save job posting.");
      return null;
    } finally {
      setSavingJob(false);
    }
  }, [activeJob, draft, isSentinelOrg, onJobSaved, orgId]);

  // ── 3. Execute deduplicated bulk processing automatically ──────────────────
  const ports = useMemo<AgencyBatchPorts>(() => ({
    findExisting: ({ orgId: oId, jobId, storagePath, label }) =>
      findExistingEvaluationRecord({
        organizationId: oId,
        jobPostingId: jobId,
        cvStoragePath: storagePath,
        documentLabel: label,
      }),
    uploadFile: (file, oId, jId) => uploadCV(file, oId, jId),
    createRecord: ({ orgId: oId, jobId, storagePath, label }) =>
      createEvaluationRecord({
        organizationId: oId,
        jobPostingId: jobId,
        cvStoragePath: storagePath,
        fileName: label,
      }),
    resetRecordForRetry: (evaluationId, oId) => resetEvaluationRecordForRetry(evaluationId, oId),
    extractFileText: (file) => extractTextFromFile(file),
    downloadStoredText: (storagePath, oId) => downloadOrgCvText(storagePath, oId),
    evaluateDocument: ({ evaluationId, cvText, jobPosting, requirements, orgId: oId }) =>
      triggerAIEvaluation({
        evaluationId,
        cvText,
        jobPosting,
        requirements,
        orgId: oId,
      }),
  }), []);

  const executeBatch = useCallback(
    async (batchItems: AgencyBatchItem[], targetJob: JobPosting, extraCriteria: string[] = []) => {
      if (isProcessing) return;
      const runnable = batchItems.filter(
        (it) => it.status === "queued" || it.status === "failed" || it.status === "cancelled",
      );
      if (runnable.length === 0) return;

      setIsProcessing(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const requirements = buildAgencyRequirementList(targetJob, extraCriteria);

      try {
        const summary = await runAgencyBatch({
          items: batchItems,
          jobPosting: targetJob,
          requirements,
          orgId,
          concurrency: 3,
          maxRateLimitRetries: 1,
          signal: controller.signal,
          ports,
          readReportFallback: (record) => getDocumentReport(record),
          onUpdate: (key, patch) => {
            setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
          },
        });

        onDocumentsUpdated(targetJob.id);

        if (summary.cancelled > 0) {
          toast.message(copy.statusCancelled);
        } else if (summary.failed > 0) {
          toast.message(copy.progressSummary(summary.completed + summary.skipped, runnable.length, summary.failed));
        } else if (summary.completed > 0 || summary.skipped > 0) {
          toast.success(copy.progressSummary(summary.completed + summary.skipped, runnable.length, 0));
        }
      } finally {
        setIsProcessing(false);
        abortRef.current = null;
      }
    },
    [copy, isProcessing, onDocumentsUpdated, orgId, ports],
  );

  // ── 4. File drop / pick -> auto-save draft if needed + auto-start ──────────
  const handleFilesSelected = useCallback(
    async (rawFiles: File[]) => {
      if (!rawFiles.length) return;
      const extraCriteria = draft?.criteria ?? [];
      const targetJob = draft ? await ensureSavedJob(true) : activeJob;
      if (!targetJob) {
        toast.error("Paste a job URL or select a job posting first.");
        return;
      }

      const validFiles: File[] = [];
      let badType = 0;
      let tooLarge = 0;
      for (const file of rawFiles) {
        const ext = file.name.toLowerCase().split(".").pop() || "";
        const okType = ACCEPTED_TYPES.includes(file.type) || ext === "pdf" || ext === "docx" || ext === "txt";
        if (!okType) badType += 1;
        else if (file.size > MAX_FILE_BYTES) tooLarge += 1;
        else validFiles.push(file);
      }
      if (badType > 0) toast.error(`${badType} file(s) skipped — PDF, DOCX, or TXT only.`);
      if (tooLarge > 0) toast.error(`${tooLarge} file(s) skipped — max 10 MB per file.`);
      if (validFiles.length === 0) return;

      const incoming: AgencyBatchItem[] = validFiles.map((file) => ({
        key: buildUploadItemKey(file),
        kind: "upload",
        label: normalizeDocumentLabel(file.name),
        file,
        status: "queued",
        progress: 0,
        attempts: 0,
      }));

      const merged = mergeBatchItems(itemsRef.current, incoming, MAX_BULK_UPLOAD_FILES);
      if (merged.capRejected > 0) {
        toast.error(`Queue limit is ${MAX_BULK_UPLOAD_FILES} files. ${merged.capRejected} file(s) were not added.`);
      }
      if (merged.added === 0) return;

      setItems(merged.items);
      void executeBatch(merged.items, targetJob, extraCriteria);
    },
    [activeJob, draft, ensureSavedJob, executeBatch],
  );

  // ── 5. Talent Pool selection -> auto-save draft if needed + auto-start ─────
  const handleAnalyzeSelectedPool = useCallback(async () => {
    if (selectedPoolIds.length === 0) return;
    const extraCriteria = draft?.criteria ?? [];
    const targetJob = draft ? await ensureSavedJob(true) : activeJob;
    if (!targetJob) {
      toast.error("Paste a job URL or select a job posting first.");
      return;
    }

    const chosen = poolDocs.filter((doc) => selectedPoolIds.includes(doc.id) && doc.organization_id === orgId);
    const incoming: AgencyBatchItem[] = chosen.map((record) => ({
      key: buildPoolItemKey(record),
      kind: "talent_pool",
      label: normalizeDocumentLabel(record.candidate_name),
      sourceRecord: record,
      storagePath: record.cv_storage_path,
      status: "queued",
      progress: 0,
      attempts: 0,
    }));

    const merged = mergeBatchItems(itemsRef.current, incoming, MAX_BULK_UPLOAD_FILES);
    if (merged.capRejected > 0) {
      toast.error(`Queue limit is ${MAX_BULK_UPLOAD_FILES} files.`);
    }
    if (merged.added === 0) {
      toast.message("Selected CVs are already in the current batch.");
      return;
    }

    setItems(merged.items);
    setSelectedPoolIds([]);
    setPoolOpen(false);
    void executeBatch(merged.items, targetJob, extraCriteria);
  }, [activeJob, draft, ensureSavedJob, executeBatch, orgId, poolDocs, selectedPoolIds]);

  const handleRetryFailed = useCallback(() => {
    if (!activeJob || isProcessing) return;
    const reset = itemsRef.current.map((it) =>
      it.status === "failed" || it.status === "cancelled"
        ? { ...it, status: "queued" as const, error: undefined }
        : it,
    );
    setItems(reset);
    void executeBatch(reset, activeJob);
  }, [activeJob, executeBatch, isProcessing]);

  const visiblePoolDocs = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    if (!q) return poolDocs;
    return poolDocs.filter((doc) => {
      if (doc.candidate_name.toLowerCase().includes(q)) return true;
      const report = getDocumentReport(doc);
      if (!report) return false;
      return report.skills.some((s) => s.name.toLowerCase().includes(q));
    });
  }, [poolDocs, poolSearch]);

  const doneCount = items.filter((it) => it.status === "done" || it.status === "skipped").length;
  const failedCount = items.filter((it) => it.status === "failed").length;
  const overallPct = items.length > 0 ? Math.round(((doneCount + failedCount) / items.length) * 100) : 0;

  const addDraftSkill = () => {
    if (!draft || !skillInput.trim()) return;
    const next = skillInput.trim();
    if (!draft.requiredSkills.some((s) => s.toLowerCase() === next.toLowerCase())) {
      setDraft({ ...draft, requiredSkills: [...draft.requiredSkills, next] });
    }
    setSkillInput("");
  };

  const addDraftCriterion = () => {
    if (!draft || !criterionInput.trim()) return;
    const next = criterionInput.trim();
    if (!draft.criteria.some((c) => c.toLowerCase() === next.toLowerCase())) {
      setDraft({ ...draft, criteria: [...draft.criteria, next] });
    }
    setCriterionInput("");
  };

  return (
    <div
      className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3"
      data-testid="agency-job-url-workspace"
    >
      {/* Row 1: Minimal Job URL input + direct CV actions */}
      <div className="flex flex-col md:flex-row gap-2">
        <div className="relative flex-1">
          <Link2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <Input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (extractError) setExtractError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleExtract("url");
              }
            }}
            placeholder={copy.urlPlaceholder}
            aria-label="Job listing URL"
            className="h-9 pl-9 bg-slate-950 border-slate-700 text-slate-100 placeholder:text-slate-500 text-sm"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            size="sm"
            disabled={extracting || !urlInput.trim()}
            onClick={() => void handleExtract("url")}
            className="h-9 bg-violet-600 hover:bg-violet-500 text-white px-4 shrink-0"
          >
            {extracting ? (
              <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> {copy.extracting}</>
            ) : (
              copy.extract
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isProcessing || (!activeJob && !draft)}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 gap-1.5 shrink-0"
          >
            <Upload className="h-3.5 w-3.5 text-violet-400" />
            {copy.uploadCvs}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={poolOpen ? "secondary" : "outline"}
            disabled={isProcessing || isSentinelOrg || (!activeJob && !draft)}
            onClick={() => setPoolOpen((v) => !v)}
            className="h-9 border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 gap-1.5 shrink-0"
          >
            <Database className="h-3.5 w-3.5 text-violet-400" />
            {copy.talentPool}
            {poolDocs.length > 0 && (
              <span className="text-xs text-slate-400">({poolDocs.length})</span>
            )}
          </Button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.txt"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          void handleFilesSelected(files);
        }}
      />

      {/* Error + Compact Manual Fallback */}
      {extractError && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-400" />
          <span>{extractError}</span>
        </div>
      )}

      {showManualFallback && (
        <div className="space-y-2 rounded-xl border border-slate-700 bg-slate-950/70 p-3">
          <p className="text-xs text-slate-300">{copy.manualFallbackPrompt}</p>
          <Textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder={copy.manualPlaceholder}
            className="min-h-[96px] bg-slate-900 border-slate-700 text-slate-100 placeholder:text-slate-500 text-xs"
          />
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowManualFallback(false)}
              className="h-8 text-xs text-slate-400"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={extracting || manualText.trim().length < 40}
              onClick={() => void handleExtract("manual")}
              className="h-8 bg-violet-600 hover:bg-violet-500 text-white text-xs"
            >
              {copy.analyzePasted}
            </Button>
          </div>
        </div>
      )}

      {/* Inline Editable Extracted Requirements (No Wizard) */}
      {draft && (
        <div
          className="rounded-xl border border-violet-500/30 bg-slate-950/80 p-3.5 space-y-3"
          data-testid="agency-extracted-requirements"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              aria-label="Job title"
              className="h-8 bg-slate-900 border-slate-700 text-slate-100 text-sm font-medium"
            />
            <Select
              value={draft.seniorityLevel}
              onValueChange={(v) => setDraft({ ...draft, seniorityLevel: v as JobPosting["seniority_level"] })}
            >
              <SelectTrigger className="h-8 bg-slate-900 border-slate-700 text-slate-200 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-slate-800 border-slate-700">
                {SENIORITY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value} className="text-slate-200 text-xs">
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={draft.location}
              onChange={(e) => setDraft({ ...draft, location: e.target.value })}
              placeholder="Location / Remote"
              aria-label="Location"
              className="h-8 bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500 text-xs"
            />
          </div>

          {/* Skills */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {copy.requiredSkills} ({draft.requiredSkills.length})
              </span>
              <div className="flex items-center gap-1">
                <Input
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addDraftSkill();
                    }
                  }}
                  placeholder={copy.addSkillPlaceholder}
                  className="h-7 w-40 bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addDraftSkill}
                  className="h-7 w-7 p-0 border-slate-700 text-slate-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {draft.requiredSkills.map((skill) => (
                <Badge
                  key={skill}
                  className="bg-violet-600/20 text-violet-200 border-violet-500/30 text-xs gap-1 pr-1"
                >
                  {skill}
                  <button
                    type="button"
                    aria-label={`Remove ${skill}`}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        requiredSkills: draft.requiredSkills.filter((s) => s !== skill),
                      })
                    }
                    className="hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          </div>

          {/* Experience & Responsibilities Criteria */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {copy.criteriaLabel} ({draft.criteria.length})
              </span>
              <div className="flex items-center gap-1">
                <Input
                  value={criterionInput}
                  onChange={(e) => setCriterionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addDraftCriterion();
                    }
                  }}
                  placeholder={copy.addCriterionPlaceholder}
                  className="h-7 w-48 bg-slate-900 border-slate-700 text-slate-200 placeholder:text-slate-500 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addDraftCriterion}
                  className="h-7 w-7 p-0 border-slate-700 text-slate-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            {draft.criteria.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {draft.criteria.map((item) => (
                  <span
                    key={item}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs text-slate-300 max-w-full"
                  >
                    <span className="truncate max-w-[280px]">{item}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${item}`}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          criteria: draft.criteria.filter((c) => c !== item),
                        })
                      }
                      className="text-slate-500 hover:text-slate-200 shrink-0"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800">
            <span className="text-[11px] text-slate-500">{copy.humanControlNote}</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setDraft(null)}
                className="h-8 text-xs text-slate-400"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingJob}
                onClick={() => void ensureSavedJob(true)}
                className="h-8 bg-violet-600 hover:bg-violet-500 text-white text-xs px-3"
              >
                {savingJob ? (
                  <><Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> {copy.saving}</>
                ) : (
                  copy.saveJob
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Drop Strip (only when a job or draft is ready) */}
      {(activeJob || draft) && (
        <div
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!isProcessing) void handleFilesSelected(Array.from(e.dataTransfer.files));
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onClick={() => !isProcessing && fileInputRef.current?.click()}
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border border-dashed px-3.5 py-2 text-xs transition-colors cursor-pointer",
            isDragging
              ? "border-violet-400 bg-violet-600/10 text-violet-200"
              : "border-slate-700/80 bg-slate-950/40 text-slate-400 hover:border-slate-600 hover:text-slate-300",
          )}
        >
          <span className="flex items-center gap-2 truncate">
            <Upload className="h-3.5 w-3.5 text-violet-400 shrink-0" />
            <span className="truncate">{copy.dropHint}</span>
          </span>
          <span className="text-[11px] text-slate-500 shrink-0">
            ≤ {MAX_BULK_UPLOAD_FILES.toLocaleString("en-US")}
          </span>
        </div>
      )}

      {/* Inline Talent Pool Selector */}
      {poolOpen && (
        <div
          className="rounded-xl border border-slate-700 bg-slate-950/80 p-3 space-y-2.5"
          data-testid="agency-talent-pool-picker"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
              <Input
                value={poolSearch}
                onChange={(e) => setPoolSearch(e.target.value)}
                placeholder={copy.searchPoolPlaceholder}
                className="h-8 pl-8 bg-slate-900 border-slate-700 text-slate-200 text-xs"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setSelectedPoolIds(visiblePoolDocs.map((d) => d.id))}
              className="h-8 text-xs text-slate-300"
            >
              {copy.selectAllVisible}
            </Button>
            {selectedPoolIds.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setSelectedPoolIds([])}
                className="h-8 text-xs text-slate-400"
              >
                {copy.clearSelection}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={selectedPoolIds.length === 0 || isProcessing}
              onClick={() => void handleAnalyzeSelectedPool()}
              className="h-8 bg-violet-600 hover:bg-violet-500 text-white text-xs px-3"
            >
              {copy.analyzeSelected(selectedPoolIds.length)}
            </Button>
          </div>

          {poolLoading ? (
            <div className="flex items-center gap-2 py-4 justify-center text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </div>
          ) : visiblePoolDocs.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-500">{copy.noPoolDocs}</p>
          ) : (
            <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/80 rounded-lg border border-slate-800">
              {visiblePoolDocs.map((doc) => {
                const checked = selectedPoolIds.includes(doc.id);
                const report = getDocumentReport(doc);
                return (
                  <label
                    key={doc.id}
                    className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-800/50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedPoolIds((prev) =>
                          e.target.checked
                            ? [...prev, doc.id]
                            : prev.filter((id) => id !== doc.id),
                        );
                      }}
                      className="rounded border-slate-600 bg-slate-900 text-violet-500"
                    />
                    <FileText className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span className="font-medium text-slate-200 truncate flex-1">
                      {doc.candidate_name}
                    </span>
                    {report && report.skills.length > 0 && (
                      <span className="hidden sm:inline truncate max-w-[220px] text-slate-500">
                        {report.skills.slice(0, 4).map((s) => s.name).join(" · ")}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Live Concise Localized Progress Strip */}
      {items.length > 0 && (
        <div
          className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2"
          data-testid="agency-batch-progress"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowQueueDetails((v) => !v)}
              className="flex items-center gap-2 text-slate-200 font-medium hover:text-white"
            >
              {isProcessing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
              ) : failedCount > 0 ? (
                <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span>{copy.progressSummary(doneCount, items.length, failedCount)}</span>
              <span className="text-slate-500 font-mono">{overallPct}%</span>
            </button>

            <div className="flex items-center gap-1.5">
              {isProcessing && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => abortRef.current?.abort()}
                  className="h-7 px-2.5 border-slate-700 text-xs text-slate-300 gap-1"
                >
                  <Square className="h-3 w-3" /> {copy.cancel}
                </Button>
              )}
              {!isProcessing && failedCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleRetryFailed}
                  className="h-7 px-2.5 border-amber-500/40 text-xs text-amber-300 hover:bg-amber-500/10 gap-1"
                >
                  <RefreshCw className="h-3 w-3" /> {copy.retryFailed(failedCount)}
                </Button>
              )}
              {!isProcessing && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setItems([])}
                  className="h-7 px-2 text-xs text-slate-500 hover:text-slate-300"
                >
                  {copy.clearDone}
                </Button>
              )}
            </div>
          </div>

          <Progress value={overallPct} className="h-1.5 bg-slate-800" />

          {(showQueueDetails || isProcessing || failedCount > 0) && (
            <div className="max-h-36 overflow-y-auto space-y-1 pt-1">
              {items.slice(0, 40).map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-md bg-slate-900/70 px-2.5 py-1 text-xs"
                >
                  <span className="truncate text-slate-300">{item.label}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.error && (
                      <span className="max-w-[200px] truncate text-[11px] text-amber-300" title={item.error}>
                        {item.error}
                      </span>
                    )}
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[11px]",
                        item.status === "done" || item.status === "skipped"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : item.status === "failed"
                            ? "bg-red-500/15 text-red-300"
                            : "bg-slate-800 text-slate-300",
                      )}
                    >
                      {statusLabel(item.status)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
