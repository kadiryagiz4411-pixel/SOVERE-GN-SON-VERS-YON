import { useState } from 'react';
import { Upload, FileSpreadsheet, FileText, Shield, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { FeatureGuard } from '@/components/auth/FeatureGuard';
import { useTierAccess } from '@/hooks/useTierAccess';
import { TierGate } from '@/components/auth/TierGate';
import { downloadXlsx } from '@/lib/xlsxExport';
import { logComplianceEvent, downloadComplianceExport, fetchComplianceLogs } from '@/lib/complianceAudit';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { readDocumentText } from '@/lib/documentText';
import { csvQuotedCell } from '@/lib/spreadsheetSafe';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';
import {
  buildTextMatchReport, parseRequirements, reportToRows, type EvidenceReport,
} from '@/lib/b2b/evidenceReport';

/**
 * Batch document analysis in the browser. Each file is read here, nothing is uploaded, and each document gets a
 * report that lists what it states and where it mentions each requirement you wrote. Documents stay in the order
 * you uploaded them: there is no score, no ranking and no filtering of people.
 */

const BATCH_TEXT = {
  tr: {
    needReq: 'Önce iş gereksinimlerini yazın (her satıra bir gereksinim).',
    unreadable: 'Dosya okunamadı.',
    done: (ok: number, bad: number) => (bad > 0 ? `${ok} belge analiz edildi, ${bad} dosya okunamadı.` : `${ok} belge analiz edildi.`),
    noneReadable: 'Hiçbir dosyadan metin okunamadı. PDF, DOCX veya TXT yükleyin.',
    failedTitle: 'Okunamayan dosyalar (analiz edilmedi)',
    note: 'Rapor, belgenin ne söylediğini ve her gereksinimin belgede nerede geçtiğini listeler. Kişiyi değerlendirmez, puanlamaz veya sıralamaz. Analiz tarayıcınızda yapılır; dosyalar sunucuya gönderilmez.',
  },
  en: {
    needReq: 'Write the job requirements first (one requirement per line).',
    unreadable: 'The file could not be read.',
    done: (ok: number, bad: number) => (bad > 0 ? `Analyzed ${ok} documents, ${bad} files could not be read.` : `Analyzed ${ok} documents.`),
    noneReadable: 'No text could be read from any file. Upload PDF, DOCX or TXT files.',
    failedTitle: 'Files that could not be read (not analyzed)',
    note: 'Each report lists what the document states and where it mentions each requirement. It does not assess, score or rank the person. The analysis runs in your browser; files are not uploaded.',
  },
};

interface DocReport {
  name: string;
  report: EvidenceReport;
}

export default function BatchUpload() {
  const eliteExport = useTierAccess('elite');
  const enterpriseAudit = useTierAccess('enterprise');
  const [requirementsText, setRequirementsText] = useState('');
  const [rows, setRows] = useState<DocReport[]>([]);
  const [busy, setBusy] = useState(false);
  const [exportLock, setExportLock] = useState(false);
  const [failedFiles, setFailedFiles] = useState<string[]>([]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const { language } = useLanguage();
  const txt = language === 'tr' ? BATCH_TEXT.tr : BATCH_TEXT.en;

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const requirements = parseRequirements(requirementsText);
    if (requirements.length === 0) {
      toast.error(txt.needReq);
      return;
    }
    setBusy(true);
    const next: DocReport[] = [];
    const failed: string[] = [];
    for (const file of Array.from(files)) {
      try {
        // Real PDF / DOCX text extraction. A file that cannot be read is reported, never analyzed as if it were read.
        const text = await readDocumentText(file);
        const label = file.name.replace(/\.[^.]+$/, '');
        next.push({ name: label, report: buildTextMatchReport({ documentText: text, requirements, documentLabel: label }) });
      } catch (err) {
        failed.push(`${file.name}: ${err instanceof Error ? err.message : txt.unreadable}`);
      }
    }
    setRows(next);
    setOpenIndex(null);
    setFailedFiles(failed);
    setBusy(false);
    if (next.length > 0) toast.success(txt.done(next.length, failed.length));
    else toast.error(txt.noneReadable);
  };

  const exportRows = () => rows.flatMap((r) => reportToRows(r.report).map((x) => [r.name, x.section, x.item, x.status, x.excerpt]));
  const headers = ['Document', 'Section', 'Item', 'Finding', 'Excerpt from document'];

  const exportCsv = () => {
    if (!eliteExport.requireAccess('elite')) {
      setExportLock(true);
      return;
    }
    const body = exportRows().map((r) => r.map((c) => csvQuotedCell(c)).join(',')).join('\n');
    const blob = new Blob([`${headers.join(',')}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `document-analysis-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    void logComplianceEvent({ action: 'export_document_reports_csv', resource_type: 'document_reports' });
  };

  const exportXlsx = async () => {
    if (!eliteExport.requireAccess('elite')) {
      setExportLock(true);
      return;
    }
    await downloadXlsx(`document-analysis-${Date.now()}.xlsx`, headers, exportRows());
    void logComplianceEvent({ action: 'export_document_reports_xlsx', resource_type: 'document_reports' });
  };

  const exportAudit = async () => {
    if (!enterpriseAudit.requireAccess('enterprise')) return;
    const logs = await fetchComplianceLogs();
    downloadComplianceExport(logs);
  };

  return (
    <GatedAppPage
      required="enterprise"
      featureName="Batch Document Analysis"
      description="Multi-CV document analysis is part of Enterprise."
    >
      <FeatureGuard feature="batch_cv_upload">
        <div className="p-6 max-w-5xl mx-auto space-y-5">
          <div>
            <p className="text-xs uppercase tracking-widest text-yellow-400 font-semibold">Enterprise</p>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Upload className="w-6 h-6 text-yellow-400" /> Batch Document Analysis
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Upload PDF, DOCX, or text CVs. For each one you get a report of what it states and where it mentions each of your job requirements.
            </p>
          </div>

          <Textarea
            value={requirementsText}
            onChange={(e) => setRequirementsText(e.target.value)}
            placeholder={'Job requirements, one per line\ne.g. 5 years of PostgreSQL\nAWS certification'}
            aria-label="Job requirements"
            className="min-h-[140px]"
          />

          <label className="block rounded-2xl border border-dashed border-yellow-600/40 bg-card p-8 text-center cursor-pointer">
            <input
              type="file"
              multiple
              accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <Upload className="w-8 h-8 mx-auto text-yellow-400" />
            <p className="mt-2 font-medium">{busy ? (language === 'tr' ? 'Belgeler analiz ediliyor…' : 'Analyzing documents…') : (language === 'tr' ? 'Birden fazla CV yüklemek için tıklayın veya sürükleyin' : 'Drop or click to upload multiple CVs')}</p>
          </label>

          <p className="text-xs text-muted-foreground" data-testid="batch-score-note">{txt.note}</p>
          {failedFiles.length > 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm" data-testid="batch-failed-files">
              <p className="mb-1 font-medium">{txt.failedTitle}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                {failedFiles.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
          )}

          {rows.length > 0 && (
            <div className="rounded-2xl border border-border overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 p-3 border-b border-border">
                <FileText className="w-4 h-4 text-amber-400" />
                <span className="font-semibold text-sm">Document reports ({rows.length}, in upload order)</span>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" onClick={exportCsv}>
                    <FileText className="w-4 h-4 mr-1" /> CSV
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void exportXlsx()}>
                    <FileSpreadsheet className="w-4 h-4 mr-1" /> Excel
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void exportAudit()}>
                    <Shield className="w-4 h-4 mr-1" /> GDPR / KVKK
                  </Button>
                </div>
              </div>
              <ul className="divide-y divide-border/60">
                {rows.map((r, i) => (
                  <li key={r.name + i}>
                    <button
                      type="button"
                      onClick={() => setOpenIndex(openIndex === i ? null : i)}
                      aria-expanded={openIndex === i}
                      className="flex w-full items-center gap-2 p-3 text-left text-sm hover:bg-accent/30"
                    >
                      {openIndex === i ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      <span className="font-medium">{r.name}</span>
                    </button>
                    {openIndex === i && (
                      <div className="p-4 border-t border-border/60">
                        <EvidenceReportView report={r.report} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </FeatureGuard>
      <TierGate
        open={exportLock && !eliteExport.hasAccess}
        onClose={() => setExportLock(false)}
        featureName="Document report CSV / Excel export"
        requiredTier="elite"
      />
    </GatedAppPage>
  );
}
