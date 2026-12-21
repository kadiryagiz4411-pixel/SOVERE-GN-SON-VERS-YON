/**
 * B2B document report exports.
 *
 * Exports are LONG format: one line per finding (a skill the document states, a requirement and the excerpt that
 * mentions it, a note about missing information). There is no per-person total, rank, score or category column and
 * the rows keep the order in which the documents were uploaded.
 */
import { jsPDF } from "jspdf";
import type { DocumentRecord } from "@/services/b2bEvaluationEngine";
import { getDocumentReport } from "@/services/b2bEvaluationEngine";
import { REPORT_NOTICE, reportToRows } from "@/lib/b2b/evidenceReport";

export const EXPORT_HEADERS = ["Document", "Section", "Item", "Finding", "Excerpt from document"] as const;

export type ExportRow = [string, string, string, string, string];

/** Rows for every document that has a current report. Legacy records have no report and are left out. */
export function buildReportExportRows(records: DocumentRecord[]): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const record of records) {
    if (record.processing_status !== "completed") continue;
    const report = getDocumentReport(record);
    if (!report) continue;
    for (const r of reportToRows(report)) {
      rows.push([report.documentLabel || record.candidate_name, r.section, r.item, r.status, r.excerpt]);
    }
  }
  return rows;
}

function escapeCsv(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildReportCsv(records: DocumentRecord[], jobTitle: string, orgName: string): string {
  const rows = buildReportExportRows(records);
  return [
    escapeCsv(`${orgName} | ${jobTitle} | Document analysis (not an assessment of any person)`),
    EXPORT_HEADERS.join(","),
    ...rows.map((row) => row.map(escapeCsv).join(",")),
  ].join("\n");
}

export function exportReportsToCSV(records: DocumentRecord[], jobTitle: string, orgName: string): void {
  const csv = buildReportCsv(records, jobTitle, orgName);
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `document-analysis-${jobTitle.replace(/\s+/g, "-").toLowerCase()}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportReportsPDF(records: DocumentRecord[], jobTitle: string, orgName: string): void {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;
  const width = 182;
  let y = 16;

  const ensure = (needed: number) => {
    if (y + needed > 283) { doc.addPage(); y = 16; }
  };
  const write = (text: string, size: number, bold = false, color: [number, number, number] = [30, 41, 59]) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, width) as string[];
    for (const line of lines) {
      ensure(size * 0.5);
      doc.text(line, margin, y);
      y += size * 0.45 + 1;
    }
  };

  write("Sovereign Agency — Document analysis report", 14, true);
  write(`${orgName}  |  ${jobTitle}  |  ${new Date().toLocaleDateString("en-GB")}`, 9, false, [100, 116, 139]);
  y += 2;
  write(REPORT_NOTICE, 8, false, [100, 116, 139]);
  y += 3;

  for (const record of records) {
    if (record.processing_status !== "completed") continue;
    const report = getDocumentReport(record);
    if (!report) continue;
    ensure(20);
    write(report.documentLabel || record.candidate_name, 11, true);
    for (const row of reportToRows(report)) {
      write(`${row.section}: ${row.item} — ${row.status}`, 8.5);
      if (row.excerpt) write(`“${row.excerpt}”`, 8, false, [100, 116, 139]);
    }
    y += 4;
  }

  doc.save(`document-analysis-${jobTitle.replace(/\s+/g, "-").toLowerCase()}-${Date.now()}.pdf`);
}
