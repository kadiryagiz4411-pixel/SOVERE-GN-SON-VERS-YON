import { useState, useEffect, useMemo } from "react";
import { useHardLoadingTimeout } from "@/hooks/useHardLoadingTimeout";
import { useNavigate } from "react-router-dom";
import { Search, Loader2, Database, ArrowLeft, FileText, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchDocumentLibrary, libraryStats, searchDocuments,
} from "@/services/b2b/documentSearch";
import { getDocumentReport, type DocumentRecord } from "@/services/b2bEvaluationEngine";
import EvidenceReportView from "@/components/b2b/EvidenceReportView";
import { FeatureGate } from "@/components/entitlements/FeatureGate";
import { toast } from "sonner";
import { resolveOrgProfile, SUPERADMIN_ORG } from "@/lib/superadminOrg";
import { isSuperAdminUser } from "@/lib/superadmin";
import { useSession } from "@/contexts/SessionContext";

/**
 * Document library: a literal text search over the document reports your organization already has.
 * Results are listed in upload order with the text that matched. Nothing is ranked, scored or compared.
 */
export default function TalentPool() {
  const navigate = useNavigate();
  const { hasB2BAccess } = useSession();

  const [orgId, setOrgId] = useState<string | null>(null);
  const [orgName, setOrgName] = useState("Organization");
  const [isLoadingOrg, setIsLoadingOrg] = useState(true);
  useHardLoadingTimeout(setIsLoadingOrg);

  const [records, setRecords] = useState<DocumentRecord[]>([]);
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    void loadOrg();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadOrg = async () => {
    setIsLoadingOrg(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { navigate("/auth"); return; }

      const { data: rawProfile } = await supabase
        .from("profiles")
        .select("org_id, org_role, plan_type")
        .eq("user_id", user.id)
        .maybeSingle();

      const profile = resolveOrgProfile(rawProfile, user.email);
      const adminUnlock = profile.isSuperAdmin || isSuperAdminUser(user);
      const planBlob = String(profile.plan_type || "").toLowerCase();
      const enterprisePlan = planBlob.includes("enterprise") || planBlob.includes("agency") || planBlob.includes("b2b");

      if (!adminUnlock) {
        if (!profile.org_id && !hasB2BAccess && !enterprisePlan) { navigate("/b2b"); return; }
        if (profile.plan_type && !enterprisePlan && !hasB2BAccess) { navigate("/b2b"); return; }
      }

      let effectiveOrgId = profile.org_id ?? SUPERADMIN_ORG.id;
      // Only the owner sentinel may look up a real organization row. A B2B user without org_id
      // must not load the first organization the client happens to see.
      if (profile.isSuperAdmin && effectiveOrgId === SUPERADMIN_ORG.id) {
        const { data: firstOrg } = await supabase.from("organizations").select("id, name").limit(1).maybeSingle();
        if (firstOrg) {
          effectiveOrgId = (firstOrg as { id: string }).id;
          setOrgName((firstOrg as { name: string }).name);
        } else {
          setOrgName(SUPERADMIN_ORG.name);
        }
      } else if (!profile.org_id) {
        navigate("/b2b");
        return;
      }
      setOrgId(effectiveOrgId);

      if (!profile.isSuperAdmin || effectiveOrgId !== SUPERADMIN_ORG.id) {
        const { data: org } = await supabase.from("organizations").select("name").eq("id", effectiveOrgId).maybeSingle();
        if (org) setOrgName((org as { name: string }).name);
      }

      setRecords(await fetchDocumentLibrary(effectiveOrgId));
    } catch {
      toast.error("Failed to load the document library");
    } finally {
      setIsLoadingOrg(false);
    }
  };

  const stats = useMemo(() => libraryStats(records), [records]);
  const hits = useMemo(() => (submitted.trim().length >= 2 ? searchDocuments(records, submitted) : []), [records, submitted]);

  if (isLoadingOrg) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 animate-spin text-violet-400 mx-auto" />
          <p className="text-slate-400 mt-3">Loading document library...</p>
        </div>
      </div>
    );
  }

  const pageContent = (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <div className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-30">
        <div className="max-w-screen-xl mx-auto px-4 py-3 flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigate("/b2b")} className="text-slate-400 hover:text-slate-200 gap-1.5 h-8">
            <ArrowLeft className="w-4 h-4" />
            Dashboard
          </Button>
          <div className="w-px h-5 bg-slate-700" />
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
              <Database className="w-3.5 h-3.5 text-violet-400" />
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-200">Document Library</span>
              <p className="text-xs text-slate-500">{orgName}</p>
            </div>
          </div>
          <div className="ml-auto hidden md:block text-right text-xs text-slate-500">
            {stats.totalDocuments} documents · {stats.withReport} with a document report
          </div>
        </div>
      </div>

      <div className="flex-1 max-w-screen-xl mx-auto w-full px-4 py-6 space-y-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <h1 className="text-xl font-bold text-slate-100 mb-1">Search document reports</h1>
          <p className="text-sm text-slate-400 mb-4">
            Type a word or phrase (for example a tool, a certification or an employer). You get the documents whose report contains it, with the matching text.
            Results are listed by upload date. They are not ranked, scored or compared.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); setSubmitted(query); setOpenId(null); }}
          >
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. PostgreSQL, AWS certified, Kubernetes"
                aria-label="Search document reports"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-12 pr-4 py-3 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>
            <Button type="submit" disabled={query.trim().length < 2 || !orgId} className="bg-violet-600 hover:bg-violet-500 text-white">
              Search
            </Button>
          </form>
          {stats.withoutReport > 0 && (
            <p className="mt-3 text-xs text-slate-500">
              {stats.withoutReport} older document{stats.withoutReport === 1 ? "" : "s"} were processed by an earlier version of the product and have no document report, so they are not searched.
            </p>
          )}
        </div>

        {submitted.trim().length >= 2 && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl">
            <p className="px-4 py-3 text-sm text-slate-400 border-b border-slate-800">
              {hits.length} document{hits.length === 1 ? "" : "s"} mention “{submitted.trim()}”
            </p>
            <ul className="divide-y divide-slate-800">
              {hits.map(({ record, excerpts }) => {
                const open = openId === record.id;
                const report = getDocumentReport(record);
                return (
                  <li key={record.id}>
                    <button
                      type="button"
                      onClick={() => setOpenId(open ? null : record.id)}
                      aria-expanded={open}
                      className="flex w-full items-start gap-3 p-4 text-left hover:bg-slate-800/40"
                    >
                      {open ? <ChevronDown className="mt-0.5 h-4 w-4 text-slate-500" /> : <ChevronRight className="mt-0.5 h-4 w-4 text-slate-500" />}
                      <FileText className="mt-0.5 h-4 w-4 text-slate-500" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-slate-200 truncate">{record.candidate_name}</span>
                        {excerpts.map((x, i) => (
                          <span key={i} className="mt-1 block border-l-2 border-slate-600 pl-3 text-xs italic text-slate-400">“{x}”</span>
                        ))}
                      </span>
                      <span className="text-xs text-slate-500">{new Date(record.created_at).toLocaleDateString("en-GB")}</span>
                    </button>
                    {open && report && (
                      <div className="border-t border-slate-800 bg-slate-950/40 p-4">
                        <EvidenceReportView report={report} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <FeatureGate featureKey="TALENT_POOL_VECTOR_SEARCH">
      {pageContent}
    </FeatureGate>
  );
}
