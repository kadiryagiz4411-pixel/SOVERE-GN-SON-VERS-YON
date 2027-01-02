import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown, ChevronRight, Download, FileText, FileSearch, Loader2, RefreshCw, Scale, Search, Trash2,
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
import { canDeleteDocuments, deleteDocumentRecord, getDocumentReport, type DocumentRecord } from "@/services/b2bEvaluationEngine";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DocumentDeletionError } from "@/services/b2b/documentDeletion";
import { toast } from "sonner";
import { searchReport, type RequirementStatus } from "@/lib/b2b/evidenceReport";
import { compareEvidenceReports, reportHasRequirementStatus } from "@/lib/b2b/evidenceCompare";
import { useLanguage } from "@/i18n/LanguageContext";
import { getAgencyWorkflowCopy } from "@/lib/b2b/agencyStatusText";
import { buildReportExportRows, EXPORT_HEADERS, exportReportsPDF, exportReportsToCSV } from "@/utils/b2bExport";
import { downloadXlsx } from "@/lib/xlsxExport";
import { logComplianceEvent, fetchComplianceLogs, downloadComplianceExport } from "@/lib/complianceAudit";
import EvidenceReportView from "./EvidenceReportView";
import { supabase } from "@/integrations/supabase/client";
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
  onRetryRecord?: (record: DocumentRecord) => Promise<void> | void;
  jobTitle?: string;
  orgName?: string;
}

type OrderKey = "newest" | "oldest" | "name";
type StatusFilter = "all" | "completed" | "pending" | "processing" | "failed";
type EvidenceFilter = "all" | RequirementStatus;

const EVIDENCE_TEXT: Record<RequirementStatus, string> = {
  evidence_found: "Evidence found in the document",
  partial_evidence: "Partial evidence in the document",
  no_evidence_found: "No evidence found in the document",
};

const STATUS_TEXT: Record<DocumentRecord["processing_status"], string> = {
  pending: "Waiting",
  processing: "Analyzing",
  completed: "Report ready",
  failed: "Analysis failed",
};

export default function DocumentReportList({ records, isLoading, onRefresh, onRetryRecord, jobTitle = "Position", orgName = "Organization" }: Props) {
  const { language } = useLanguage();
  const copy = getAgencyWorkflowCopy(language);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<OrderKey>("newest");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [evidence, setEvidence] = useState<EvidenceFilter>("all");
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [canDelete, setCanDelete] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const organizationId = records[0]?.organization_id ?? null;

  // Deleting is limited to the roles the database already allows. Anyone else does not see the button.
  useEffect(() => {
    let cancelled = false;
    setCanDelete(false);
    if (!organizationId) return;
    void canDeleteDocuments(organizationId).then((ok) => { if (!cancelled) setCanDelete(ok); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [organizationId]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const outcome = await deleteDocumentRecord(deleteTarget);
      // Only ids and outcome codes are logged: never names, e-mail addresses or document text.
      void logComplianceEvent({
        action: "delete_document",
        resource_type: "document_report",
        resource_id: deleteTarget.id,
        metadata: outcome.status === "deleted"
          ? { outcome: "deleted", original_file_removed: outcome.fileRemoved, file_already_missing: outcome.fileAlreadyMissing }
          : { outcome: "not_found" },
      });
      if (outcome.status === "not_found") {
        toast.info("This document was already deleted or is not available to you. The list was refreshed.");
      } else if (outcome.fileSkipped) {
        toast.warning("The report was deleted. Its file pointer was outside your organization's storage folder, so no file was touched. Contact support if a file remains.");
      } else {
        toast.success(outcome.fileRemoved ? "Document, original file and report deleted." : "Document report deleted.");
      }
      setDeleteTarget(null);
      setOpenId(null);
      onRefresh?.();
    } catch (err) {
      const code = err instanceof DocumentDeletionError ? err.code : "unknown";
      void logComplianceEvent({
        action: "delete_document_failed",
        resource_type: "document_report",
        resource_id: deleteTarget.id,
        metadata: { error_code: code, original_file_removed: err instanceof DocumentDeletionError ? err.fileRemoved : false },
      });
      toast.error(err instanceof DocumentDeletionError ? err.message : "The document could not be deleted. Try again.");
      // A half-finished deletion changed what the list should show.
      if (err instanceof DocumentDeletionError && err.fileRemoved) onRefresh?.();
    } finally {
      setDeleting(false);
    }
  };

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
    if (evidence !== "all") {
      result = result.filter((r) => {
        const report = getDocumentReport(r);
        return report ? reportHasRequirementStatus(report, evidence) : false;
      });
    }
    result.sort((a, b) => {
      if (order === "name") return a.candidate_name.localeCompare(b.candidate_name);
      const d = a.created_at.localeCompare(b.created_at);
      return order === "oldest" ? d : -d;
    });
    return result;
  }, [records, search, order, status, evidence]);

  const compared = compareIds
    .map((id) => records.find((record) => record.id === id))
    .filter((record): record is DocumentRecord => Boolean(record))
    .map((record) => ({ record, report: getDocumentReport(record) }))
    .filter((row) => row.report);
  const comparisonRows = compared.length === 2 && compared[0].report && compared[1].report
    ? compareEvidenceReports(compared[0].report, compared[1].report)
    : [];

  const toggleCompare = (id: string) => {
    setCompareIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 2) return [current[1], id];
      return [...current, id];
    });
  };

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

          <Select value={evidence} onValueChange={(v) => setEvidence(v as EvidenceFilter)}>
            <SelectTrigger className="h-9 w-56 border-slate-700 bg-slate-800 text-slate-300" aria-label="Document evidence">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-slate-700 bg-slate-800">
              <SelectItem value="all" className="text-slate-300">All report findings</SelectItem>
              <SelectItem value="evidence_found" className="text-slate-300">Evidence found</SelectItem>
              <SelectItem value="partial_evidence" className="text-slate-300">Partial evidence</SelectItem>
              <SelectItem value="no_evidence_found" className="text-slate-300">No evidence found</SelectItem>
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
            <>
            {comparisonRows.length > 0 && compared[0].report && compared[1].report && (
              <div className="border-b border-slate-800 p-4" data-testid="document-report-comparison">
                <p className="mb-2 text-sm text-slate-200">
                  Comparing document reports for {compared[0].record.candidate_name} and {compared[1].record.candidate_name}.
                  Each row shows what those documents state. This is not a ranking.
                </p>
                <ul className="space-y-2">
                  {comparisonRows.map((row) => (
                    <li key={row.requirement} className="rounded-lg border border-slate-800 p-3 text-xs text-slate-300">
                      <p className="font-medium text-slate-100">{row.requirement}</p>
                      <p>{compared[0].record.candidate_name}: {row.leftStatus === "not_in_report" ? "Not in this report" : EVIDENCE_TEXT[row.leftStatus]}</p>
                      {row.leftExcerpt && <p className="text-slate-500">{row.leftExcerpt}</p>}
                      <p>{compared[1].record.candidate_name}: {row.rightStatus === "not_in_report" ? "Not in this report" : EVIDENCE_TEXT[row.rightStatus]}</p>
                      {row.rightExcerpt && <p className="text-slate-500">{row.rightExcerpt}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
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
                      className="flex w-full flex-wrap sm:flex-nowrap items-center gap-3 p-3 text-left hover:bg-slate-800/40"
                    >
                      {open ? <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" /> : <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-slate-200">{record.candidate_name}</span>
                        <span className="block text-xs text-slate-500 truncate">
                          Uploaded {new Date(record.created_at).toLocaleDateString("en-GB")}
                          {report && report.skills.length > 0 && (
                            <> · {report.skills.slice(0, 4).map((s) => s.name).join(", ")}</>
                          )}
                        </span>
                      </span>
                      <span className="text-xs text-slate-400 shrink-0">{STATUS_TEXT[record.processing_status]}</span>
                    </button>
                    {open && (
                      <div className="border-t border-slate-800 bg-slate-950/40 p-4">
                        {record.processing_status === "failed" && (
                          <div className="space-y-2">
                            <p className="text-sm text-slate-400">
                              The analysis could not be completed for this document.
                              {record.error_message ? ` ${record.error_message.slice(0, 180)}` : ""}
                            </p>
                            {onRetryRecord && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={retryingId === record.id}
                                onClick={async () => {
                                  setRetryingId(record.id);
                                  try {
                                    await onRetryRecord(record);
                                  } finally {
                                    setRetryingId(null);
                                  }
                                }}
                                className="gap-1.5 border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                              >
                                <RefreshCw className={cn("h-3.5 w-3.5", retryingId === record.id && "animate-spin")} />
                                {retryingId === record.id ? copy.statusRetrying : "Retry analysis"}
                              </Button>
                            )}
                          </div>
                        )}
                        {record.processing_status === "completed" && report && (
                          <Button type="button" size="sm" variant="outline" className="mb-3 border-slate-700" onClick={() => toggleCompare(record.id)}>
                            {compareIds.includes(record.id) ? "Remove from comparison" : "Compare this document report"}
                          </Button>
                        )}
                        {record.processing_status === "completed" && record.ai_analysis?.extraction?.ocrUsed ? (
                          <p className="text-xs text-amber-200">
                            This document was read with OCR.
                            {record.ai_analysis.extraction.status === "low_confidence" || (record.ai_analysis.extraction.warnings || []).length
                              ? " Review the extracted text: OCR confidence was limited, so missing text is not treated as verified."
                              : " Review the extracted text before relying on it."}
                          </p>
                        ) : null}
                        {record.processing_status === "completed" && record.ai_analysis?.extraction?.ocrUsed ? (
                          <p className="text-xs text-amber-200">
                            This document was read with OCR.
                            {record.ai_analysis.extraction.status === "low_confidence" || (record.ai_analysis.extraction.warnings || []).length
                              ? " Review the extracted text: OCR confidence was limited, so missing text is not treated as verified."
                              : " Review the extracted text before relying on it."}
                          </p>
                        ) : null}
                        {record.processing_status === "completed" && report && <EvidenceReportView report={report} />}
                        {record.processing_status === "completed" && (
                          <ReviewerNotes recordId={record.id} />
                        )}
                        {record.processing_status === "completed" && !report && (
                          <p className="text-sm text-slate-400" data-testid="legacy-record-note">
                            This document was processed by an earlier version of the product. That version stored automated
                            output which is no longer shown as findings. Upload the document again to get a document report.
                          </p>
                        )}
                        {(record.processing_status === "pending" || record.processing_status === "processing") && (
                          <p className="text-sm text-slate-400">The report is not ready yet.</p>
                        )}
                        {canDelete && (record.processing_status === "completed" || record.processing_status === "failed") && (
                          <div className="mt-4 border-t border-slate-800 pt-3">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setDeleteTarget(record)}
                              className="gap-1.5 border-red-500/40 text-red-300 hover:bg-red-500/10 hover:text-red-200"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                              Delete document and report
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            </>
          )}
        </div>
      </div>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
        <AlertDialogContent className="border-slate-700 bg-slate-900 text-slate-200">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this document and its report?</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-400">
              This permanently deletes the original file stored for {deleteTarget?.candidate_name ?? "this document"} and
              its document report. It cannot be undone. Copies you already exported or shared outside Sovereign are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting} className="border-slate-700 bg-slate-800 text-slate-300">Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => { e.preventDefault(); void confirmDelete(); }}
              className="bg-red-600 text-white hover:bg-red-500"
            >
              {deleting ? "Deleting..." : "Delete permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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

function ReviewerNotes({ recordId }: { recordId: string }) {
  const storageKey = `sovereign_b2b_review_${recordId}`;
  const [notes, setNotes] = useState(() => {
    try { return localStorage.getItem(storageKey) || ""; } catch { return ""; }
  });
  const [status, setStatus] = useState("unreviewed");
  const [savedWhere, setSavedWhere] = useState("Notes stay on this device until the reviewer fields are available in the database.");

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("candidate_evaluations")
      .select("reviewer_notes, review_status")
      .eq("id", recordId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        const row = data as { reviewer_notes?: string | null; review_status?: string | null };
        if (row.reviewer_notes) setNotes(row.reviewer_notes);
        if (row.review_status) setStatus(row.review_status);
        setSavedWhere("Loaded from this organization document. This is a human review note, not a hiring decision.");
      });
    return () => { cancelled = true; };
  }, [recordId]);

  const save = async () => {
    try { localStorage.setItem(storageKey, notes); } catch { /* storage unavailable */ }
    const { error } = await supabase
      .from("candidate_evaluations")
      .update({ reviewer_notes: notes, review_status: status } as never)
      .eq("id", recordId);
    setSavedWhere(error
      ? "Saved on this device. The shared reviewer fields are not on the live database yet."
      : "Saved for this organization document. This is a human review note, not a hiring decision.");
  };

  return (
    <div className="mt-4 space-y-2 border-t border-slate-800 pt-3">
      <p className="text-xs font-medium text-slate-300">Human review</p>
      <select
        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
        value={status}
        onChange={(event) => setStatus(event.target.value)}
      >
        <option value="unreviewed">Unreviewed</option>
        <option value="needs_review">Needs manual review</option>
        <option value="reviewed">Reviewed</option>
      </select>
      <textarea
        className="min-h-[72px] w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        placeholder="Reviewer notes about the document evidence. Do not enter a hiring decision here."
      />
      <Button type="button" size="sm" variant="outline" onClick={() => void save()}>Save review notes</Button>
      <p className="text-[11px] text-slate-500">{savedWhere}</p>
    </div>
  );
}
