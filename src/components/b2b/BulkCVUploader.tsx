import { useState, useCallback, useRef } from "react";
import { Upload, FileText, CheckCircle2, AlertCircle, Loader2, X, Zap, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  JobPosting,
  UploadQueueItem,
  processBulkCVs,
} from "@/services/b2bEvaluationEngine";
import { MAX_BULK_UPLOAD_FILES } from "@/config/b2bLimits";
import { admitBulkFiles } from "@/lib/bulkQueueLimit";

interface Props {
  jobPosting: JobPosting;
  orgId: string;
  onComplete?: () => void;
}

const MAX_FILES = MAX_BULK_UPLOAD_FILES;
const PROCESS_CHUNK = 25;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

export default function BulkCVUploader({ jobPosting, orgId, onComplete }: Props) {
  const [isDragging, setIsDragging] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const updateItem = useCallback((index: number, update: Partial<UploadQueueItem>) => {
    setQueue(prev => prev.map((item, i) => i === index ? { ...item, ...update } : item));
  }, []);

  const addFiles = useCallback((newFiles: File[]) => {
    const typeRejected: string[] = [];
    const sizeRejected: string[] = [];
    const eligible: File[] = [];

    for (const f of newFiles) {
      const ext = f.name.toLowerCase().split('.').pop() || '';
      const allowed = ACCEPTED_TYPES.includes(f.type) || ext === 'pdf' || ext === 'docx' || ext === 'txt';
      if (!allowed) {
        typeRejected.push(f.name);
      } else if (f.size > MAX_FILE_BYTES) {
        sizeRejected.push(f.name);
      } else {
        eligible.push(f);
      }
    }

    const admitted = admitBulkFiles(queue.length, eligible, MAX_FILES);
    const valid = admitted.accepted;

    if (typeRejected.length > 0) {
      toast.error(`Invalid File Format — only PDF, DOCX, and TXT are accepted: ${typeRejected.slice(0, 3).join(', ')}${typeRejected.length > 3 ? ` +${typeRejected.length - 3} more` : ''}`);
    }
    if (sizeRejected.length > 0) {
      toast.error(`File Too Large — max 10 MB per file: ${sizeRejected.slice(0, 3).join(', ')}${sizeRejected.length > 3 ? ` +${sizeRejected.length - 3} more` : ''}`);
    }
    if (admitted.rejected > 0) {
      toast.error(`This upload can hold ${MAX_FILES} files. ${admitted.rejected} file${admitted.rejected === 1 ? '' : 's'} were not added.`);
    }
    if (valid.length === 0) return;

    setQueue(prev => [
      ...prev,
      ...valid.map(f => ({
        file: f,
        status: "queued" as const,
        progress: 0,
      })),
    ]);
  }, [queue.length]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    addFiles(Array.from(e.dataTransfer.files));
  }, [addFiles]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback(() => setIsDragging(false), []);

  const handleFileInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      addFiles(Array.from(e.target.files));
    }
  }, [addFiles]);

  const removeQueued = useCallback((index: number) => {
    if (isProcessing) return;
    setQueue(prev => prev.filter((_, i) => i !== index));
  }, [isProcessing]);

  const startProcessing = useCallback(async () => {
    const pending = queue.filter(q => q.status === "queued");
    if (!pending.length) return;

    setIsProcessing(true);
    const startIndex = queue.findIndex(q => q.status === "queued");
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const pendingFiles = pending.map(q => q.file);
      let doneCount = 0;
      let failedCount = 0;
      for (let offset = 0; offset < pendingFiles.length; offset += PROCESS_CHUNK) {
        if (controller.signal.aborted) break;
        const slice = pendingFiles.slice(offset, offset + PROCESS_CHUNK);
        const sliceIndexes = queue
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => item.status === "queued")
          .slice(offset, offset + PROCESS_CHUNK)
          .map(({ index }) => index);
        await processBulkCVs({
          files: slice,
          jobPosting,
          orgId,
          concurrency: 3,
          signal: controller.signal,
          onItemUpdate: (relativeIndex, update) => {
            updateItem(sliceIndexes[relativeIndex] ?? startIndex + offset + relativeIndex, update);
            if (update.status === "done") doneCount += 1;
            if (update.status === "error") failedCount += 1;
            if (update.status === "error" && update.error) {
              const fileName = slice[relativeIndex]?.name ?? 'File';
              const errMsg = update.error.length > 120 ? update.error.slice(0, 120) + '…' : update.error;
              toast.error(`${fileName} — ${errMsg}`);
            }
          },
        });
      }
      if (controller.signal.aborted) {
        toast.message('Analysis cancelled. Remaining documents stay queued and can be resumed.');
      } else if (failedCount > 0) {
        toast.message(`${doneCount} document${doneCount !== 1 ? 's' : ''} analyzed. ${failedCount} failed and can be retried.`);
      } else {
        toast.success(`${doneCount} document${doneCount !== 1 ? 's' : ''} analyzed. Review each report.`);
      }
    } catch (err: any) {
      const isNetwork = err instanceof TypeError || /fetch|network|CORS|failed to fetch/i.test(err?.message ?? '');
      if (isNetwork) {
        toast.error('Connection Timeout — the analysis service is temporarily unavailable. Please retry in a moment.');
      } else {
        toast.error(`Batch Processing Error — ${err?.message ?? 'Unknown error. Please try again.'}`);
      }
      // Mark all still-processing items as errored so buttons unfreeze.
      setQueue(prev => prev.map(item =>
        (item.status === "uploading" || item.status === "evaluating")
          ? { ...item, status: "error" as const, error: "Processing interrupted — please retry." }
          : item,
      ));
    } finally {
      abortRef.current = null;
      setIsProcessing(false);
      onComplete?.();
    }
  }, [queue, jobPosting, orgId, updateItem, onComplete]);

  const cancelProcessing = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retryFailed = useCallback(() => {
    if (isProcessing) return;
    setQueue(prev => prev.map(item => item.status === "error"
      ? { ...item, status: "queued" as const, progress: 0, error: undefined }
      : item));
  }, [isProcessing]);

  const stats = {
    total: queue.length,
    queued: queue.filter(q => q.status === "queued").length,
    processing: queue.filter(q => q.status === "uploading" || q.status === "evaluating").length,
    done: queue.filter(q => q.status === "done").length,
    error: queue.filter(q => q.status === "error").length,
  };

  const overallProgress = queue.length > 0
    ? Math.round((stats.done / queue.length) * 100)
    : 0;

  const displayedItems = showAll ? queue : queue.slice(0, 8);

  return (
    <div className="space-y-4">
      {/* Drop Zone */}
      <div
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={() => !isProcessing && inputRef.current?.click()}
        className={cn(
          "relative border-2 border-dashed rounded-xl p-8 text-center transition-all duration-200 cursor-pointer select-none",
          isDragging
            ? "border-violet-500 bg-violet-500/10 scale-[1.01]"
            : "border-slate-700 hover:border-violet-500/60 hover:bg-slate-800/50",
          isProcessing && "opacity-50 cursor-not-allowed"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={handleFileInput}
          disabled={isProcessing}
        />
        <div className="flex flex-col items-center gap-3">
          <div className={cn(
            "w-14 h-14 rounded-full flex items-center justify-center transition-colors",
            isDragging ? "bg-violet-500/20" : "bg-slate-800"
          )}>
            <Upload className={cn("w-6 h-6", isDragging ? "text-violet-400" : "text-slate-400")} />
          </div>
          <div>
            <p className="text-slate-200 font-medium">
              {isDragging ? "Drop CV files here" : "Drag & drop CV files"}
            </p>
            <p className="text-slate-500 text-sm mt-1">PDF, DOCX, or TXT · Max 10 MB each</p>
          </div>
          <Button variant="outline" size="sm" className="border-slate-600 text-slate-300 hover:border-violet-500" disabled={isProcessing}>
            Browse Files
          </Button>
        </div>
        {queue.length > 0 && (
          <div className="absolute top-3 right-3">
            <Badge className="bg-violet-600 text-white">{queue.length} / {MAX_FILES}</Badge>
          </div>
        )}
      </div>

      {/* Overall Progress Bar */}
      {isProcessing && (
        <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
              Analyzing {stats.done + stats.processing} / {stats.total} documents...
            </span>
            <span className="text-violet-400 font-mono font-bold">{overallProgress}%</span>
          </div>
          <Progress value={overallProgress} className="h-2 bg-slate-700" />
          <div className="flex gap-4 text-xs text-slate-500">
            <span className="text-blue-400">{stats.processing} analyzing</span>
            <span className="text-emerald-400">{stats.done} done</span>
            {stats.error > 0 && <span className="text-red-400">{stats.error} failed</span>}
          </div>
        </div>
      )}

      {/* File Queue */}
      {queue.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium text-slate-400">Upload Queue</h4>
            <div className="flex items-center gap-2">
              {isProcessing && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={cancelProcessing}
                >
                  Cancel
                </Button>
              )}
              {stats.error > 0 && !isProcessing && (
                <Button size="sm" variant="outline" onClick={retryFailed}>
                  Retry {stats.error} failed
                </Button>
              )}
              {stats.queued > 0 && !isProcessing && (
                <Button
                  size="sm"
                  onClick={startProcessing}
                  className="bg-violet-600 hover:bg-violet-500 text-white gap-2"
                >
                  <Zap className="w-3.5 h-3.5" />
                  Analyze {stats.queued} documents
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1 scrollbar-thin">
            {displayedItems.map((item, index) => (
              <QueueRow
                key={index}
                item={item}
                index={index}
                onRemove={removeQueued}
                isProcessing={isProcessing}
              />
            ))}
          </div>

          {queue.length > 8 && (
            <button
              onClick={() => setShowAll(!showAll)}
              className="w-full text-center text-sm text-slate-500 hover:text-slate-300 flex items-center justify-center gap-1 py-1 transition-colors"
            >
              <ChevronDown className={cn("w-4 h-4 transition-transform", showAll && "rotate-180")} />
              {showAll ? "Show less" : `Show ${queue.length - 8} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function QueueRow({
  item,
  index,
  onRemove,
  isProcessing,
}: {
  item: UploadQueueItem;
  index: number;
  onRemove: (i: number) => void;
  isProcessing: boolean;
}) {
  const fileName = item.file.name.replace(/\.[^.]+$/, "");
  const displayName = item.candidateName || fileName;

  return (
    <div className={cn(
      "flex items-center gap-3 p-3 rounded-lg border transition-all",
      item.status === "done" && "border-emerald-500/30 bg-emerald-500/5",
      item.status === "error" && "border-red-500/30 bg-red-500/5",
      item.status === "evaluating" && "border-violet-500/30 bg-violet-500/5",
      item.status === "uploading" && "border-blue-500/30 bg-blue-500/5",
      item.status === "queued" && "border-slate-700 bg-slate-800/50",
    )}>
      <FileText className="w-4 h-4 text-slate-500 flex-shrink-0" />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm text-slate-200 truncate">{displayName}</p>
        </div>
        {(item.status === "uploading" || item.status === "evaluating") && (
          <div className="mt-1">
            <Progress value={item.progress} className="h-1 bg-slate-700" />
          </div>
        )}
        {item.error && (
          <p className="text-xs text-red-400 mt-0.5 truncate">{item.error}</p>
        )}
      </div>

      <div className="flex items-center gap-2 flex-shrink-0">
        <StatusIcon status={item.status} />
        {item.status === "queued" && !isProcessing && (
          <button onClick={() => onRemove(index)} className="text-slate-600 hover:text-slate-400 transition-colors">
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: UploadQueueItem["status"] }) {
  switch (status) {
    case "queued":
      return <div className="w-4 h-4 rounded-full border border-slate-600" />;
    case "uploading":
      return <Loader2 className="w-4 h-4 animate-spin text-blue-400" />;
    case "evaluating":
      return <Loader2 className="w-4 h-4 animate-spin text-violet-400" />;
    case "done":
      return <CheckCircle2 className="w-4 h-4 text-emerald-400" />;
    case "error":
      return <AlertCircle className="w-4 h-4 text-red-400" />;
  }
}
