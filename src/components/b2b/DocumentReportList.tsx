import { useMemo, useState } from "react";
import {
  ChevronDown, ChevronRight, Download, FileText, FileSearch, Loader2, RefreshCw, Scale, Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { getDocumentReport, type DocumentRecord } from "@/services/b2bEvaluationEngine";
import { searchReport } from "@/lib/b2b/evidenceReport";
import { buildReportExportRows, EXPORT_HEADERS, exportReportsPDF, exportReportsToCSV } from "@/utils/b2bExport";
import { downloadXlsx } from "@/lib/xlsxExport";
import { logComplianceEvent, fetchComplianceLogs, downloadComplianceExport } from "@/lib/complianceAudit";
import EvidenceReportView from "./EvidenceReportView";
import { useEntitlement } from "@/hooks/useEntitlement";
import { useTierAccess } from "@/hooks/useTierAccess";
import { UpgradeModal } from "@/components/entitlements/UpgradeModal";
import { TierGate } from "@/components/auth/TierGate";

/**
 * The documents of one job posting, each with its document report.
 *
 * The list is never ordered by suitability: the customer can order it by upload date or by document name, and can
 * search the text of the reports. Nothing here ranks, scores, filters out or categorizes a person.
 */

interface Props {
  records: DocumentRecord[];
  isLoading?: boolean;
  onRefresh?: () => void;
  jobTitle?: string;
  orgName?: string;
}

type OrderKey = "newest" | "oldest" | "name";
type StatusFilter = "all" | "completed" | "pending" | "processing" | "failed";

const STATUS_TEXT: Record<DocumentRecord["processing_status"], string> = {
  pending: "Waiting",
  processing: "Analyzing",
  completed: "Report ready",
  failed: "Analysis failed",
};

export default function DocumentReportList({ records, isLoading, onRefresh, jobTitle = "Position", orgName = "Organization" }: Props) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<OrderKey>("newest");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const csvGate = useEntitlement("BATCH_EXPORT_CSV");
  const xaiGate = useEntitlement("XAI_COMPLIANCE_REPORTS");
  const eliteExport = useTierAccess("elite");
  const enterpriseAudit = useTierAccess("enterprise");
  const [exportLock, setExportLock] = useState<"elite" | "enterprise" | null>(null);
  const canExport = csvGate.hasAccess || eliteExport.hasAccess;

  const visible = useMemo(() => {
    let result = [...records];
    const q = search.trim().toLowerCase();
    if (q) {
      result = result.filter((r) => {
        if (r.candidate_name.toLowerCase().includes(q) || (r.candidate_email ?? "").toLowerCase().includes(q)) return true;
        const report = getDocumentReport(r);
        return report ? searchReport(report, q).length > 0 : false;
      });
    }
    if (status !== "all") result = result.filter((r) => r.processing_status === status);
    result.sort((a, b) => {
      if (order === "name") return a.candidate_name.localeCompare(b.candidate_name);
      const d = a.created_at.localeCompare(b.created_at);
      return order === "oldest" ? d : -d;
    });
    return result;
  }, [records, search, order, status]);

  const readyCount = records.filter((r) => r.processing_status === "completed").length;

  return (
    <>
      <div className="flex h-full flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" aria-hidden />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search document names and report text"
              aria-label="Search documents"
              className="h-9 border-slate-700 bg-slate-800 pl-9 text-slate-200"
            />
          </div>

          <Select value={order} onValueChange={(v) => setOrder(v as OrderKey)}>
            <SelectTrigger className="h-9 w-40 border-slate-700 bg-slate-800 text-slate-300" aria-label="Order documents by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-slate-700 bg-slate-800">
              <SelectItem value="newest" className="text-slate-300">Newest upload first</SelectItem>
              <SelectItem value="oldest" className="text-slate-300">Oldest upload first</SelectItem>
              <SelectItem value="name" className="text-slate-300">Document name A–Z</SelectItem>
            </SelectContent>
          </Select>

          <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
            <SelectTrigger className="h-9 w-40 border-slate-700 bg-slate-800 text-slate-300" aria-label="Processing status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-slate-700 bg-slate-800">
              <SelectItem value="all" className="text-slate-300">All documents</SelectItem>
              <SelectItem value="completed" className="text-slate-300">Report ready</SelectItem>
              <SelectItem value="processing" className="text-slate-300">Analyzing</SelectItem>
              <SelectItem value="pending" className="text-slate-300">Waiting</SelectItem>
              <SelectItem value="failed" className="text-slate-300">Analysis failed</SelectItem>
            </SelectContent>
          </Select>

          <div className="ml-auto flex items-center gap-1.5">
            {onRefresh && (
              <Button variant="outline" size="sm" onClick={onRefresh} aria-label="Refresh" className="h-9 w-9 border-slate-700 p-0 text-slate-400 hover:text-slate-200">
                <RefreshCw className={cn("h-3.5 w-3.5", isLoading && "animate-spin")} />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-9 gap-1.5 border-slate-700 text-slate-300 hover:text-slate-100">
                  <Download className="h-3.5 w-3.5" />
                  Export reports
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="border-slate-700 bg-slate-800" align="end">
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-slate-300 hover:bg-slate-700"
                  onClick={() => {
                    if (!canExport) { eliteExport.requireAccess("elite"); setExportLock("elite"); return; }
                    exportReportsToCSV(records, jobTitle, orgName);
                    void logComplianceEvent({ action: "export_document_reports_csv", resource_type: "document_reports" });
                  }}
                >
                  <FileText className="h-4 w-4 text-green-400" />
                  Export CSV (long format)
                  {!csvGate.hasAccess && <span className="ml-auto text-xs text-slate-600">🔒</span>}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-slate-300 hover:bg-slate-700"
                  onClick={async () => {
                    if (!canExport && !eliteExport.requireAccess("elite")) { setExportLock("elite"); return; }
                    await downloadXlsx(
                      `document-analysis-${jobTitle.replace(/\s+/g, "-").toLowerCase()}-${Date.now()}.xlsx`,
                      [...EXPORT_HEADERS],
                      buildReportExportRows(records),
                    );
                    void logComplianceEvent({ action: "export_document_reports_xlsx", resource_type: "document_reports" });
                  }}
                >
                  <FileText className="h-4 w-4 text-emerald-400" />
                  Export XLSX
                  {!canExport && <span className="ml-auto text-xs text-slate-600">🔒 Elite</span>}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-slate-300 hover:bg-slate-700"
                  onClick={() => {
                    if (!csvGate.requireAccess()) return;
                    exportReportsPDF(records, jobTitle, orgName);
                    void logComplianceEvent({ action: "export_document_reports_pdf", resource_type: "document_reports" });
                  }}
                >
                  <FileText className="h-4 w-4 text-red-400" />
                  Export reports PDF
                  {!csvGate.hasAccess && <span className="ml-auto text-xs text-slate-600">🔒</span>}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-slate-300 hover:bg-slate-700"
                  onClick={async () => {
                    if (!enterpriseAudit.hasAccess && !xaiGate.hasAccess) {
                      enterpriseAudit.requireAccess("enterprise");
                      setExportLock("enterprise");
                      return;
                    }
                    const logs = await fetchComplianceLogs();
                    downloadComplianceExport(logs);
                    void logComplianceEvent({ action: "export_gdpr_kvkk_audit", resource_type: "compliance_audit" });
                  }}
                >
                  <Scale className="h-4 w-4 text-amber-400" />
                  GDPR / KVKK access log export
                  {!enterpriseAudit.hasAccess && !xaiGate.hasAccess && <span className="ml-auto text-xs text-slate-600">🔒</span>}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          {readyCount} of {records.length} documents have a report. Reports describe documents, not people. Documents are listed by upload date or name only.
        </p>

        <div className="flex-1 overflow-auto rounded-xl border border-slate-800">
          {isLoading && records.length === 0 ? (
            <div className="flex items-center justify-center gap-2 p-10 text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading documents...
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-slate-500">
              <FileSearch className="h-8 w-8 text-slate-700" aria-hidden />
              <p className="text-sm">{records.length === 0 ? "No documents uploaded for this job posting yet." : "No documents match."}</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {visible.map((record) => {
                const report = getDocumentReport(record);
                const open = openId === record.id;
                return (
                  <li key={record.id}>
                    <button
                      type="button"
                      onClick={() => setOpenId(open ? null : record.id)}
                      aria-expanded={open}
                      className="flex w-full items-center gap-3 p-3 text-left hover:bg-slate-800/40"
                    >
                      {open ? <ChevronDown className="h-4 w-4 text-slate-500" /> : <ChevronRight className="h-4 w-4 text-slate-500" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-slate-200">{record.candidate_name}</span>
                        <span className="block text-xs text-slate-500">
                          Uploaded {new Date(record.created_at).toLocaleDateString("en-GB")}
                        </span>
                      </span>
                      <span className="text-xs text-slate-400">{STATUS_TEXT[record.processing_status]}</span>
                    </button>
                    {open && (
                      <div className="border-t border-slate-800 bg-slate-950/40 p-4">
                        {record.processing_status === "failed" && (
                          <p className="text-sm text-slate-400">The analysis could not be completed for this document. Upload it again to retry.</p>
                        )}
                        {record.processing_status === "completed" && report && <EvidenceReportView report={report} />}
                        {record.processing_status === "completed" && !report && (
                          <p className="text-sm text-slate-400" data-testid="legacy-record-note">
                            This document was processed by an earlier version of the product. That version stored automated
                            output which is no longer shown as findings. Upload the document again to get a document report.
                          </p>
                        )}
                        {(record.processing_status === "pending" || record.processing_status === "processing") && (
                          <p className="text-sm text-slate-400">The report is not ready yet.</p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <UpgradeModal open={csvGate.isUpgradeModalOpen} featureKey="BATCH_EXPORT_CSV" onClose={csvGate.closeModal} />
      <TierGate
        open={exportLock === "elite"}
        onClose={() => setExportLock(null)}
        featureName="Document report CSV / Excel export"
        requiredTier="elite"
      />
      <TierGate
        open={exportLock === "enterprise"}
        onClose={() => setExportLock(null)}
        featureName="GDPR / KVKK access log export"
        requiredTier="enterprise"
      />
    </>
  );
}
