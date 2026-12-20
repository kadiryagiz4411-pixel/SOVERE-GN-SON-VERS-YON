/**
 * POST /api/generate-cv
 * Dashboard CV generation on the same Vercel OpenAI path the extension uses.
 */
import { preflight, jsonNoStore, readJsonBody } from './_lib/cors.js';
import { exposeApi } from './_lib/http.js';
import { resolveRequestApiKey, AI_BUSY_MESSAGE } from './_lib/openai.js';
import { completeChat } from './_lib/complete.js';
import { sanitizeAiText } from './_lib/sanitize.js';
import { CV_SECTION_FORMAT, CV_WRITER_RULES, HUMAN_SAMPLING, HUMAN_WRITING_RULES } from './_lib/tone.js';
import { matchBand, scoreOpportunity } from './_lib/matchScore.js';
import { handleSmartMatchPost } from './_lib/smartMatch.js';
import { handleOptimizeProposalPost, isOptimizeType } from './_lib/optimizeProposal.js';
import { languageLock, resolveOutputLanguage } from './_lib/outputLanguage.js';
import { guestPeekHeaders, guestPublicFields, guestSuccessHeaders, withGuestHeaders } from './_lib/guestQuota.js';
import { authorizeAiRequest } from './_lib/auth.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

type FormData = {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  experience?: string;
  education?: string;
  skills?: string;
  certifications?: string;
};

function textOf(value: unknown, max = 10000): string {
  if (typeof value === 'string') return value.trim().slice(0, max);
  if (value == null) return '';
  try {
    return JSON.stringify(value).slice(0, max);
  } catch {
    return String(value).slice(0, max);
  }
}

async function handleRequest(req: Request): Promise<Response> {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS' || req.headers.get('access-control-request-method')) {
    return preflight();
  }
  if (method === 'GET' || method === 'HEAD') {
    const hint = `${new URL(req.url).pathname} ${req.headers.get('x-invoke-path') || ''} ${req.headers.get('x-matched-path') || ''}`.toLowerCase();
    const service = hint.includes('optimize-proposal')
      ? 'optimize-proposal'
      : hint.includes('smart-match')
        ? 'smart-match'
        : 'generate-cv';
    return jsonNoStore({
      ok: true,
      success: true,
      message: 'Sovereign API is LIVE and fully reachable.',
      service,
    });
  }
  if (method !== 'POST') return jsonNoStore({ error: 'Method not allowed' }, 405);

  const body = await readJsonBody<Record<string, unknown> & {
    mode?: string;
    targetRole?: string;
    targetCompany?: string;
    jobDescription?: string;
    outputLanguage?: string;
    existingCvText?: string;
    pageText?: string;
    text?: string;
    domContent?: unknown;
    formData?: FormData;
    skills?: string[];
    experience?: string;
    hourlyRate?: number;
    customApiKey?: unknown;
    intent?: string;
    optimizationType?: string;
  }>(req);

  const intent = String(body.intent || body.action || '').toLowerCase();
  const countsAsGuestAction = intent !== 'smart-match';
  const access = await authorizeAiRequest(req, {
    route: intent === 'smart-match' ? 'smart-match' : 'generate-cv',
    allowGuests: true,
    guestNeedsRemaining: true,
    perMinute: 20,
    maxBodyBytes: 512 * 1024,
  });
  if (!access.ok) return access.response;
  const { quota } = access;
  if (intent === 'optimize-proposal' || isOptimizeType(body.optimizationType || body.type)) {
    const result = await handleOptimizeProposalPost(body);
    if (countsAsGuestAction && result.ok && result.status === 200) {
      return withGuestHeaders(result, guestSuccessHeaders(req, quota));
    }
    return result;
  }
  if (intent === 'smart-match') {
    return withGuestHeaders(await handleSmartMatchPost(body), guestPeekHeaders(req, quota));
  }

  const apiKey = resolveRequestApiKey(body);
  if (!apiKey) {
    console.error('CRITICAL ERROR: OPENAI_API_KEY is missing in Vercel environment!');
    return jsonNoStore({ error: 'AI service not configured on server' }, 500);
  }

  try {
    const mode = String(body.mode || 'generate-from-text');
    const targetRole = textOf(body.targetRole, 200);
    const targetCompany = textOf(body.targetCompany, 200);
    const jobDescription = textOf(body.jobDescription, 5000);
    const resolvedLanguage = resolveOutputLanguage(
      body.outputLanguage,
      body.jobDescription,
      body.existingCvText || body.pageText || body.text,
    );
    const outputLanguage = resolvedLanguage.code;
    const existingCvText = textOf(
      body.existingCvText || body.pageText || body.text || body.domContent,
      10000,
    );
    const formData = body.formData && typeof body.formData === 'object' ? body.formData : {};

    const langName = resolvedLanguage.name;
    const langInstruction = languageLock(langName, outputLanguage);

    let systemPrompt: string;
    let userPrompt: string;

    if (mode === 'optimize' && existingCvText) {
      systemPrompt = `Rewrite this CV so it reads like a sharp operator wrote it about their own work. Keep every employer, date, and metric factual. Embed job-post terms only where they already match real work. Return ONLY the CV text. No commentary. ${langInstruction}
${CV_WRITER_RULES}
${HUMAN_WRITING_RULES}
${CV_SECTION_FORMAT}`;
      userPrompt = `Optimize this CV${targetRole ? ` for ${targetRole}` : ''}${targetCompany ? ` at ${targetCompany}` : ''}${jobDescription ? `\n\nTarget job:\n${jobDescription}` : ''}\n\nEXISTING CV:\n${existingCvText}`;
    } else if (mode === 'generate' && (formData.fullName || formData.experience || formData.skills)) {
      systemPrompt = `Write this CV as the candidate. Action-first bullets. Two-sentence summary. Keep every employer, date, and metric factual. Return ONLY the CV text. ${langInstruction}
${CV_WRITER_RULES}
${HUMAN_WRITING_RULES}
${CV_SECTION_FORMAT}`;
      userPrompt = [
        formData.fullName ? `NAME: ${formData.fullName}` : '',
        formData.email ? `EMAIL: ${formData.email}` : '',
        formData.phone ? `PHONE: ${formData.phone}` : '',
        formData.location ? `LOCATION: ${formData.location}` : '',
        targetRole ? `TARGET ROLE: ${targetRole}` : '',
        targetCompany ? `TARGET COMPANY: ${targetCompany}` : '',
        formData.summary ? `SUMMARY:\n${formData.summary}` : '',
        formData.experience ? `EXPERIENCE:\n${String(formData.experience).slice(0, 2500)}` : '',
        formData.education ? `EDUCATION:\n${formData.education}` : '',
        formData.skills ? `SKILLS: ${formData.skills}` : '',
        formData.certifications ? `CERTIFICATIONS: ${formData.certifications}` : '',
        jobDescription ? `JOB DESCRIPTION:\n${jobDescription}` : '',
      ].filter(Boolean).join('\n');
    } else {
      if (!existingCvText || existingCvText.length < 20) {
        return jsonNoStore({ error: 'CV content is too short to generate.' }, 400);
      }
      systemPrompt = `Turn these notes into a factual CV that sounds like the candidate wrote it. Do not invent employers, dates, or metrics. Return ONLY the CV text. ${langInstruction}
${CV_WRITER_RULES}
${HUMAN_WRITING_RULES}
${CV_SECTION_FORMAT}`;
      userPrompt = `Create a CV from this information${targetRole ? ` for ${targetRole}` : ''}${targetCompany ? ` at ${targetCompany}` : ''}:\n\n${existingCvText}${jobDescription ? `\n\nJOB DESCRIPTION:\n${jobDescription}` : ''}`;
    }

    const raw = await completeChat(apiKey, {
      system: systemPrompt,
      user: userPrompt,
      temperature: HUMAN_SAMPLING.temperature,
      top_p: HUMAN_SAMPLING.top_p,
      maxTokens: 1800,
    });
    const cv = sanitizeAiText(raw);
    if (!cv) {
      return jsonNoStore({ success: false, error: AI_BUSY_MESSAGE }, 500);
    }

    const skillList = Array.isArray(body.skills)
      ? body.skills.map((item) => String(item)).filter(Boolean)
      : String(formData.skills || '').split(/[,|\n]+/).map((item) => item.trim()).filter(Boolean);
    const match = scoreOpportunity(
      {
        skills: skillList,
        experience: textOf(body.experience || formData.experience, 80),
        hourlyRate: Number(body.hourlyRate) || undefined,
      },
      targetRole,
      jobDescription || existingCvText,
    );
    const score = match.complete ? match.matchScore : 0;

    return jsonNoStore({
      success: true,
      cv,
      proposal: cv,
      ...guestPublicFields(quota),
      match_score: score,
      matchScore: score,
      matchLabel: match.complete ? matchBand(score) : 'Add skills',
      strengths: match.matchedSkills.slice(0, 6),
      gaps: match.missingSkills.slice(0, 6),
      matchedSkills: match.matchedSkills,
      missingSkills: match.missingSkills,
      requiredSkills: match.requiredSkills,
      onboardingRequired: !match.complete,
      matchMessage: match.message || '',
    }, 200, guestSuccessHeaders(req, quota));
  } catch (error: unknown) {
    const err = error as { message?: string; response?: { data?: unknown } };
    console.error('API route caught error:', err?.message || error, err?.response?.data ?? null);
    return jsonNoStore({ success: false, error: AI_BUSY_MESSAGE }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
