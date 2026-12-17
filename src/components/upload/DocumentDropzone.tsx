import { useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fileExtension, isSupportedDocument, readDocumentText } from '@/lib/documentText';

interface DocumentDropzoneProps {
  accept?: string;
  label?: string;
  hint?: string;
  onText: (text: string, file: File) => void;
  onError?: (message: string) => void;
  className?: string;
}

export function DocumentDropzone({
  accept = '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain',
  label = 'Drop a CV or job file',
  hint = 'PDF, DOCX, or TXT. Max 10 MB.',
  onText,
  onError,
  className,
}: DocumentDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState('');
  const [progress, setProgress] = useState(0);

  const ingest = async (file: File | undefined) => {
    if (!file) return;
    if (!isSupportedDocument(file) && fileExtension(file.name) !== 'csv' && fileExtension(file.name) !== 'json') {
      onError?.('Use a PDF, DOCX, or TXT file.');
      return;
    }
    setBusy(true);
    setProgress(20);
    setFileName(file.name);
    try {
      setProgress(55);
      const text = await readDocumentText(file);
      setProgress(100);
      setPreview(text.slice(0, 280));
      onText(text, file);
    } catch (err) {
      setFileName('');
      setPreview('');
      setProgress(0);
      onError?.(err instanceof Error ? err.message : 'Could not read that file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn('space-y-3', className)}>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          void ingest(event.dataTransfer.files?.[0]);
        }}
        className={cn(
          'flex w-full flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors',
          dragOver ? 'border-amber-400 bg-amber-400/10' : 'border-white/15 bg-black/20 hover:border-amber-400/50',
        )}
      >
        <Upload className="mb-2 h-5 w-5 text-amber-400" />
        <span className="text-sm font-medium text-stone-100">{busy ? 'Reading file…' : label}</span>
        <span className="mt-1 text-xs text-stone-400">{hint}</span>
        <span className="mt-3 inline-flex h-9 items-center rounded-lg bg-amber-400 px-3 text-xs font-semibold text-black">
          Choose file
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void ingest(file);
        }}
      />
      {busy || progress > 0 ? (
        <div className="h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-amber-400 transition-all" style={{ width: `${progress}%` }} />
        </div>
      ) : null}
      {fileName ? (
        <div className="rounded-lg border border-white/10 bg-white p-3 text-left text-black">
          <div className="flex items-start gap-2">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{fileName}</p>
              {preview ? <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-stone-600">{preview}</p> : null}
            </div>
            <button
              type="button"
              aria-label="Remove file"
              onClick={() => {
                setFileName('');
                setPreview('');
                setProgress(0);
                onText('', new File([], ''));
              }}
              className="rounded p-1 text-stone-500 hover:bg-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
