/**
 * Smart Match analysis. Invoked from generate-cv so Hobby stays under 12 functions.
 */
import { jsonNoStore } from './cors.js';
import { resolveRequestApiKey } from './openai.js';
import { AI_RESULT_META, heuristicFallbackMeta, type FallbackReason } from './fallbackMeta.js';
import { completeChatDetailed, parseJsonObject } from './complete.js';
import { sanitizeAiText } from './sanitize.js';
import { generatedDraftFactsOk } from './cvIntegrity.js';
import { HUMAN_JSON_SAMPLING, HUMAN_WRITING_RULES, SCREEN_ANALYST_RULES } from './tone.js';
import { languageLock, resolveOutputLanguage } from './outputLanguage.js';
import { extractRequiredSkills, scoreOpportunity } from './matchScore.js';
import { safeErrorMessage } from './safeLog.js';

function textOf(value: unknown, max = 8000): string {
  if (typeof value === 'string') return value.trim().slice(0, max);
  if (Array.isArray(value)) return value.map((item) => textOf(item, max)).filter(Boolean).join('\n').slice(0, max);
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return textOf(rec.jobDescription ?? rec.jobContext ?? rec.text ?? rec.content, max);
  }
  return '';
}

function asList(value: unknown, max = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => sanitizeAiText(String(item || ''))).filter(Boolean).slice(0, max);
}

function listOr(value: unknown, fallback: string[], max = 8): string[] {
  const list = asList(value, max);
  return list.length ? list : fallback;
}

function titleFrom(text: string): string {
  return String(text || '').split(/\n/)[0].replace(/[#*_`-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'this role';
}

function looksLikeUiChrome(title: string, text: string): boolean {
  const compact = `${title || ''}\n${text || ''}`.replace(/\s+/g, ' ').trim();
  if (compact.length < 40) return true;
  const chromeHits = (compact.match(/translate this page|google çeviri|chrome.?çeviri|\btürkçe\b|cookie settings|sign in|join now|skip to main content/gi) || []).length;
  const jobHits = (compact.match(/responsibilities|requirements|job description|hourly|fixed[- ]price|must have|beatmaker|mixing|mastering|sound design|producer|react|python|design/gi) || []).length;
  if (chromeHits >= 1 && jobHits === 0 && compact.length < 240) return true;
  return chromeHits >= 2 && jobHits === 0;
}

function fallbackSmartMatch(
  job: string,
  skills: string[],
  extras?: {
    experience?: string;
    hourlyRate?: number;
    budget?: string;
    listedSkills?: string[];
    depth?: 'basic' | 'deep';
    clientHistory?: string;
    jobTitle?: string;
    cvText?: string;
  },
) {
  const required = extractRequiredSkills(job, extras?.listedSkills || skills).slice(0, 8);
  const cvSkills = String(extras?.cvText || '')
    .split(/[^A-Za-z0-9+#.]/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 3 && item.length <= 32)
    .slice(0, 24);
  const mergedSkills = [...new Set([...skills, ...cvSkills.filter((skill) => job.toLowerCase().includes(skill.toLowerCase()))])];
  const scored = scoreOpportunity(
    { skills: mergedSkills, experience: extras?.experience || extras?.cvText, hourlyRate: extras?.hourlyRate },
    extras?.jobTitle || titleFrom(job),
    job,
    extras?.budget || '',
    extras?.listedSkills || [],
    { depth: extras?.depth === 'deep' ? 'deep' : 'basic', clientHistory: extras?.clientHistory },
  );
  const matchScore = scored.complete ? scored.matchScore : 0;
  return {
    jobParsing: {
      requiredSkills: required.length ? required : scored.requiredSkills.slice(0, 8),
      yearsOfExperience: 'Not clearly stated',
      coreTechnologies: required.slice(0, 6),
      companyValues: [],
      roleLevel: 'Not specified',
      workType: 'Not specified',
      estimatedSalary: 'N/A',
    },
    matchScore,
    acceptanceScore: scored.complete ? scored.acceptanceScore : 0,
    matchNarrative: scored.narrative || scored.message || '',
    onboardingRequired: !scored.complete,
    matchBreakdown: {
      skillsMatch: matchScore,
      experienceMatch: null,
      cultureMatch: null,
      technicalMatch: matchScore,
    },
    platformAcceptance: null,
    platformFitNote: 'Platform acceptance is not estimated. Sovereign does not have private ranking signals from Upwork, Fiverr, LinkedIn or employers.',
    gapAnalysis: {
      strengths: scored.matchedSkills.slice(0, 3).map((area) => ({
        area,
        detail: `This brief mentions ${area}, which overlaps your profile.`,
      })),
      gaps: scored.missingSkills.slice(0, 3).map((area) => ({
        area,
        detail: `The brief also asks for ${area}.`,
        suggestion: `Cover ${area} in one concrete example, not a skill dump.`,
      })),
    },
    coverLetter: '',
    linkedInOutreach: '',
    sampleJobListings: [],
    topAlignmentPoints: scored.matchedSkills.slice(0, 3).map((skill) => `Overlap on ${skill}`),
    applicationTips: scored.complete
      ? [
        'Lead with one fact from your real background, not a tool list.',
        'Name the first deliverable and when they would see it.',
      ]
      : [],
    status: 'analysis_complete',
  };
}

function normalize(raw: Record<string, unknown>, fallback: ReturnType<typeof fallbackSmartMatch>) {
  const jobParsing = raw.jobParsing && typeof raw.jobParsing === 'object' ? raw.jobParsing as Record<string, unknown> : {};
  const gaps = raw.gapAnalysis && typeof raw.gapAnalysis === 'object' ? raw.gapAnalysis as Record<string, unknown> : {};
  return {
    ...fallback,
    jobParsing: {
      requiredSkills: listOr(jobParsing.requiredSkills, fallback.jobParsing.requiredSkills),
      yearsOfExperience: sanitizeAiText(textOf(jobParsing.yearsOfExperience, 40)) || fallback.jobParsing.yearsOfExperience,
      coreTechnologies: listOr(jobParsing.coreTechnologies, fallback.jobParsing.coreTechnologies),
      companyValues: listOr(jobParsing.companyValues, fallback.jobParsing.companyValues, 6),
      roleLevel: sanitizeAiText(textOf(jobParsing.roleLevel, 40)) || fallback.jobParsing.roleLevel,
      workType: sanitizeAiText(textOf(jobParsing.workType, 40)) || fallback.jobParsing.workType,
      estimatedSalary: sanitizeAiText(textOf(jobParsing.estimatedSalary, 60)) || fallback.jobParsing.estimatedSalary,
    },
    matchScore: fallback.matchScore,
    acceptanceScore: fallback.acceptanceScore,
    matchNarrative: fallback.matchNarrative,
    onboardingRequired: fallback.onboardingRequired,
    matchBreakdown: {
      skillsMatch: fallback.matchScore,
      experienceMatch: null,
      cultureMatch: null,
      technicalMatch: fallback.matchScore,
    },
    platformAcceptance: null,
    platformFitNote: fallback.platformFitNote,
    gapAnalysis: {
      strengths: Array.isArray(gaps.strengths) && gaps.strengths.length ? gaps.strengths : fallback.gapAnalysis.strengths,
      gaps: Array.isArray(gaps.gaps) && gaps.gaps.length ? gaps.gaps : fallback.gapAnalysis.gaps,
    },
    // Never substitute canned text for a missing model field.
    coverLetter: sanitizeAiText(textOf(raw.coverLetter, 4000)),
    linkedInOutreach: sanitizeAiText(textOf(raw.linkedInOutreach, 1200)),
    sampleJobListings: [],
    topAlignmentPoints: listOr(raw.topAlignmentPoints, fallback.topAlignmentPoints, 4),
    applicationTips: listOr(raw.applicationTips, fallback.applicationTips, 4),
    status: 'analysis_complete',
  };
}

export async function handleSmartMatchPost(body: Record<string, unknown>): Promise<Response> {
  const jobDescription = textOf(body.jobDescription ?? body.jobContext ?? body.job, 8000);
  const resolvedLanguage = resolveOutputLanguage(
    body.outputLanguage ?? body.language,
    jobDescription,
    body.pageText,
    body.uploadedText,
  );
  const skills = asList(body.skills, 16);
  const extras = {
    experience: textOf(body.experience, 4000),
    hourlyRate: (() => {
      const raw = body.hourlyRate;
      const parsed = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.').replace(/[^0-9.]/g, ''));
      return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    })(),
    budget: textOf(body.budget, 160),
    listedSkills: asList(body.requiredSkills ?? body.listedSkills, 16),
    depth: body.matchDepth === 'deep' || body.deepMatch ? 'deep' as const : 'basic' as const,
    clientHistory: textOf(body.clientHistory, 500),
    jobTitle: textOf(body.jobTitle ?? body.pageTitle, 180),
    cvText: textOf(body.cvText ?? body.cv, 4000),
  };
  const fallback = fallbackSmartMatch(jobDescription, skills, extras);

  // A non-model response: automatic scoring only. The canned cover letter and
  // outreach text are removed so template text is never shown as AI output.
  const heuristicResponse = (reason: FallbackReason) => jsonNoStore({
    ...fallback,
    ...heuristicFallbackMeta(reason),
    coverLetter: '',
    linkedInOutreach: '',
  });

  if (looksLikeUiChrome(extras.jobTitle, jobDescription)) {
    return jsonNoStore({
      ...heuristicFallbackMeta('insufficient_input'),
      discarded: true,
      ...fallback,
      matchScore: 0,
      acceptanceScore: 0,
      matchNarrative: 'This screen is UI chrome, not a job posting or CV.',
      coverLetter: '',
      linkedInOutreach: '',
      topAlignmentPoints: [],
      applicationTips: [],
    });
  }

  if (jobDescription.length < 12 || fallback.onboardingRequired) {
    return heuristicResponse('insufficient_input');
  }

  const apiKey = resolveRequestApiKey(body);
  if (!apiKey) return heuristicResponse('ai_unavailable');

  const lang = resolvedLanguage.name;
  try {
    const generated = await completeChatDetailed(apiKey, {
      system: `${SCREEN_ANALYST_RULES}
You analyze a job brief and a candidate. Return ONLY JSON with keys:
jobParsing, matchScore, matchBreakdown, platformAcceptance, gapAnalysis, coverLetter, linkedInOutreach, sampleJobListings, topAlignmentPoints, applicationTips, status.
status must be analysis_complete. ${HUMAN_WRITING_RULES}
${languageLock(lang, resolvedLanguage.code)} No markdown. If the brief is UI chrome, return empty arrays and scores of 0.
Use only the candidate facts in this request. If a fact is missing, omit it. Never invent employers, projects, or metrics.`,
      user: `JOB:\n${jobDescription}\n\nCANDIDATE SKILLS:\n${skills.join(', ') || 'not listed'}\n\nCANDIDATE EXPERIENCE:\n${extras.experience || 'not listed'}${extras.hourlyRate ? `\n\nCANDIDATE RATE:\n$${extras.hourlyRate}/hr` : ''}\nDo not copy budgets, percentages, or other figures from the job post.`,
      json: true,
      temperature: HUMAN_JSON_SAMPLING.temperature,
      top_p: HUMAN_JSON_SAMPLING.top_p,
      maxTokens: 1200,
    });
    if (generated.finishReason === 'length') return heuristicResponse('ai_empty_output');
    const parsed = parseJsonObject(generated.text);
    if (!Object.keys(parsed).length) return heuristicResponse('ai_empty_output');
    const result = normalize(parsed, fallback);
    const factSource = [
      skills.join('\n'),
      extras.experience,
      extras.hourlyRate ? `$${extras.hourlyRate}/hr\n${extras.hourlyRate}` : '',
    ].filter(Boolean).join('\n');
    if (!generatedDraftFactsOk(result.coverLetter, factSource, jobDescription)) result.coverLetter = '';
    if (!generatedDraftFactsOk(result.linkedInOutreach, factSource, jobDescription)) result.linkedInOutreach = '';
    return jsonNoStore({ success: true, ...result, ...AI_RESULT_META });
  } catch (error: unknown) {
    const err = error as { message?: string };
    console.error('smart-match failed:', safeErrorMessage(err?.message || error));
    return heuristicResponse('ai_error');
  }
}
