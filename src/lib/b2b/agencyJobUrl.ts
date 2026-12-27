/**
 * Agency/B2B client adapter for the shared Job URL Ingestion & Analysis API
 * (POST /api/jobs/analyze). Reuses the exact same SSRF-hardened server pipeline
 * without duplicating any URL scraping or security logic.
 */
import type { JobAnalysisResult } from '@/lib/jobWorkflow';
import { analyzeJobListing, validateClientJobUrl } from '@/lib/jobWorkflow';
import type { JobPosting } from '@/services/b2bEvaluationEngine';

export interface AgencyExtractedJobDraft {
  sourceUrl: string | null;
  title: string;
  companyName: string;
  description: string;
  location: string;
  seniorityLevel: JobPosting['seniority_level'];
  employmentType: JobPosting['employment_type'];
  requiredSkills: string[];
  niceToHaveSkills: string[];
  criteria: string[];
  extractionMode: 'url' | 'manual';
}

export { validateClientJobUrl };

function mapSeniority(raw: string): JobPosting['seniority_level'] {
  const s = (raw || '').toLowerCase();
  if (/vp|director|head of|cto|chief|executive/.test(s)) return 'executive';
  if (/principal|staff|lead|architect/.test(s)) return 'lead';
  if (/senior|sr\b/.test(s)) return 'senior';
  if (/junior|entry|graduate|intern/.test(s)) return 'junior';
  return 'mid';
}

function mapEmploymentType(description: string): JobPosting['employment_type'] {
  const d = (description || '').slice(0, 1200).toLowerCase();
  if (/\bfreelance\b/.test(d)) return 'freelance';
  if (/\bcontract(?:or)?\b/.test(d)) return 'contract';
  if (/\bpart[- ]time\b/.test(d)) return 'part_time';
  return 'full_time';
}

function dedupeTrim(items: string[], maxItems: number, maxLen = 150): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
    if (!clean || clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Converts a normalized JobAnalysisResult from POST /api/jobs/analyze into
 * editable Agency job criteria (skills, experience expectations, responsibilities).
 */
export function mapJobAnalysisToAgencyDraft(analysis: JobAnalysisResult): AgencyExtractedJobDraft {
  const requiredSkills = dedupeTrim(
    [
      ...(analysis.requiredTechnicalSkills || []),
      ...(analysis.softSkills || []).slice(0, 4),
    ],
    20,
    80,
  );

  const niceToHaveSkills = dedupeTrim(
    analysis.preferredQualifications || [],
    8,
    140,
  );

  const experienceAndQuals: string[] = [];
  if (analysis.experienceRequirements && !/^not specified$/i.test(analysis.experienceRequirements)) {
    experienceAndQuals.push(`Experience: ${analysis.experienceRequirements}`);
  }
  if (analysis.educationRequirements && !/^not specified$/i.test(analysis.educationRequirements)) {
    experienceAndQuals.push(`Education: ${analysis.educationRequirements}`);
  }
  for (const lang of analysis.languageRequirements || []) {
    if (lang && !/^not specified$/i.test(lang)) {
      experienceAndQuals.push(`Language: ${lang}`);
    }
  }

  const criteria = dedupeTrim(
    [
      ...experienceAndQuals,
      ...(analysis.requiredQualifications || []),
      ...(analysis.responsibilities || []).slice(0, 5),
    ],
    14,
    155,
  );

  const location = analysis.location && !/^not specified$/i.test(analysis.location)
    ? analysis.location
    : analysis.workArrangement && analysis.workArrangement !== 'unspecified'
      ? analysis.workArrangement
      : '';

  const descriptionWithSource = analysis.sourceUrl
    ? `Source URL: ${analysis.sourceUrl}\n\n${analysis.jobDescription}`
    : analysis.jobDescription;

  return {
    sourceUrl: analysis.sourceUrl || null,
    title: analysis.jobTitle || 'Target Position',
    companyName: analysis.companyName || 'Not specified',
    description: descriptionWithSource.slice(0, 8000),
    location,
    seniorityLevel: mapSeniority(analysis.seniority),
    employmentType: mapEmploymentType(analysis.jobDescription),
    requiredSkills: requiredSkills.length > 0 ? requiredSkills : dedupeTrim(analysis.atsKeywords || [], 8, 80),
    niceToHaveSkills,
    criteria,
    extractionMode: analysis.extractionMode,
  };
}

/**
 * Calls the shared POST /api/jobs/analyze endpoint in Agency mode.
 */
export async function extractAgencyJob(params: {
  mode: 'url' | 'manual';
  url?: string;
  jobDescription?: string;
}): Promise<
  | { ok: true; draft: AgencyExtractedJobDraft; analysis: JobAnalysisResult }
  | { ok: false; code: string; error: string; fallbackRequired: boolean; sourceUrl: string | null }
> {
  const outcome = await analyzeJobListing({
    mode: params.mode,
    workflow: 'agency',
    url: params.url,
    jobDescription: params.jobDescription,
  });

  if (outcome.ok === false) {
    return {
      ok: false,
      code: outcome.code,
      error: outcome.error,
      fallbackRequired: outcome.fallbackRequired,
      sourceUrl: outcome.sourceUrl,
    };
  }

  return {
    ok: true,
    draft: mapJobAnalysisToAgencyDraft(outcome.analysis),
    analysis: outcome.analysis,
  };
}

/**
 * Combines reviewed skills and additional criteria into the requirement list
 * sent to b2b-evaluate-cv for per-document evidence verification.
 */
export function buildAgencyRequirementList(job: Pick<JobPosting, 'required_skills' | 'nice_to_have_skills'>, extraCriteria: string[] = []): string[] {
  return dedupeTrim(
    [
      ...(job.required_skills || []),
      ...extraCriteria,
      ...(job.nice_to_have_skills || []),
    ],
    40,
    155,
  );
}
