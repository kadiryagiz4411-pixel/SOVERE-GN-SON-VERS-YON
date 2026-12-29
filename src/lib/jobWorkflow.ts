/**
 * Shared frontend client for the Job URL -> Analysis -> CV / Proposal workflows.
 * Calls POST /api/jobs/analyze (server-side SSRF-safe ingestion & normalization)
 * and emits safe, PII-free GA4 analytics events.
 */
import { postLiveJson } from '@/lib/liveGenerate';
import { scoreBucket, trackEvent } from '@/lib/analytics';

export type JobPlatform =
  | 'upwork'
  | 'linkedin'
  | 'indeed'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'workday'
  | 'fiverr'
  | 'generic';

export type WorkArrangement = 'remote' | 'hybrid' | 'onsite' | 'unspecified';

export interface JobAnalysisResult {
  sourceUrl: string | null;
  finalUrl: string | null;
  extractionMode: 'url' | 'manual';
  platform: JobPlatform;
  isUpworkJob: boolean;
  jobTitle: string;
  companyName: string;
  location: string;
  workArrangement: WorkArrangement;
  jobDescription: string;
  responsibilities: string[];
  requiredQualifications: string[];
  preferredQualifications: string[];
  requiredTechnicalSkills: string[];
  softSkills: string[];
  seniority: string;
  experienceRequirements: string;
  educationRequirements: string;
  languageRequirements: string[];
  atsKeywords: string[];
  clientOutcome: string;
  projectScope: string;
  deliverables: string[];
  potentialChallenges: string[];
  budget: string | null;
  deadline: string | null;
  clientQuestions: string[];
  proposalInstructions: string[];
  promptInjectionNeutralized: boolean;
}

export type CvRequirementStatus = 'supported' | 'partially_supported' | 'not_found' | 'unclear';

export interface CvRequirementEvidence {
  requirement: string;
  status: CvRequirementStatus;
  excerpt: string | null;
  note: string;
}

export interface CvJobComparison {
  fitScoreEstimate: number;
  fitLabel: string;
  fitDisclaimer: string;
  matchedSkills: string[];
  missingKeywords: string[];
  weaklyRepresentedKeywords: string[];
  requirementEvidence?: CvRequirementEvidence[];
  matchingExperienceHighlights: string[];
  atsReadabilityChecks: Array<{
    status: 'good' | 'improve';
    area: string;
    detail: string;
  }>;
  improvementOpportunities: string[];
  needsConfirmation: string[];
  summary: string;
}

export interface ProposalExperienceMatch {
  hasUserExperience: boolean;
  matchedSkills: string[];
  relevantExperience: string[];
  relevantProjects: string[];
  strongestSellingPoints: string[];
  experienceGaps: string[];
  clarificationQuestions: string[];
  summary: string;
}

export interface UserProfileForMatch {
  fullName?: string | null;
  profession?: string | null;
  bio?: string | null;
  skills?: string[] | null;
  experience?: string | null;
  portfolioProjects?: Array<{ title?: string; description?: string; outcome?: string; url?: string }> | null;
  cvText?: string | null;
  hourlyRate?: number | null;
}

export type AnalyzeJobOutcome =
  | {
    ok: true;
    analysis: JobAnalysisResult;
    cvComparison: CvJobComparison | null;
    experienceMatch: ProposalExperienceMatch | null;
  }
  | {
    ok: false;
    code: string;
    error: string;
    fallbackRequired: boolean;
    sourceUrl: string | null;
    status: number;
  };

export const CV_ANALYSIS_PROGRESS_STEPS = [
  'Reading the job listing',
  'Extracting job requirements',
  'Identifying ATS keywords',
  'Comparing the job with your CV',
  'Preparing your tailored CV guidance',
] as const;

export const PROPOSAL_ANALYSIS_PROGRESS_STEPS = [
  'Reading the job listing',
  'Extracting project scope and deliverables',
  'Identifying client questions and keywords',
  'Matching with your real experience',
  'Preparing your job-specific proposal brief',
] as const;

/** Client-side pre-check so obvious typos get instant feedback; the server enforces full SSRF rules. */
export function validateClientJobUrl(raw: string): { ok: true; normalized: string; url: string } | { ok: false; message: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, message: 'Paste the job listing URL (for example, https://company.com/careers/job-title).' };
  }
  if (/[\s\r\n]/.test(trimmed)) {
    return { ok: false, message: 'URLs cannot contain spaces. Paste the job listing link only.' };
  }
  const candidate = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?(?:\/|\?|#|$)/.test(trimmed)
    ? `https://${trimmed}`
    : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: 'Enter a valid link starting with https:// or http://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: 'Only public https:// or http:// job listing links are supported.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1') {
    return { ok: false, message: 'Local or private network links cannot be analyzed.' };
  }
  return { ok: true, normalized: parsed.href, url: parsed.href };
}

export async function analyzeJobListing(input: {
  mode: 'url' | 'manual';
  workflow: 'cv' | 'proposal' | 'agency';
  url?: string;
  jobDescription?: string;
  cvText?: string;
  userProfile?: UserProfileForMatch;
  analyticsSource?: string;
}): Promise<AnalyzeJobOutcome> {
  const surface = input.analyticsSource || (input.workflow === 'cv'
    ? 'cv_builder'
    : input.workflow === 'agency'
      ? 'agency_b2b'
      : 'dashboard_proposal');

  if (input.mode === 'url' && input.url) {
    trackEvent('job_url_submitted', { source: surface, workflow: input.workflow });
  }

  const res = await postLiveJson<{
    success?: boolean;
    analysis?: JobAnalysisResult;
    cvComparison?: CvJobComparison | null;
    experienceMatch?: ProposalExperienceMatch | null;
    code?: string;
    error?: string;
    fallbackRequired?: boolean;
    sourceUrl?: string | null;
  }>('/api/jobs/analyze', {
    mode: input.mode,
    workflow: input.workflow,
    url: input.url?.trim() || undefined,
    jobDescription: input.jobDescription?.trim() || undefined,
    cvText: input.cvText?.trim() || undefined,
    userProfile: input.userProfile,
  });

  if (!res.ok || !res.data?.success || !res.data.analysis) {
    const code = String(res.data?.code || (res.status === 401 ? 'auth_expired' : res.status === 429 ? 'rate_limited' : res.status === 0 ? 'network_error' : 'extraction_failed'));
    const fallbackRequired = res.data?.fallbackRequired ?? (res.status !== 400 && res.status !== 401 && res.status !== 429);
    const error = String(res.data?.error || res.error || 'Could not retrieve the job listing automatically. Paste the job description below to continue.');

    if (input.mode === 'url') {
      trackEvent('job_url_extraction_failed', {
        source: surface,
        workflow: input.workflow,
        error_code: code,
        fallback_shown: fallbackRequired,
      });
    }

    return {
      ok: false,
      code,
      error,
      fallbackRequired,
      sourceUrl: res.data?.sourceUrl ?? input.url?.trim() ?? null,
      status: res.status,
    };
  }

  const { analysis, cvComparison = null, experienceMatch = null } = res.data;

  if (input.mode === 'url') {
    trackEvent('job_url_extraction_completed', {
      source: surface,
      workflow: input.workflow,
      platform: analysis.platform,
      is_upwork: analysis.isUpworkJob,
    });
  }

  trackEvent('job_analysis_completed', {
    source: surface,
    extraction_mode: analysis.extractionMode,
    platform: analysis.platform,
    skills_count: analysis.requiredTechnicalSkills.length,
  });

  if (cvComparison) {
    trackEvent('cv_job_match_completed', {
      source: surface,
      score_bucket: scoreBucket(cvComparison.fitScoreEstimate),
      matched_count: cvComparison.matchedSkills.length,
      missing_count: cvComparison.missingKeywords.length,
    });
  }

  if (experienceMatch) {
    trackEvent('proposal_job_match_completed', {
      source: surface,
      has_experience: experienceMatch.hasUserExperience,
      matched_count: experienceMatch.matchedSkills.length,
      gap_count: experienceMatch.experienceGaps.length,
    });
  }

  return {
    ok: true,
    analysis,
    cvComparison,
    experienceMatch,
  };
}
