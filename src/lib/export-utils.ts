/**
 * Document report CSV / Excel export helpers (long format, no scores, no ranking).
 */
import { downloadXlsx } from '@/lib/xlsxExport';
import { EXPORT_HEADERS, type ExportRow } from '@/utils/b2bExport';

function csv(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function downloadBlob(filename: string, contents: string, mime: string) {
  const blob = new Blob([contents], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportReportRowsCsv(rows: ExportRow[], filename = 'document-analysis.csv') {
  const lines = [EXPORT_HEADERS.join(','), ...rows.map((r) => r.map(csv).join(','))];
  downloadBlob(filename, `\uFEFF${lines.join('\n')}`, 'text/csv;charset=utf-8');
}

export async function exportReportRowsExcel(rows: ExportRow[], filename = 'document-analysis.xlsx') {
  await downloadXlsx(filename, [...EXPORT_HEADERS], rows);
}
