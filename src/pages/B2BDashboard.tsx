import { useState, useEffect, useCallback } from "react";
import { useHardLoadingTimeout } from "@/hooks/useHardLoadingTimeout";
import { useNavigate } from "react-router-dom";
import {
  Building2, Upload, BarChart3, Users, Briefcase,
  Zap, Crown, Loader2, Database, Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import {
  JobPosting,
  DocumentRecord,
  downloadOrgCvText,
  fetchJobPostings,
  fetchDocumentRecords,
  getDocumentReport,
  resetEvaluationRecordForRetry,
  triggerAIEvaluation,
} from "@/services/b2bEvaluationEngine";
import BulkCVUploader from "@/components/b2b/BulkCVUploader";
import DocumentReportList from "@/components/b2b/DocumentReportList";
import JobPostingManager from "@/components/b2b/JobPostingManager";
import AgencyJobUrlWorkspace from "@/components/b2b/AgencyJobUrlWorkspace";
import { buildAgencyRequirementList } from "@/lib/b2b/agencyJobUrl";
import { reconstructFactualTextFromReport } from "@/lib/b2b/agencyBulkProcessor";
import { MAX_BULK_UPLOAD_FILES, BULK_ANALYSES_PER_MINUTE } from "@/config/b2bLimits";
import { FeatureGate } from "@/components/entitlements/FeatureGate";
import { toast } from "sonner";
import { resolveOrgProfile, SUPERADMIN_ORG, isSuperadminEmail } from "@/lib/superadminOrg";
import { isSuperAdminUser } from "@/lib/superadmin";
import { fetchProfileByAuthId } from "@/lib/profileQuery";
import { useSession } from "@/contexts/SessionContext";
import { OrganizationConnect } from "@/components/b2b/OrganizationConnect";
import { SharedBatchResults } from "@/components/b2b/SharedBatchResults";
import { computeBatchInsights } from "@/lib/b2b/batchInsights";
import { trackEvent } from "@/lib/analytics";

interface OrgInfo {
  id: string;
  name: string;
  subscription_tier: string;
  max_seats: number;
  used_seats: number;
  cv_evaluations_used: number;
  cv_evaluations_limit: number;
}

type Tab = "documents" | "upload" | "overview" | "shared";

export default function B2BDashboard() {
  const navigate = useNavigate();
  // hasB2BAccess covers active trial, paid B2B, and superadmin via SessionContext.
  // We use it to fall back to the sentinel org when the DB has no org row yet.
  const { hasB2BAccess } = useSession();
  const [org, setOrg] = useState<OrgInfo | null>(null);
  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [candidates, setCandidates] = useState<DocumentRecord[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("documents");
  const [isLoadingOrg, setIsLoadingOrg] = useState(true);
  const [needsOrg, setNeedsOrg] = useState(false);
  const [orgLoadFailed, setOrgLoadFailed] = useState(false);
  const [connectUserId, setConnectUserId] = useState('');
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);
  useHardLoadingTimeout(setIsLoadingOrg);
  const [userRole, setUserRole] = useState<string>("recruiter");

  // Load org and user info
  useEffect(() => {
    loadOrgData();
  }, []);

  // Load candidates when job selection changes
  useEffect(() => {
    if (selectedJobId) {
      loadCandidates(selectedJobId);
    } else {
      setCandidates([]);
    }
  }, [selectedJobId]);

  const loadOrgData = async () => {
    setIsLoadingOrg(true);
    setNeedsOrg(false);
    setOrgLoadFailed(false);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { navigate("/auth"); return; }

      const { data: rawProfile } = await fetchProfileByAuthId<{
        org_id?: string | null;
        org_role?: string | null;
        plan_type?: string | null;
        is_admin?: boolean | null;
        role?: string | null;
      }>(user.id, '*');

      const profile = resolveOrgProfile(rawProfile, user.email);
      const adminUnlock = profile.isSuperAdmin
        || isSuperAdminUser(user)
        || isSuperadminEmail(user.email)
        || rawProfile?.is_admin === true;
      const planBlob = String(profile.plan_type || rawProfile?.plan_type || '').toLowerCase();
      const enterprisePlan = planBlob.includes('enterprise')
        || planBlob.includes('agency')
        || planBlob.includes('b2b');

      if (!adminUnlock) {
        const sessionHasB2BAccess = hasB2BAccess;
        if (!profile.org_id && !sessionHasB2BAccess && !enterprisePlan) {
          toast.error("This dashboard requires a B2B / Enterprise subscription.");
          navigate("/dashboard");
          return;
        }
        if (profile.plan_type && !enterprisePlan && !sessionHasB2BAccess) {
          toast.error("This dashboard requires an Enterprise B2B subscription.");
          navigate("/dashboard");
          return;
        }
      }

      setUserRole(profile.org_role ?? "recruiter");

      // ── Load org details ─────────────────────────────────────────────────────
      // Sentinel path: the owner account with no real organization.
      // The placeholder organization is for the owner account only. A paying B2B user without an organization
      // gets the connect screen instead of invented seat and usage numbers.
      const useSentinel = profile.org_id === SUPERADMIN_ORG.id ||
        (!profile.org_id && adminUnlock);
      if (!profile.org_id && !adminUnlock) {
        setNeedsOrg(true);
        setConnectUserId(user.id);
        return;
      }

      if (useSentinel) {
        setOrg({
          id: SUPERADMIN_ORG.id,
          name: SUPERADMIN_ORG.name,
          subscription_tier: SUPERADMIN_ORG.subscription_tier,
          max_seats: SUPERADMIN_ORG.max_seats,
          used_seats: SUPERADMIN_ORG.used_seats,
          cv_evaluations_used: SUPERADMIN_ORG.cv_evaluations_used,
          cv_evaluations_limit: SUPERADMIN_ORG.cv_evaluations_limit,
        });
        // Still attempt to load real job postings if any org rows exist.
        try {
          const { data: firstOrg } = await supabase.from("organizations").select("id").limit(1).maybeSingle();
          const realOrgId = (firstOrg as { id?: string } | null)?.id;
          if (realOrgId) {
            const jobList = await fetchJobPostings(realOrgId);
            setJobs(jobList);
            if (jobList.length > 0) setSelectedJobId(jobList[0].id);
          }
        } catch { /* no real org yet. sentinel state is fine */ }
        return;
      }

      const { data: orgData, error: orgError } = await supabase
        .from("organizations")
        .select("id, name, plan_type, max_seats, used_seats, cv_evaluations_used, cv_evaluations_limit, subscription_tier")
        .eq("id", profile.org_id!)
        .single();

      if (orgError || !orgData) throw orgError ?? new Error("Org not found");

      setOrg({
        id: orgData.id,
        name: orgData.name,
        subscription_tier: (orgData as any).subscription_tier ?? "enterprise_b2b",
        max_seats: orgData.max_seats,
        used_seats: orgData.used_seats,
        cv_evaluations_used: (orgData as any).cv_evaluations_used ?? 0,
        cv_evaluations_limit: (orgData as any).cv_evaluations_limit ?? 500,
      });

      // Load jobs
      const jobList = await fetchJobPostings(profile.org_id!);
      setJobs(jobList);
      if (jobList.length > 0) setSelectedJobId(jobList[0].id);

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[SOVEREIGN_ERR] B2BDashboard.loadOrgData:', msg);
      setOrgLoadFailed(true);
      toast.error("Failed to load organization data");
    } finally {
      setIsLoadingOrg(false);
    }
  };

  const loadCandidates = useCallback(async (jobId: string) => {
    setIsLoadingCandidates(true);
    try {
      const data = await fetchDocumentRecords(jobId);
      setCandidates(data);
    } catch (err) {
      toast.error("Failed to load documents");
    } finally {
      setIsLoadingCandidates(false);
    }
  }, []);

  const handleJobCreated = (job: JobPosting) => {
    setJobs(prev => [job, ...prev]);
    setSelectedJobId(job.id);
    setActiveTab("upload");
  };

  const handleJobUrlSaved = (job: JobPosting, isNew: boolean) => {
    setJobs(prev => (isNew ? [job, ...prev.filter(j => j.id !== job.id)] : prev.map(j => (j.id === job.id ? job : j))));
    setSelectedJobId(job.id);
    toast.success(isNew ? `Job "${job.title}" ready for CV analysis.` : `Requirements updated for "${job.title}".`);
  };

  const handleRetryDocument = useCallback(async (record: DocumentRecord) => {
    if (!org) return;
    const job = jobs.find((j) => j.id === record.job_posting_id) ?? jobs.find((j) => j.id === selectedJobId);
    if (!job) return;
    try {
      await resetEvaluationRecordForRetry(record.id, org.id);
      let cvText = "";
      if (record.cv_storage_path) {
        cvText = await downloadOrgCvText(record.cv_storage_path, org.id);
      }
      if (cvText.trim().length < 20) {
        const prevReport = getDocumentReport(record);
        if (prevReport) cvText = reconstructFactualTextFromReport(prevReport);
      }
      if (cvText.trim().length < 20) {
        await supabase
          .from("candidate_evaluations")
          .update({ processing_status: record.processing_status === "completed" ? "completed" : "failed" })
          .eq("id", record.id)
          .eq("organization_id", org.id);
        toast.error("Original CV file is unavailable to retry. Re-upload the document.");
        await loadCandidates(job.id);
        return;
      }
      await triggerAIEvaluation({
        evaluationId: record.id,
        cvText,
        jobPosting: job,
        requirements: buildAgencyRequirementList(job),
        orgId: org.id,
      });
      toast.success("Document report refreshed.");
      await loadCandidates(job.id);
    } catch (err) {
      await supabase
        .from("candidate_evaluations")
        .update({ processing_status: record.processing_status === "completed" ? "completed" : "failed" })
        .eq("id", record.id)
        .eq("organization_id", org.id);
      toast.error(err instanceof Error ? err.message : "Retry failed.");
      await loadCandidates(job.id);
    }
  }, [jobs, loadCandidates, org, selectedJobId]);

  const handleUploadComplete = () => {
    if (selectedJobId) loadCandidates(selectedJobId);
    setActiveTab("documents");
    toast.success("Document analysis complete. Review each report.");
  };

  const selectedJob = jobs.find(j => j.id === selectedJobId);

  if (isLoadingOrg) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 animate-spin text-violet-400 mx-auto" />
          <p className="text-slate-400 mt-3">Loading B2B Dashboard...</p>
        </div>
      </div>
    );
  }

  if (needsOrg) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100" data-testid="b2b-needs-org">
        <OrganizationConnect
          userId={connectUserId}
          canCreate={hasB2BAccess}
          onConnected={() => void loadOrgData()}
          onUpgrade={() => navigate('/settings/billing')}
          onBack={() => navigate('/dashboard')}
        />
      </div>
    );
  }

  if (!org) {
    // Never a blank page: say what happened and let the user retry.
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center" data-testid="b2b-load-error">
        <div className="text-center space-y-3">
          <p className="text-slate-300">{orgLoadFailed ? 'The organization could not be loaded.' : 'No organization is available.'}</p>
          <button type="button" className="rounded-md border border-slate-600 px-4 py-2 text-sm text-slate-200" onClick={() => void loadOrgData()}>Try again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Nav */}
      <div className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-30">
        <div className="max-w-screen-2xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
              <Building2 className="w-4 h-4 text-violet-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold text-slate-200">{org.name}</h1>
                <Badge className="bg-violet-600/20 text-violet-300 border-violet-500/30 text-xs px-2 py-0">
                  <Crown className="w-2.5 h-2.5 mr-1" />
                  Enterprise B2B
                </Badge>
              </div>
              <p className="text-xs text-slate-500">Team Document Evidence Analysis (AI-assisted)</p>
            </div>
          </div>

          {/* Usage indicators + credits */}
          <div className="hidden md:flex items-center gap-4">
            <UsageMeter
              label="Seats"
              used={org.used_seats}
              limit={org.max_seats}
              pct={Math.min(100, (org.used_seats / org.max_seats) * 100)}
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/b2b/talent-pool")}
              className="text-slate-400 hover:text-violet-400 gap-1.5 hidden sm:flex"
            >
              <Database className="w-4 h-4" />
              Document Library
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/organization")}
              className="text-slate-400 hover:text-slate-200 gap-1.5"
            >
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">Settings</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/dashboard")}
              className="text-slate-400 hover:text-slate-200"
            >
              ← Back
            </Button>
          </div>
        </div>
      </div>

      {/* Main Layout */}
      <div className="max-w-screen-2xl mx-auto px-4 py-6 flex flex-col lg:flex-row gap-5 lg:h-[calc(100vh-65px)]">
        {/* Left sidebar. Job Postings */}
        <div className="w-full lg:w-72 flex-shrink-0 bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col overflow-hidden max-h-72 lg:max-h-none">
          <JobPostingManager
            orgId={org.id}
            jobs={jobs}
            selectedJobId={selectedJobId}
            onSelectJob={id => { setSelectedJobId(id); setActiveTab("documents"); }}
            onJobCreated={handleJobCreated}
          />
        </div>

        {/* Main content */}
        <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-hidden">
          {/* Native Job URL -> Bulk CV Intelligence Workspace */}
          <AgencyJobUrlWorkspace
            orgId={org.id}
            activeJob={selectedJob ?? null}
            onJobSaved={handleJobUrlSaved}
            onDocumentsUpdated={(jobId) => {
              setSelectedJobId(jobId);
              setActiveTab("documents");
              void loadCandidates(jobId);
            }}
          />

          {/* Selected job header */}
          {selectedJob ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl px-5 py-4">
              <div className="flex items-center justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Briefcase className="w-4 h-4 text-violet-400 flex-shrink-0" />
                    <h2 className="text-base font-semibold text-slate-100 truncate">{selectedJob.title}</h2>
                    <Badge className="text-xs bg-slate-800 text-slate-400 border-slate-700 capitalize">
                      {selectedJob.seniority_level}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                    <span className="text-xs text-slate-500">
                      {selectedJob.required_skills.length} required skills
                    </span>
                    <span className="text-slate-700">·</span>
                    <span className="text-xs text-slate-500">
                      {candidates.filter(c => c.processing_status === "completed").length} analyzed
                    </span>
                    <span className="text-slate-700">·</span>
                    <span className="text-xs text-slate-500">
                      {candidates.filter(c => c.processing_status === "processing").length} processing
                    </span>
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={() => setActiveTab("upload")}
                  className="bg-violet-600 hover:bg-violet-500 text-white gap-2 flex-shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  Upload CVs
                </Button>
              </div>

              {/* Skill tags */}
              <div className="flex flex-wrap gap-1.5 mt-3">
                {selectedJob.required_skills.slice(0, 8).map(skill => (
                  <span key={skill} className="text-xs px-2 py-0.5 rounded-full bg-violet-600/10 text-violet-400 border border-violet-500/20">
                    {skill}
                  </span>
                ))}
                {selectedJob.required_skills.length > 8 && (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-500">
                    +{selectedJob.required_skills.length - 8} more
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl px-5 py-6 flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-800 flex items-center justify-center flex-shrink-0">
                <Briefcase className="w-6 h-6 text-slate-600" />
              </div>
              <div>
                <p className="text-slate-300 font-medium">No job posting selected</p>
                <p className="text-slate-500 text-sm">Create or select a job posting to start analyzing CVs</p>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div className="flex-1 bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
            <Tabs value={activeTab} onValueChange={v => setActiveTab(v as Tab)} className="flex flex-col h-full">
              <div className="border-b border-slate-800 px-4 pt-1">
                <TabsList className="bg-transparent h-10 gap-0 p-0">
                  <TabsTrigger
                    value="documents"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-violet-500 data-[state=active]:text-violet-400 data-[state=active]:bg-transparent rounded-none h-10 text-slate-400 text-sm px-4"
                  >
                    <Users className="w-3.5 h-3.5 mr-1.5" />
                    Document reports
                    {candidates.filter(c => c.processing_status === "completed").length > 0 && (
                      <Badge className="ml-2 bg-violet-600/20 text-violet-400 text-xs px-1.5 py-0">
                        {candidates.filter(c => c.processing_status === "completed").length}
                      </Badge>
                    )}
                  </TabsTrigger>
                  <TabsTrigger
                    value="upload"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-violet-500 data-[state=active]:text-violet-400 data-[state=active]:bg-transparent rounded-none h-10 text-slate-400 text-sm px-4"
                    disabled={!selectedJob}
                  >
                    <Upload className="w-3.5 h-3.5 mr-1.5" />
                    Bulk Upload
                  </TabsTrigger>
                  <TabsTrigger
                    value="overview"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-violet-500 data-[state=active]:text-violet-400 data-[state=active]:bg-transparent rounded-none h-10 text-slate-400 text-sm px-4"
                    disabled={candidates.length === 0}
                  >
                    <BarChart3 className="w-3.5 h-3.5 mr-1.5" />
                    Batch overview
                  </TabsTrigger>
                  <TabsTrigger
                    value="shared"
                    className="data-[state=active]:border-b-2 data-[state=active]:border-violet-500 data-[state=active]:text-violet-400 data-[state=active]:bg-transparent rounded-none h-10 text-slate-400 text-sm px-4"
                  >
                    <Users className="w-3.5 h-3.5 mr-1.5" />
                    Team batches
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="documents" className="flex-1 p-4 m-0 overflow-hidden">
                {!selectedJob ? (
                  <EmptyState
                    icon={<Users className="w-10 h-10 text-slate-700" />}
                    title="Select a job posting"
                    description="Choose a job from the left panel to view the document reports of its uploads."
                  />
                ) : (
                  <DocumentReportList
                    records={candidates}
                    isLoading={isLoadingCandidates}
                    onRefresh={() => loadCandidates(selectedJobId!)}
                    onRetryRecord={handleRetryDocument}
                    jobTitle={selectedJob?.title}
                    orgName={org.name}
                  />
                )}
              </TabsContent>

              <TabsContent value="upload" className="flex-1 p-5 m-0 overflow-y-auto">
                <FeatureGate featureKey="BULK_CV_PARSER">
                {selectedJob && (
                  <div className="max-w-2xl">
                    <div className="mb-5">
                      <h3 className="text-base font-semibold text-slate-200 flex items-center gap-2">
                        <Zap className="w-4 h-4 text-violet-400" />
                        Bulk CV Upload
                      </h3>
                      <p className="text-sm text-slate-500 mt-1">
                        Upload PDF, DOCX or TXT CVs. Each file gets a document report against the requirements of
                        <span className="text-violet-400 font-medium"> {selectedJob.title}</span> .
                      </p>
                    </div>

                    <p className="mb-4 text-xs text-slate-500">
                      Limits that apply: up to {MAX_BULK_UPLOAD_FILES.toLocaleString("en-US")} files per upload, {BULK_ANALYSES_PER_MINUTE} analyses
                      per minute per user. Document analysis here does not use your subscription credits.
                    </p>

                    <BulkCVUploader
                      jobPosting={selectedJob}
                      orgId={org.id}
                      onComplete={handleUploadComplete}
                    />
                  </div>
                )}
                </FeatureGate>
              </TabsContent>

              <TabsContent value="overview" className="flex-1 p-5 m-0 overflow-y-auto">
                <BatchOverviewPanel records={candidates} jobTitle={selectedJob?.title} />
              </TabsContent>

              <TabsContent value="shared" className="flex-1 p-5 m-0 overflow-y-auto">
                <SharedBatchResults />
              </TabsContent>

            </Tabs>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Batch overview ──────────────────────────────────────────────────────────
// Counts of documents and processing states only. There is no score, rank, category or per-person total here.

function BatchOverviewPanel({ records, jobTitle }: { records: DocumentRecord[]; jobTitle?: string }) {
  const completed = records.filter(c => c.processing_status === "completed");
  const insights = computeBatchInsights(records.map((record) => ({
    processingStatus: record.processing_status,
    report: getDocumentReport(record),
  })));
  useEffect(() => {
    if (insights.processed > 0) trackEvent("b2b_batch_report_viewed", { processed: insights.processed });
  }, [insights.processed]);
  if (records.length === 0) {
    return (
      <EmptyState
        icon={<BarChart3 className="w-10 h-10 text-slate-700" />}
        title="No documents yet"
        description="Upload CVs to see the batch overview."
      />
    );
  }

  const withReport = completed.filter(c => getDocumentReport(c) !== null).length;
  const stats = [
    { label: "Documents", value: records.length },
    { label: "Reports ready", value: completed.length },
    { label: "Waiting or analyzing", value: records.filter(c => c.processing_status === "pending" || c.processing_status === "processing").length },
    { label: "Failed", value: records.filter(c => c.processing_status === "failed").length },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h3 className="text-base font-semibold text-slate-200">Batch overview</h3>
        {jobTitle && <p className="text-sm text-slate-500">{jobTitle} · {completed.length} document reports</p>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {stats.map(k => (
          <div key={k.label} className="bg-slate-800/60 border border-slate-700 rounded-xl p-4 text-center">
            <p className="text-xs text-slate-500 mb-1">{k.label}</p>
            <p className="text-2xl font-black text-slate-200">{k.value}</p>
          </div>
        ))}
      </div>

      {insights.processed > 0 && (
        <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-slate-300">Batch document insights</h4>
          <p className="text-xs text-slate-400">{insights.summary}</p>
          <p className="text-xs text-slate-500">Coverage: {insights.coverage}. Failed documents are excluded from skill and requirement counts.</p>
          {insights.missingRequirements.length > 0 && (
            <p className="text-xs text-slate-500">
              Most frequently not found in submitted documents: {insights.missingRequirements.map((item) => `${item.name} (${item.count} of ${insights.processed})`).join(", ")}.
              “Not found” means the document did not establish the item.
            </p>
          )}
          <p className="text-xs text-slate-500">
            {insights.manualReview} of {insights.processed} successfully processed document{insights.processed === 1 ? "" : "s"} need a human look because some requirements were partial, missing, or unclear. This is not a ranking.
          </p>
        </div>
      )}
      {insights.processed > 0 && (
        <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-4 space-y-3" data-testid="evidence-matrix">
          <h4 className="text-sm font-medium text-slate-300">Requirement evidence matrix</h4>
          <p className="text-xs text-slate-500">Each row is a document. Status describes the submitted document, not the person. Documents stay in upload order.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead>
                <tr>
                  <th className="py-1 pr-3 font-medium">Document</th>
                  <th className="py-1 pr-3 font-medium">Requirement</th>
                  <th className="py-1 pr-3 font-medium">Status</th>
                  <th className="py-1 font-medium">Excerpt</th>
                </tr>
              </thead>
              <tbody>
                {records.filter((record) => record.processing_status === "completed").flatMap((record) => {
                  const report = getDocumentReport(record);
                  if (!report) return [];
                  return report.requirements.map((item) => (
                    <tr key={`${record.id}-${item.requirement}`} className="border-t border-slate-700/70 align-top">
                      <td className="py-2 pr-3">{report.documentLabel}</td>
                      <td className="py-2 pr-3">{item.requirement}</td>
                      <td className="py-2 pr-3">
                        {item.status === "evidence_found" ? "Supported" : item.status === "partial_evidence" ? "Partially supported" : "Not found in the submitted document"}
                      </td>
                      <td className="py-2">{item.evidence[0]?.excerpt || item.note || "No excerpt available."}</td>
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-slate-800/60 border border-slate-700 rounded-xl p-4">
        <h4 className="text-sm font-medium text-slate-300 mb-2">About these reports</h4>
        <p className="text-xs text-slate-500">
          Each report lists what a document states and where it mentions each job requirement. A requirement with no mention
          is shown as "no mention found in the extracted text", which is not a finding about the person. Reports do not score, rank or
          categorize anyone, and decisions about people are made by you, outside this tool.
        </p>
        {completed.length - withReport > 0 && (
          <p className="text-xs text-slate-500 mt-2">
            {completed.length - withReport} older document{completed.length - withReport === 1 ? "" : "s"} were processed by an earlier version of the product. They are kept, but their earlier automated output is not shown as findings.
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Usage Meter ─────────────────────────────────────────────────────────────

function UsageMeter({ label, used, limit, pct }: { label: string; used: number; limit: number; pct: number }) {
  return (
    <div className="text-right">
      <p className="text-xs text-slate-500">{label}</p>
      <div className="flex items-center gap-2 mt-1">
        <div className="w-24 bg-slate-800 rounded-full h-1.5 overflow-hidden">
          <div
            className={cn("h-full rounded-full transition-all", pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-violet-500")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="text-xs text-slate-400 font-mono">
          {used}/{limit}
        </span>
      </div>
    </div>
  );
}

// ─── Empty State ──────────────────────────────────────────────────────────────

function EmptyState({ icon, title, description }: { icon: React.ReactNode; title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full text-center py-16">
      <div className="w-20 h-20 rounded-2xl bg-slate-800/60 flex items-center justify-center mb-4">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-slate-300">{title}</h3>
      <p className="text-sm text-slate-500 mt-1 max-w-xs">{description}</p>
    </div>
  );
}
