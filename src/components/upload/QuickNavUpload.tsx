/**
 * Persistent 1-click file ingest in AppShell.
 *
 * Parses PDF, DOCX, and TXT genuinely via `readDocumentText` (never raw binary text reads),
 * stores the parsed text safely in sessionStorage, and routes:
 * - B2C users → CV Builder (`/cv-builder`) or Dashboard workspace (`/dashboard#workspace`)
 * - Enterprise/Agency users → Document Evaluator (`/dashboard/evaluator`) or Proposals
 */

import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { readDocumentText } from '@/lib/documentText';
import { analyzeFileIntent } from '@/lib/router/smartIntent';
import { resolveQuickUploadTarget, saveQuickUploadDocument } from '@/lib/quickUploadHandoff';
import { fileTypeFromName, trackEvent } from '@/lib/analytics';

interface QuickNavUploadProps {
  /** True only for authorized Enterprise/Agency accounts with B2B Evaluator access. */
  isAgency?: boolean;
}

export function QuickNavUpload({ isAgency = false }: QuickNavUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [reading, setReading] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file || reading) return;
    setReading(true);
    try {
      const text = await readDocumentText(file);
      const detected = analyzeFileIntent(text);
      const intent = detected.intent === 'JOB_POSTINGS' ? 'JOB_POSTINGS' : 'CV';
      saveQuickUploadDocument({ fileName: file.name, text, intent });
      window.dispatchEvent(new CustomEvent('sovereign:quick-upload-ready', { detail: { intent } }));
      if (intent === 'CV') {
        trackEvent('cv_uploaded', { file_type: fileTypeFromName(file.name), source: 'quick_upload' });
      }

      toast.success(
        intent === 'JOB_POSTINGS'
          ? `Job brief loaded from ${file.name}`
          : `CV text loaded from ${file.name}`,
      );
      navigate(resolveQuickUploadTarget({ intent, isAgency }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not read this file. Use a readable PDF, DOCX, or TXT.';
      toast.error(message);
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.txt"
        className="hidden"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={reading}
        onClick={() => inputRef.current?.click()}
        className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50 w-full disabled:opacity-60"
        title="Upload a PDF, DOCX, or TXT CV or job brief"
      >
        {reading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
        {reading ? 'Reading file…' : 'Quick upload'}
      </button>
    </>
  );
}
