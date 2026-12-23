import { CheckCircle2, CircleDashed, HelpCircle, Info, MinusCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { EvidenceReport, RequirementStatus } from "@/lib/b2b/evidenceReport";

/**
 * Neutral document report. It shows what the uploaded document states and where, next to the job requirements
 * the customer wrote. There is no overall figure, no category and no recommendation anywhere in this view.
 */

const STATUS_LABEL: Record<RequirementStatus, string> = {
  evidence_found: "Evidence found in document",
  partial_evidence: "Partly mentioned in document",
  no_evidence_found: "No mention found in extracted text",
};

// Neutral styling on purpose: "not found" is not shown as a warning colour.
const STATUS_STYLE: Record<RequirementStatus, string> = {
  evidence_found: "border-slate-600 bg-slate-800/70 text-slate-200",
  partial_evidence: "border-slate-600 bg-slate-800/70 text-slate-200",
  no_evidence_found: "border-slate-700 bg-slate-900/60 text-slate-400",
};

function StatusIcon({ status }: { status: RequirementStatus }) {
  if (status === "evidence_found") return <CheckCircle2 className="h-4 w-4 text-slate-300" aria-hidden />;
  if (status === "partial_evidence") return <MinusCircle className="h-4 w-4 text-slate-300" aria-hidden />;
  return <CircleDashed className="h-4 w-4 text-slate-500" aria-hidden />;
}

function Excerpt({ text }: { text: string }) {
  return (
    <blockquote className="mt-1 border-l-2 border-slate-600 pl-3 text-xs italic text-slate-400">
      “{text}”
    </blockquote>
  );
}

function Section({ title, children, count }: { title: string; children: React.ReactNode; count?: number }) {
  return (
    <section className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {title}{typeof count === "number" ? ` (${count})` : ""}
      </h4>
      {children}
    </section>
  );
}

export default function EvidenceReportView({ report }: { report: EvidenceReport }) {
  return (
    <div className="space-y-5" data-testid="evidence-report">
      <div className="flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-800/40 p-3 text-xs text-slate-400">
        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-slate-500" aria-hidden />
        <p>{report.notice}</p>
      </div>

      <p className="text-xs text-slate-500">
        {report.source === "ai_extraction"
          ? "Extracted by AI from the document text. Every excerpt below was checked against the document."
          : "Text search only: this report was built by searching the document text. No AI extraction was used."}
        {" "}Information explicitly present in the source is shown with an excerpt. Summaries restate that text. A missing mention means the extracted text did not show it. It is not a finding about the person. Information that cannot be verified from the document is listed as missing or unclear.
      </p>

      {report.requirements.length > 0 && (
        <Section title="Job requirements and where the document mentions them" count={report.requirements.length}>
          <ul className="space-y-2">
            {report.requirements.map((r) => (
              <li key={r.requirement} className={cn("rounded-lg border p-3", STATUS_STYLE[r.status])}>
                <div className="flex items-start gap-2">
                  <StatusIcon status={r.status} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{r.requirement}</p>
                    <p className="text-xs text-slate-500">{STATUS_LABEL[r.status]}</p>
                  </div>
                </div>
                {r.evidence.map((e, i) => (
                  <div key={i} className="mt-2 text-xs text-slate-300">
                    <p>{e.statement}</p>
                    <Excerpt text={e.excerpt} />
                  </div>
                ))}
                {r.status === "no_evidence_found" && <p className="mt-2 text-xs text-slate-500">{r.note}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Skills stated in the document" count={report.skills.length}>
        {report.skills.length === 0 ? (
          <p className="text-xs text-slate-500">No skills were extracted from this document.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {report.skills.map((s) => (
              <li
                key={s.name}
                title={s.excerpt}
                className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-slate-300"
              >
                {s.name}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Experience as stated" count={report.experience.length}>
        {report.experience.length === 0 ? (
          <p className="text-xs text-slate-500">No employment history was extracted from this document.</p>
        ) : (
          <ul className="space-y-2">
            {report.experience.map((w, i) => (
              <li key={i} className="rounded-lg border border-slate-700 bg-slate-800/40 p-3 text-sm text-slate-300">
                <p className="font-medium">{[w.role, w.organization].filter(Boolean).join(" · ") || "Entry"}</p>
                {w.period && <p className="text-xs text-slate-500">{w.period}</p>}
                {w.excerpt && <Excerpt text={w.excerpt} />}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Qualifications and certifications as stated" count={report.qualifications.length}>
        {report.qualifications.length === 0 ? (
          <p className="text-xs text-slate-500">None were extracted from this document.</p>
        ) : (
          <ul className="space-y-2">
            {report.qualifications.map((q, i) => (
              <li key={i} className="text-sm text-slate-300">
                {q.item}
                {q.excerpt && <Excerpt text={q.excerpt} />}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {report.ambiguities.length > 0 && (
        <Section title="Missing or unclear in the document" count={report.ambiguities.length}>
          <ul className="space-y-1.5">
            {report.ambiguities.map((a, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-slate-400">
                <HelpCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-slate-500" aria-hidden />
                {a}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
