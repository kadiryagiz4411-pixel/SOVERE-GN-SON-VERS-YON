/**
 * aiService.ts
 * ──────────────────────────────────────────────────────────────────────────────
 * Cost-optimised hybrid LLM architecture for Sovereign.
 *
 * Stage 1 — gpt-4o-mini (cheap):
 *   Parse JD → extract requirements, skills, ATS keywords.
 *   Results cached in Supabase job_analysis_cache for 7 days.
 *
 * Stage 2 — gpt-4o (premium, on-demand only):
 *   Tailored CV section synthesis, cover letter generation.
 *
 * Token reduction: trimForLLM() applied before every API call.
 */

import { supabase } from '@/integrations/supabase/client';
import { trimForLLM, contentHash } from '@/utils/tokenTrimmer';
import { parseLLMJson } from '@/utils/llmJson';
import { toast } from 'sonner';
import {
  resolveOpenAIKey,
  getActiveApiKey,
  hasByokKeyStored,
  BYOK_STORAGE_KEY,
  aiNotConfiguredMessage,
} from '@/lib/apiKeyResolver';
import { messageForOpenAIStatus, toastOpenAIFailure } from '@/lib/openaiErrors';
import { HUMAN_SAMPLING, CV_WRITER_RULES } from '@/lib/ai/humanVoice';
import { sanitizeAiText } from '@/lib/ai/sanitizer';

// ─── Configuration ────────────────────────────────────────────────────────────

const OPENAI_BASE = 'https://api.openai.com/v1/chat/completions';

/** @deprecated Import BYOK_STORAGE_KEY from @/lib/apiKeyResolver instead. */
export { BYOK_STORAGE_KEY };

/**
 * Resolve the OpenAI API key (BYOK → Vercel VITE_OPENAI_API_KEY).
 * Returns '' when neither is configured (does not throw).
 */
export const getApiKey = (): string => resolveOpenAIKey();

/**
 * Returns true when the user has an active BYOK key stored in localStorage.
 * Components use this to surface the "BYOK ACTIVE" badge.
 */
export const hasByokKey = (): boolean => hasByokKeyStored();

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Stage1Result {
  keywords:          string[];
  must_have_skills:  string[];
  nice_to_have:      string[];
  seniority_level:   string;
  employment_type:   string;
  ats_score_hint:    number;       // 0–100 predicted ATS match
  summary:           string;       // 1-sentence JD summary
  fromCache:         boolean;
  cacheHit?:         boolean;
}

export interface Stage2Result {
  tailored_cv_section: string;
  cover_letter:        string;
  match_score:         number;     // 0–100
  top_improvements:    string[];
}

export interface AISynthesisInput {
  jobDescription: string;
  jobUrl?:        string;
  candidateProfile: {
    name:        string;
    skills:      string[];
    experience:  string;
    targetRole?: string;
  };
}

// ─── Internal: OpenAI fetch wrapper ──────────────────────────────────────────

async function callOpenAI(
  model: string,
  messages: { role: string; content: string }[],
  maxTokens = 800,
  sampling: { temperature?: number; top_p?: number } = { temperature: 0.3, top_p: 0.9 },
): Promise<string> {
  const key = getActiveApiKey();
  if (!key || key === 'dummy-key-to-prevent-crash') {
    toastOpenAIFailure();
    throw new Error(aiNotConfiguredMessage());
  }

  console.log('[AI Engine Request]', { model, hasKey: true, maxTokens });

  const res = await fetch(OPENAI_BASE, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      Authorization:   `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature: sampling.temperature ?? 0.3,
      top_p: sampling.top_p ?? 0.9,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '(no body)');
    const userMsg = messageForOpenAIStatus(res.status, errText);
    console.error('[SOVEREIGN_ERR] callOpenAI:', userMsg);
    toastOpenAIFailure(res.status);
    throw new Error(userMsg);
  }

  const json = await res.json();
  return json.choices?.[0]?.message?.content ?? '';
}

// ─── Stage 1: Cheap parsing + keyword extraction ─────────────────────────────

const STAGE1_SYSTEM = `You are a professional ATS analyst. Extract structured data from job descriptions.
Return ONLY valid JSON. No markdown fences.`;

async function runStage1API(trimmedJD: string): Promise<Stage1Result> {
  const prompt = `Analyse this job description and return a JSON object with these exact keys:
{
  "keywords": ["string"],
  "must_have_skills": ["string"],
  "nice_to_have": ["string"],
  "seniority_level": "junior|mid|senior|lead|executive",
  "employment_type": "full_time|part_time|contract|freelance",
  "ats_score_hint": 70,
  "summary": "one sentence"
}

Job Description:
${trimmedJD}`;

  const raw = await callOpenAI(
    'gpt-4o-mini',
    [
      { role: 'system',  content: STAGE1_SYSTEM },
      { role: 'user',    content: prompt },
    ],
    600,
  );

  try {
    const parsed = parseLLMJson<Stage1Result>(raw);
    return { ...parsed, fromCache: false, cacheHit: false };
  } catch (parseErr) {
    console.error('[SOVEREIGN_ERR] runStage1API: failed to parse LLM JSON response', parseErr, '\nRaw response:', raw.slice(0, 300));
    return {
      keywords: [], must_have_skills: [], nice_to_have: [],
      seniority_level: 'mid', employment_type: 'full_time',
      ats_score_hint: 50, summary: 'Could not parse job description.',
      fromCache: false,
    };
  }
}

// ─── Cache helpers ────────────────────────────────────────────────────────────

async function getCachedStage1(hash: string): Promise<Stage1Result | null> {
  const { data, error } = await supabase
    .from('job_analysis_cache')
    .select('stage1_result, hit_count')
    .eq('content_hash', hash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (error || !data) return null;

  // Increment hit counter (fire-and-forget)
  supabase
    .from('job_analysis_cache')
    .update({ hit_count: ((data as any).hit_count ?? 0) + 1 })
    .eq('content_hash', hash)
    .then(() => {});

  return { ...(data as any).stage1_result, fromCache: true, cacheHit: true };
}

async function saveStage1Cache(
  hash: string, trimmedJD: string, result: Stage1Result, jobUrl?: string,
): Promise<void> {
  const { fromCache: _f, cacheHit: _c, ...toStore } = result;
  await supabase.from('job_analysis_cache').upsert({
    content_hash:  hash,
    job_url:       jobUrl ?? null,
    raw_snippet:   trimmedJD.slice(0, 500),
    stage1_result: toStore,
    model_used:    'gpt-4o-mini',
    expires_at:    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  }, { onConflict: 'content_hash' });
}

// ─── Public: analyseJobDescription (Stage 1) ─────────────────────────────────

/**
 * Parses a job description using gpt-4o-mini.
 * Returns cached result if the same JD was seen within the last 7 days.
 */
export async function analyseJobDescription(
  rawJobText: string,
  jobUrl?: string,
): Promise<Stage1Result> {
  // Trim to reduce tokens
  const { trimmed } = trimForLLM(rawJobText, 4_000);

  // Cache lookup
  const hash = await contentHash(trimmed);
  const cached = await getCachedStage1(hash);
  if (cached) return cached;

  // API call
  const result = await runStage1API(trimmed);

  // Persist to cache (fire-and-forget)
  saveStage1Cache(hash, trimmed, result, jobUrl).catch(() => {});

  return result;
}

// ─── Stage 2: Premium synthesis ──────────────────────────────────────────────

const STAGE2_SYSTEM = `Write as the candidate. Two-sentence summary. Action-first bullets: broken → done → changed.
${CV_WRITER_RULES}
Return ONLY valid JSON. No markdown fences.`;

/**
 * Generates a tailored CV section and cover letter using gpt-4o.
 * Only called after Stage 1 has confirmed a viable match.
 *
 * @param input     Candidate profile + already-trimmed JD
 * @param stage1    Stage 1 result (used to inject keywords efficiently)
 */
export async function synthesiseCVAndLetter(
  input: AISynthesisInput,
  stage1: Stage1Result,
): Promise<Stage2Result> {
  const { trimmed } = trimForLLM(input.jobDescription, 3_000);

  const prompt = `Generate tailored career content for this candidate and job.

CANDIDATE:
Name: ${input.candidateProfile.name}
Skills: ${(input.candidateProfile.skills ?? []).join(', ')}
Experience: ${input.candidateProfile.experience?.slice(0, 800) ?? 'Not provided'}

JOB SUMMARY: ${stage1.summary}
REQUIRED KEYWORDS TO INCLUDE: ${stage1.must_have_skills.slice(0, 10).join(', ')}
SENIORITY: ${stage1.seniority_level}

JOB DESCRIPTION (trimmed):
${trimmed}

Return JSON with:
{
  "tailored_cv_section": "2-3 bullet points for the CV summary / skills section",
  "cover_letter": "3-paragraph cover letter (opening, value proof, closing CTA)",
  "match_score": 82,
  "top_improvements": ["improvement 1", "improvement 2", "improvement 3"]
}`;

  const raw = await callOpenAI(
    'gpt-4o',
    [
      { role: 'system', content: STAGE2_SYSTEM },
      { role: 'user',   content: prompt },
    ],
    1200,
    HUMAN_SAMPLING,
  );

  try {
    const parsed = parseLLMJson<Stage2Result>(raw);
    return {
      ...parsed,
      tailored_cv_section: sanitizeAiText(parsed.tailored_cv_section || ''),
      cover_letter: sanitizeAiText(parsed.cover_letter || ''),
      top_improvements: (parsed.top_improvements || []).map((item) => sanitizeAiText(String(item))),
    };
  } catch {
    return {
      tailored_cv_section: sanitizeAiText(raw.slice(0, 500)),
      cover_letter:        '',
      match_score:         stage1.ats_score_hint,
      top_improvements:    [],
    };
  }
}

// ─── Full pipeline (Stage 1 + Stage 2) ───────────────────────────────────────

/**
 * Convenience wrapper: runs both stages in sequence.
 * Stage 1 is cached; Stage 2 always calls gpt-4o.
 */
export async function runFullPipeline(input: AISynthesisInput): Promise<{
  stage1: Stage1Result;
  stage2: Stage2Result;
}> {
  const stage1 = await analyseJobDescription(input.jobDescription, input.jobUrl);
  const stage2 = await synthesiseCVAndLetter(input, stage1);
  return { stage1, stage2 };
}

// ─── Sovereign Core-Generation Wrapper ───────────────────────────────────────

import { invokeCvFunction } from '@/lib/edgeFunctions';
import { runPaidProposal, PAID_OPERATION_MESSAGES } from '@/lib/paidOperations';

export interface SovereignGeneratePayload {
  /** Authenticated user ID (used for server-side credit deduction). */
  userId: string;
  /** The main text input — job description for proposals, CV text for CV generation. */
  prompt: string;
  /** Generation type. */
  type: 'cv' | 'proposal';
  /** Any additional params passed through to the edge function. */
  [key: string]: unknown;
}

export interface SovereignGenerateResult {
  success: boolean;
  /** Always false: paid operations have no fallback path (kept for caller compatibility). */
  fallback: boolean;
  /** Raw verified-API response on success. */
  data?: unknown;
  /** Human-readable error message on failure. */
  content?: string;
  /** Machine-readable error for logging. */
  error?: string;
}

// Paid CV generation and proposal fallbacks (Edge Function / browser OpenAI) were removed in Phase 1.1.

// The browser-side ATS fallback (direct OpenAI call after a refused ats-teaser request) was removed.

/**
 * Resilient wrapper for Sovereign's paid core generation (proposal / CV).
 *
 * One request to the verified Vercel API (/api/proposal or /api/generate-cv),
 * which authenticates the caller and reserves/settles credits on the server.
 * When that request fails for any reason (401, 402, 409, 429, 5xx, timeout,
 * network) the operation stops and a failure is returned: there is no Edge
 * Function fallback, no browser-side OpenAI call and no retry with a new
 * request id.
 */
export async function generateSovereignContent(
  payload: SovereignGeneratePayload,
): Promise<SovereignGenerateResult> {
  try {
    const { userId: _u, prompt, type, ...rest } = payload;

    if (type === 'cv') {
      const result = await invokeCvFunction<{ cv?: string; error?: string }>({
        mode: 'generate-from-text',
        existingCvText: prompt,
        ...rest,
      });
      const cv = (result.data as { cv?: string } | null)?.cv;
      if (result.error || !result.data || !cv) {
        const message = result.error ?? PAID_OPERATION_MESSAGES.empty;
        console.error('[generateSovereignContent:cv] verified API failed; no fallback is attempted', result.status);
        return { success: false, fallback: false, content: message, error: message };
      }
      const cvText = sanitizeAiText(String(cv));
      return { success: true, fallback: false, data: { ...(result.data as object), cv: cvText } };
    }

    const { text, data } = await runPaidProposal({ jobDescription: prompt, ...rest });
    return { success: true, fallback: false, data: { ...data, proposal: sanitizeAiText(text) } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[generateSovereignContent] verified API failed; no fallback is attempted', message);
    return { success: false, fallback: false, content: message, error: message };
  }
}
