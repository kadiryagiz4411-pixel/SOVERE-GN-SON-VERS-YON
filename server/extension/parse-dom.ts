import { preflight, jsonNoStore } from '../_lib/cors.js';
import { guestPeekHeaders, guestPublicFields, guestSuccessHeaders, type GuestKind } from '../_lib/guestQuota.js';
import { runWithGate } from '../_lib/aiGate.js';
import { AI_RESULT_META, templateFallbackMeta } from '../_lib/fallbackMeta.js';
import { exposeApi } from '../_lib/http.js';
import { getOpenAIApiKey, AI_BUSY_MESSAGE } from '../_lib/openai.js';
import { aiFailureResponse, aiNotConfiguredResponse } from '../_lib/aiFailure.js';
import { matchBand, parseHourlyRate, scoreOpportunity } from '../_lib/matchScore.js';
import { finalizeGeneratedProposal } from '../_lib/cvIntegrity.js';
import { sanitizeAiText } from '../_lib/sanitize.js';
import { HUMAN_JSON_SAMPLING, HUMAN_SAMPLING, SCREEN_ANALYST_RULES, PROPOSAL_CLOSER_RULES } from '../_lib/tone.js';
import { languageLock, resolveOutputLanguage } from '../_lib/outputLanguage.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

// Node runtime + no-store JSON is the Vite equivalent of Next.js
// force-dynamic / revalidate 0 / fetchCache force-no-store.
export const config = { runtime: 'nodejs', maxDuration: 30 };

export type DetectedMode = 'JOB_PROPOSAL' | 'CV_EVALUATION' | 'B2B_COMMAND';

const JOB_PATTERN =
  /job description|responsibilities|qualifications|requirements|budget|hourly rate|fixed[- ]price|project scope|we are (?:looking|seeking|hiring)|apply now|must have|nice to have|cover letter|proposals? bid|buyer request|beatmaker|mixing|mastering|sound design|audio engineer|music production/gi;
const RESUME_PATTERN =
  /curriculum vitae|\bcv\b|work experience|professional experience|education|skills|languages|summary|references|certifications|linkedin\.com\/in|i am a |years of experience/gi;
const B2B_PATTERN =
  /about (?:us|the company)|our mission|enterprise|b2b|request a demo|book a demo|decision maker|series [a-d]|headquarters|fortune 500|saas platform|for teams|pricing plans|customers include/gi;

function platformLabel(url: string, mode: DetectedMode): string {
  const u = url.toLowerCase();
  if (u.includes('upwork.com')) return mode === 'JOB_PROPOSAL' ? 'Upwork Job Post' : 'Upwork Page';
  if (u.includes('fiverr.com')) return mode === 'JOB_PROPOSAL' ? 'Fiverr Brief' : 'Fiverr Page';
  if (u.includes('freelancer.com')) return mode === 'JOB_PROPOSAL' ? 'Freelancer Project' : 'Freelancer Page';
  if (u.includes('indeed.com')) return 'Indeed Job Post';
  if (u.includes('linkedin.com/in')) return 'LinkedIn Profile';
  if (u.includes('linkedin.com/jobs')) return 'LinkedIn Job Post';
  if (u.includes('linkedin.com/company')) return 'LinkedIn Company';
  if (mode === 'CV_EVALUATION') return 'CV Document';
  if (mode === 'B2B_COMMAND') return 'B2B / Company Page';
  return 'Job Post';
}

export function detectMode(pageUrl: string, pageTitle: string, pageText: string): DetectedMode {
  const url = pageUrl.toLowerCase();
  const title = pageTitle.toLowerCase();
  const sample = `${title}\n${pageText}`.slice(0, 20_000);

  if (/upwork\.com\/(jobs|nx\/search\/jobs|ab\/proposals)/i.test(url)
    || /fiverr\.com\/.*(request|brief|buyer)/i.test(url)
    || /freelancer\.com\/projects/i.test(url)
    || /linkedin\.com\/jobs/i.test(url)
    || /indeed\.com\/(viewjob|jobs)/i.test(url)) {
    return 'JOB_PROPOSAL';
  }
  if (/linkedin\.com\/in\//i.test(url) || /\/resume|\/cv\b/i.test(url)) {
    return 'CV_EVALUATION';
  }
  if (/linkedin\.com\/company|crunchbase\.com|\/about(?:-us)?\/?$/i.test(url)) {
    return 'B2B_COMMAND';
  }

  const jobHits = (sample.match(JOB_PATTERN) || []).length;
  const resumeHits = (sample.match(RESUME_PATTERN) || []).length;
  const b2bHits = (sample.match(B2B_PATTERN) || []).length;
  if (b2bHits > jobHits && b2bHits >= resumeHits && b2bHits >= 2) return 'B2B_COMMAND';
  if (resumeHits > jobHits) return 'CV_EVALUATION';
  return 'JOB_PROPOSAL';
}

function looksLikeUiChrome(title: string, text: string): boolean {
  const compact = `${title || ''}\n${text || ''}`.replace(/\s+/g, ' ').trim();
  if (compact.length < 40) return true;
  const chromeHits = (compact.match(/translate this page|google çeviri|chrome.?çeviri|\btürkçe\b|cookie settings|sign in|join now|skip to main content/gi) || []).length;
  const jobHits = (compact.match(/responsibilities|requirements|job description|hourly|fixed[- ]price|must have|beatmaker|mixing|mastering|sound design|producer|react|python|design/gi) || []).length;
  if (chromeHits >= 1 && jobHits === 0 && compact.length < 240) return true;
  return chromeHits >= 2 && jobHits === 0;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function openaiErrorDetails(error: unknown): { message: string; responseData: unknown } {
  const err = error as {
    message?: string;
    response?: { data?: unknown };
    data?: unknown;
  };
  return {
    message: String(err?.message || error || 'Unknown OpenAI error'),
    responseData: err?.response?.data ?? err?.data ?? null,
  };
}

async function completeJson(
  apiKey: string,
  system: string,
  user: string,
  sampling: { temperature?: number; top_p?: number } = HUMAN_JSON_SAMPLING,
): Promise<Record<string, unknown>> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(40_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: sampling.temperature ?? HUMAN_JSON_SAMPLING.temperature,
      top_p: sampling.top_p ?? HUMAN_JSON_SAMPLING.top_p,
      max_tokens: 700,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let errorData: unknown = raw.slice(0, 800);
    try {
      errorData = raw ? JSON.parse(raw) : {};
    } catch {
      errorData = { raw: raw.slice(0, 800) };
    }
    console.error('OpenAI API response error:', res.status, safeErrorMessage(JSON.stringify(errorData)));
    const err = new Error(`OpenAI API error: ${res.status} ${res.statusText}`);
    (err as { response?: { data?: unknown } }).response = { data: errorData };
    throw err;
  }
  const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  return parseJsonObject(data.choices?.[0]?.message?.content || '{}');
}

function listField(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => sanitizeAiText(String(item))).filter(Boolean).slice(0, 6);
  if (typeof value === 'string' && value.trim()) return [sanitizeAiText(value)];
  return [];
}

/**
 * Which independent guest allowance a page analysis spends. A score-only call
 * spends none. A candidate analysis is a CV evaluation; everything else produces
 * a proposal.
 */
export function parseDomGuestKind(body: Record<string, unknown>): GuestKind | null {
  if (body.scoreOnly) return null;
  return body.analysisMode === 'candidate' ? 'cv' : 'proposal';
}

async function handleRequest(req: Request): Promise<Response> {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS' || req.headers.get('access-control-request-method')) {
    return preflight();
  }
  if (method === 'GET' || method === 'HEAD') {
    return jsonNoStore({
      ok: true,
      success: true,
      message: 'Sovereign API is LIVE and fully reachable.',
      service: 'extension-parse-dom',
    });
  }
  if (method !== 'POST') return jsonNoStore({ error: 'Method not allowed' }, 405);

  // Identity, guest quota, rate limits and body bounds are enforced by the gate
  // (server/_lib/aiGate.ts). This route is not charged, so there is no credit
  // reservation; it attaches its own guest cookie/fields below.
  return runWithGate(req, {
    operation: 'parse_dom',
    manageGuestResponse: false,
    guestKind: parseDomGuestKind,
  }, async (ctx) => {
  try {
    const body = ctx.body as {
      pageText?: string;
      pageTitle?: string;
      pageUrl?: string;
      text?: string;
      sourceUrl?: string;
      jobTitle?: string;
      jobDescription?: string;
      requiredSkills?: string[];
      budget?: string;
      clientHistory?: string;
      /** Clean, field-isolated extraction from scraper.js — preferred over raw pageText. */
      structuredJob?: {
        title?: string;
        description?: string;
        skills?: string[];
        budget?: string;
        clientInfo?: string;
      };
      skills?: string[];
      experience?: string;
      profession?: string;
      hourlyRate?: number;
      portfolio?: string;
      pastWins?: string;
      matchDepth?: string;
      deepMatch?: boolean;
      scoreOnly?: boolean;
      /** Explicit output language code ('en', 'tr', 'de', …). 'auto' follows the page. */
      outputLanguage?: string;
      /** ISO code detected from the target webpage. Never the browser locale. */
      target_language?: string;
      targetLanguage?: string;
      /** B2B block: candidate document extraction (no scoring or ranking) or proposal tuning. Isolates the prompt. */
      analysisMode?: 'candidate' | 'proposal' | '';
      /** Text extracted from a file dropped into the active B2B block only. */
      uploadedText?: string;
    };

    // Prefer structuredJob fields when present — they are field-isolated and
    // never have metadata (budget/proposals/time) mashed into the description.
    const sj = body.structuredJob;
    const jobTitle    = String(sj?.title    || body.jobTitle    || body.pageTitle  || '').trim();
    const jobDescription = String(sj?.description || body.jobDescription || '').trim();
    const listedSkills = [
      ...(Array.isArray(sj?.skills) ? sj.skills : []),
      ...(Array.isArray(body.requiredSkills) ? body.requiredSkills : []),
    ]
      .map((item) => String(item)).filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i)   // deduplicate
      .slice(0, 16);
    const budget       = String(sj?.budget   || body.budget         || '').trim();
    const clientHistory = String(sj?.clientInfo || body.clientHistory || '').trim();
    const pageText     = String(jobDescription  || body.pageText || body.text || '').trim();
    const pageTitle    = jobTitle  || String(body.pageTitle  || '').trim();
    const pageUrl      = String(body.pageUrl   || body.sourceUrl   || '').trim();

    const quota = ctx.quota;
    const spentKind = parseDomGuestKind(body as Record<string, unknown>);
    const guestHeaders = spentKind
      ? guestSuccessHeaders(req, quota, spentKind)
      : guestPeekHeaders(req, quota);
    const guestFields = guestPublicFields(quota, spentKind);

    const uploadedForLanguage = String(body.uploadedText || '').trim();
    const sourceForLanguage = uploadedForLanguage || pageText;
    const explicitLanguage = String(body.outputLanguage || '').trim().toLowerCase();
    const requestedLanguage = explicitLanguage && explicitLanguage !== 'auto' ? explicitLanguage : 'auto';
    const resolvedLanguage = resolveOutputLanguage(requestedLanguage, sourceForLanguage, pageText);
    const outputLanguage = resolvedLanguage.code;
    const languageName = resolvedLanguage.name;
    const langDirective = languageLock(languageName, outputLanguage);

    if (!pageText || pageText.length < 20) {
      return jsonNoStore({ error: 'Page content is too short to analyze.' }, 400);
    }

    if (looksLikeUiChrome(pageTitle, pageText)) {
      return jsonNoStore({
        success: true,
        discarded: true,
        discardReason: 'chrome',
        detectedMode: 'JOB_PROPOSAL',
        type: 'JOB_PROPOSAL',
        title: pageTitle,
        url: pageUrl,
        jobTitle: pageTitle,
        jobDescription: '',
        compatibilityScore: 0,
        overallScore: 0,
        match_score: 0,
        matchScore: 0,
        acceptanceScore: 0,
        matchLabel: 'Not a job',
        strengths: [],
        gaps: [],
        requiredSkills: [],
        matchedSkills: [],
        missingSkills: [],
        matchNarrative: 'This screen is UI chrome, not a job posting or CV.',
        matchMessage: 'This screen is UI chrome, not a job posting or CV.',
        scoreOnly: Boolean(body.scoreOnly),
      }, 200, guestPeekHeaders(req, quota));
    }

    const analysisMode = body.analysisMode === 'candidate' || body.analysisMode === 'proposal'
      ? body.analysisMode
      : '';
    const uploadedText = String(body.uploadedText || '').trim().slice(0, 12000);
    const detectedMode = analysisMode === 'candidate'
      ? 'CV_EVALUATION'
      : analysisMode === 'proposal'
        ? 'JOB_PROPOSAL'
        : detectMode(pageUrl, pageTitle, pageText);
    const label = platformLabel(pageUrl, detectedMode);

    // Structured context: each field is clearly labelled so the LLM never
    // confuses "8 proposals · 3 hrs ago" with a requirement or skill.
    const context = [
      `=== JOB TITLE ===\n${pageTitle}`,
      pageUrl ? `=== URL ===\n${pageUrl}` : '',
      budget ? `=== BUDGET / RATE ===\n${budget}` : '',
      listedSkills.length ? `=== SKILLS REQUIRED ===\n${listedSkills.join(', ')}` : '',
      clientHistory ? `=== CLIENT INFO ===\n${clientHistory.slice(0, 400)}` : '',
      `=== JOB DESCRIPTION ===\n${pageText.slice(0, 4000)}`,
      `=== FREELANCER PROFILE ===\nProfession: ${String(body.profession || '').trim() || 'not specified'}\nSkills: ${(Array.isArray(body.skills) ? body.skills : []).join(', ') || 'not specified'}\nPast wins: ${String(body.pastWins || body.experience || '').trim().slice(0, 600) || 'not specified'}\nHourly rate: ${body.hourlyRate ? `$${body.hourlyRate}/hr` : 'not specified'}\nPortfolio: ${String(body.portfolio || '').trim() || 'not specified'}`,
      analysisMode === 'candidate' && uploadedText
        ? `=== CV DOCUMENT ===\nUse this only to extract what the document states. Do not score, rank or assess the person. Do not write a client proposal.\n${uploadedText}`
        : '',
      analysisMode === 'proposal' && uploadedText
        ? `=== PROPOSAL SOURCE ===\nUse this only to tune the client proposal, cover letter, and opening hooks. Do not analyze a resume.\n${uploadedText}`
        : '',
    ].filter(Boolean).join('\n\n');
    const depth = body.matchDepth === 'deep' || body.deepMatch ? 'deep' : 'basic';
    const match = scoreOpportunity(
      {
        skills: Array.isArray(body.skills) ? body.skills : [],
        experience: body.experience,
        profession: body.profession,
        hourlyRate: parseHourlyRate(body.hourlyRate) ?? undefined,
      },
      pageTitle,
      pageText,
      budget,
      listedSkills,
      { depth, clientHistory },
    );
    const score = match.complete ? match.matchScore : 0;
    const accept = match.complete ? match.acceptanceScore : 0;
    const matchPayload = {
      match_score: score,
      matchScore: score,
      acceptanceScore: accept,
      overallScore: accept,
      matchLabel: match.complete ? matchBand(score) : 'Add skills',
      strengths: match.matchedSkills.slice(0, 6),
      gaps: match.missingSkills.slice(0, 6),
      requiredSkills: match.requiredSkills,
      matchedSkills: match.matchedSkills,
      missingSkills: match.missingSkills,
      onboardingRequired: !match.complete,
      matchMessage: match.narrative || match.message || '',
      matchNarrative: match.narrative || match.message || '',
      domainFit: match.domainFit || 0,
      clientFit: match.clientFit || 0,
    };

    if (body.scoreOnly && detectedMode === 'CV_EVALUATION') {
      // A CV page is a document, not a job: there is nothing to score. Report only what was detected.
      return jsonNoStore({
        success: true,
        detectedMode,
        type: detectedMode,
        intent: 'CANDIDATE_POOL',
        platformLabel: label,
        title: pageTitle,
        url: pageUrl,
        scoreOnly: true,
      }, 200, guestPeekHeaders(req, quota));
    }

    if (body.scoreOnly) {
      return jsonNoStore({
        success: true,
        detectedMode,
        type: detectedMode,
        intent: detectedMode === 'B2B_COMMAND' ? 'B2B_COMMAND' : detectedMode === 'CV_EVALUATION' ? 'CANDIDATE_POOL' : 'JOB_POSTINGS',
        platformLabel: label,
        title: pageTitle,
        url: pageUrl,
        jobTitle: pageTitle,
        jobDescription: pageText.slice(0, 4000),
        budget,
        clientHistory: clientHistory.slice(0, 500),
        compatibilityScore: score,
        scoreOnly: true,
        ...matchPayload,
      }, 200, guestPeekHeaders(req, quota));
    }

    const apiKey = getOpenAIApiKey();
    if (!apiKey) {
      console.error('CRITICAL ERROR: OPENAI_API_KEY is missing in Vercel environment!');
      return aiNotConfiguredResponse();
    }

    if (detectedMode === 'JOB_PROPOSAL') {
      const proposalSystemPrompt = [
        SCREEN_ANALYST_RULES,
        langDirective,
        PROPOSAL_CLOSER_RULES,
        `Write as the freelancer in FREELANCER PROFILE. Use only skills that appear in both the brief and the profile.`,
        `Keep it punchy and short enough for an instant reply. No markdown. No headers. Do not invent tools, budgets, employers, or metrics.`,
        `If the brief is unclear, ask one specific clarifying question instead of guessing.`,
        analysisMode === 'proposal'
          ? 'This is the Proposal Analysis block. Optimize the cover letter and return hooks: exactly 3 short opening lines that name the bottleneck. Do not include resume analysis.'
          : '',
        `Return JSON: { proposal, painPoint, title, contentDomain, hooks }`,
      ].join('\n');
      const parsed = await completeJson(apiKey, proposalSystemPrompt, context, HUMAN_SAMPLING);
      const modelProposal = String(parsed.proposal || parsed.coverLetter || '');
      const candidateSource = [
        (Array.isArray(body.skills) ? body.skills : []).join('\n'),
        String(body.pastWins || body.experience || ''),
        String(body.profession || ''),
        parseHourlyRate(body.hourlyRate) ? `${parseHourlyRate(body.hourlyRate)}` : '',
      ].filter(Boolean).join('\n');
      const finalized = modelProposal.trim()
        ? finalizeGeneratedProposal(sanitizeAiText(modelProposal), candidateSource, pageText)
        : { ok: false as const, reason: 'empty' };
      if (finalized.ok === false) {
        return jsonNoStore({
          success: false,
          error: 'The proposal could not be checked against the saved profile. Please try again.',
        }, 502, guestHeaders);
      }
      const proposalText = finalized.proposal;
      const painPoint = sanitizeAiText(String(parsed.painPoint || 'Technical implementation required'));
      const title = sanitizeAiText(String(parsed.title || pageTitle || 'Job posting'));
      return jsonNoStore({
        success: true,
        detectedMode,
        type: 'JOB_PROPOSAL',
        intent: 'JOB_POSTINGS',
        platformLabel: label,
        title,
        url: pageUrl,
        jobTitle: title,
        jobDescription: pageText.slice(0, 4000),
        budget,
        clientHistory: clientHistory.slice(0, 500),
        painPoint,
        compatibilityScore: score,
        overallScore: match.complete ? match.acceptanceScore : 0,
        proposalText,
        hooks: listField(parsed.hooks).slice(0, 3),
        summary: painPoint,
        ...matchPayload,
        ...guestFields,
        // Canned text must never be presented as a model result.
        ...AI_RESULT_META,
      }, 200, guestHeaders);
    }

    if (detectedMode === 'B2B_COMMAND') {
      const b2bSystemPrompt = [
        SCREEN_ANALYST_RULES,
        langDirective,
        `Write as a senior operator pitching a founder. Name the operational bottleneck, the first-week fix, and one proof point. No corporate filler. Use only the structured sections. Do not fabricate company names or people.`,
        `- executiveSummary: 3 sentences on the inefficiency, the ROI driver, and the engagement shape.`,
        `- decisionMakers: array of likely roles (Founder, CEO, CTO). Do not invent personal names.`,
        `- outreach: a cold note under 90 words. Open on a specific fact from the brief. No filler.`,
        `- score: 0-99 priority from stated pain, scale, and fit.`,
        `Return JSON: { company, executiveSummary, decisionMakers, outreach, score }`,
      ].join('\n');
      const parsed = await completeJson(apiKey, b2bSystemPrompt, context, HUMAN_SAMPLING);
      const executiveSummary = sanitizeAiText(String(parsed.executiveSummary || parsed.summary || pageTitle));
      const modelOutreach = String(parsed.outreach || '');
      const outreach = sanitizeAiText(
        modelOutreach
        || `Quick note on ${pageTitle || 'your team'}: I can run a focused technical pass on the problem in this brief and send a concrete first result this week.`,
      );
      const leadScore = match.complete ? match.matchScore : 0;
      return jsonNoStore({
        success: true,
        detectedMode,
        type: 'B2B_COMMAND',
        intent: 'B2B_COMMAND',
        platformLabel: label,
        title: sanitizeAiText(String(parsed.company || pageTitle || 'Company')),
        url: pageUrl,
        executiveSummary,
        decisionMakers: listField(parsed.decisionMakers),
        outreach,
        proposalText: outreach,
        painPoint: executiveSummary,
        compatibilityScore: leadScore,
        overallScore: leadScore,
        summary: executiveSummary,
        ...matchPayload,
        match_score: leadScore,
        matchScore: leadScore,
        ...guestFields,
        ...(modelOutreach.trim() ? AI_RESULT_META : templateFallbackMeta('ai_empty_output')),
      }, 200, guestHeaders);
    }

    // Document extraction only. The model restates what the document says, with no score, no ranking,
    // no recommendation and no judgement of the person. Any requirement comparison happens in the
    // Agency workspace, where each finding carries a verified excerpt.
    const cvSystemPrompt = [
      SCREEN_ANALYST_RULES,
      langDirective,
      `You extract information from a CV or profile text. You describe the document, not the person. Use ONLY the text provided. Do not invent employers, dates, skills or numbers.`,
      `- fullName: the name written in the document (empty string if not found).`,
      `- title: the most recent role title as written in the document.`,
      `- summary: 1-2 neutral sentences describing what the document contains (sections, roles and skills it states). No praise, no criticism, no suitability judgement.`,
      `- skillsListed: skills exactly as the document lists or names them.`,
      `- experienceStated: employers, roles and date ranges exactly as written.`,
      `- qualificationsStated: degrees, certifications and courses exactly as written.`,
      `- unclear: things the document leaves ambiguous or missing (for example a date range without an employer). Not a judgement of the person.`,
      `Never output scores, rankings, hire / reject recommendations, strengths or weaknesses, fit or risk labels, or statements about authenticity or trustworthiness.`,
      `If the text is UI chrome (no CV content), return empty values.`,
      `Return JSON: { fullName, title, summary, skillsListed, experienceStated, qualificationsStated, unclear }`,
    ].join('\n');
    const parsed = await completeJson(apiKey, cvSystemPrompt, context);
    const summary = sanitizeAiText(String(parsed.summary || 'Document read from the active tab.'));
    const title = sanitizeAiText(String(parsed.fullName || pageTitle || 'CV document'));
    const role = sanitizeAiText(String(parsed.title || ''));

    return jsonNoStore({
      success: true,
      detectedMode: 'CV_EVALUATION',
      type: 'CV_EVALUATION',
      intent: 'CANDIDATE_POOL',
      platformLabel: label,
      title,
      role,
      url: pageUrl,
      summary,
      skillsListed: listField(parsed.skillsListed),
      experienceStated: listField(parsed.experienceStated),
      qualificationsStated: listField(parsed.qualificationsStated),
      unclear: listField(parsed.unclear),
      ...guestFields,
    }, 200, guestHeaders);
  } catch (error: unknown) {
    const details = openaiErrorDetails(error);
    console.error('API route caught error:', safeErrorMessage(details.message), safeErrorMessage(JSON.stringify(details.responseData ?? null)));
    return aiFailureResponse(error);
  }
  });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
