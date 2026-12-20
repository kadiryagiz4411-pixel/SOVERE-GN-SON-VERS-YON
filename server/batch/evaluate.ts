/**
 * POST /api/batch/evaluate
 * Server-side multi-CV evaluation for the B2B recruiter tools.
 *
 * Requires a verified account with a B2B / Enterprise entitlement, accepts at
 * most MAX_BATCH_CANDIDATES candidates with bounded field sizes, and is rate
 * limited (see server/_lib/aiGate.ts). Scores that were not produced by the
 * model are labelled `scoreSource: 'heuristic'`; the response says whether it is
 * fully AI generated, mixed, or entirely heuristic. Heuristic scores are never
 * presented as AI output.
 */
import { preflight, json } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { getOpenAIApiKey, AI_BUSY_MESSAGE } from '../_lib/openai.js';
import { runWithGate } from '../_lib/aiGate.js';
import { aiNotConfiguredResponse } from '../_lib/aiFailure.js';
import { MAX_BATCH_CANDIDATES, MAX_BATCH_JOB_CONTEXT } from '../_lib/aiPolicy.js';
import { HEURISTIC_FALLBACK_NOTICE } from '../_lib/fallbackMeta.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

type Candidate = {
  fullName?: string;
  title?: string;
  email?: string;
  location?: string;
  experienceYears?: number;
  photoUrl?: string;
  summary?: string;
  skills?: string[];
  workHistory?: Array<{ role?: string; company?: string; period?: string }>;
  education?: string;
  rawContent?: string;
};

type RankedCandidate = Candidate & {
  id: string;
  batchId: string;
  rankPosition: number;
  overallScore: number;
  whyThisCandidate: string;
  keyStrengths: string[];
  missingSkills: string[];
  recommendation: 'Top Pick' | 'Strong Fit' | 'Moderate Fit' | 'Not Recommended';
  scoreSource: 'ai' | 'heuristic';
};

const BATCH_SIZE = 10;

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function strList(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => str(item, maxLen)).filter(Boolean).slice(0, maxItems);
}

/** Whitelist and bound every field; the model prompt and the response only ever see this shape. */
function cleanCandidate(raw: unknown): Candidate {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const years = Number(c.experienceYears);
  const photo = str(c.photoUrl, 2000);
  return {
    fullName: str(c.fullName, 120),
    title: str(c.title, 160),
    email: str(c.email, 160),
    location: str(c.location, 160),
    experienceYears: Number.isFinite(years) ? Math.max(0, Math.min(60, years)) : 0,
    photoUrl: /^(https?:|data:image\/)/i.test(photo) ? photo : '',
    summary: str(c.summary, 1000),
    skills: strList(c.skills, 30, 60),
    workHistory: Array.isArray(c.workHistory)
      ? c.workHistory.slice(0, 10).map((w) => {
        const item = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
        return { role: str(item.role, 120), company: str(item.company, 120), period: str(item.period, 60) };
      })
      : [],
    education: str(c.education, 300),
    rawContent: str(c.rawContent, 6000),
  };
}

function heuristicScore(c: Candidate): number {
  let score = 40;
  score += Math.min(20, (c.experienceYears ?? 0) * 2);
  score += Math.min(20, (c.skills?.length ?? 0) * 2);
  if (c.education) score += 5;
  if ((c.workHistory?.length ?? 0) > 0) score += 10;
  if (c.summary && c.summary.length > 100) score += 5;
  return Math.min(95, score);
}

function parseEvaluations(raw: string): Array<{
  candidateIndex: number;
  overallScore: number;
  whyThisCandidate: string;
  keyStrengths: string[];
  missingSkills: string[];
  recommendation: RankedCandidate['recommendation'];
}> {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]) as { evaluations?: unknown[] };
    if (!Array.isArray(parsed.evaluations)) return [];
    return parsed.evaluations.map((item) => {
      const ev = (item ?? {}) as Record<string, unknown>;
      const rec = String(ev.recommendation ?? 'Moderate Fit');
      const allowed: RankedCandidate['recommendation'][] = [
        'Top Pick', 'Strong Fit', 'Moderate Fit', 'Not Recommended',
      ];
      return {
        candidateIndex: Number(ev.candidateIndex ?? 0),
        overallScore: Math.max(0, Math.min(100, Number(ev.overallScore ?? 50))),
        whyThisCandidate: String(ev.whyThisCandidate ?? '').slice(0, 1200),
        keyStrengths: Array.isArray(ev.keyStrengths) ? ev.keyStrengths.map(String).slice(0, 8) : [],
        missingSkills: Array.isArray(ev.missingSkills) ? ev.missingSkills.map(String).slice(0, 8) : [],
        recommendation: (allowed.includes(rec as RankedCandidate['recommendation'])
          ? rec
          : 'Moderate Fit') as RankedCandidate['recommendation'],
      };
    });
  } catch {
    return [];
  }
}

async function evaluateChunk(
  chunk: Candidate[],
  offset: number,
  jobContext: string,
  apiKey: string,
) {
  const contextLine = jobContext
    ? `\nJob/Role Context: ${jobContext.slice(0, 500)}`
    : '\nEvaluate each candidate on general professional excellence, technical depth, and career progression.';

  const candidateSummaries = chunk.map((c, i) => {
    const work = c.workHistory?.map(w => `${w.role} @ ${w.company} (${w.period})`).join('; ') || 'Not specified';
    return `Candidate ${offset + i} (index ${offset + i}):
  Name: ${c.fullName || 'Unknown'}
  Title: ${c.title || 'Professional'}
  Experience: ${c.experienceYears ?? 0} years
  Skills: ${(c.skills ?? []).slice(0, 15).join(', ')}
  Summary: ${(c.summary ?? '').slice(0, 300) || 'N/A'}
  Work History: ${work}
  Education: ${c.education || 'N/A'}`;
  }).join('\n\n');

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    // Chunks run one after another inside the gate's 52 s deadline, so each call is short.
    signal: AbortSignal.timeout(20_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      max_tokens: 2500,
      messages: [
        {
          role: 'system',
          content: `You are an expert senior HR director and talent evaluator.
Evaluate the provided candidates and return ONLY valid JSON. No markdown, no fences.${contextLine}

Return: { "evaluations": [ { "candidateIndex": number, "overallScore": 0-100, "whyThisCandidate": "2-3 sentences", "keyStrengths": ["..."], "missingSkills": ["..."], "recommendation": "Top Pick|Strong Fit|Moderate Fit|Not Recommended" } ] }`,
        },
        {
          role: 'user',
          content: `Evaluate these ${chunk.length} candidates:\n\n${candidateSummaries}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI ${res.status}: ${text.slice(0, 200)}`);
  }

  const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  return parseEvaluations(data.choices?.[0]?.message?.content ?? '');
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  return runWithGate(req, { operation: 'batch_evaluate' }, async ({ body }) => {
    // The platform key only: a caller-supplied key is never used for batch evaluation.
    const apiKey = getOpenAIApiKey();
    if (!apiKey) {
      console.error('CRITICAL: OpenAI API Key could not be resolved from process.env runtime.');
      return aiNotConfiguredResponse();
    }

    try {
      const rawCandidates = Array.isArray(body.candidates) ? body.candidates : [];
      if (rawCandidates.length === 0) {
        return json({ error: 'candidates array is required' }, 400);
      }
      if (rawCandidates.length > MAX_BATCH_CANDIDATES) {
        return json({
          error: 'too_many_candidates',
          message: `A batch can contain at most ${MAX_BATCH_CANDIDATES} candidates.`,
          maxCandidates: MAX_BATCH_CANDIDATES,
        }, 413);
      }
      const candidates = rawCandidates.map(cleanCandidate);

      const jobContext = str(body.jobContext, MAX_BATCH_JOB_CONTEXT);
      const batchId = str(body.batchId, 80);
      const scoreMap = new Map<number, {
        score: number;
        why: string;
        strengths: string[];
        missing: string[];
        rec: RankedCandidate['recommendation'];
        source: 'ai' | 'heuristic';
      }>();

      for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
        const chunk = candidates.slice(i, i + BATCH_SIZE);
        try {
          const evaluations = await evaluateChunk(chunk, i, jobContext, apiKey);
          evaluations.forEach((ev, localIdx) => {
            const reported = Number(ev.candidateIndex);
            const index = reported >= i && reported < i + chunk.length
              ? reported
              : reported >= 0 && reported < chunk.length
                ? i + reported
                : i + localIdx;
            if (index < i || index >= i + chunk.length) return;
            scoreMap.set(index, {
              score: ev.overallScore,
              why: ev.whyThisCandidate,
              strengths: ev.keyStrengths,
              missing: ev.missingSkills,
              rec: ev.recommendation,
              source: 'ai',
            });
          });
        } catch (err) {
          console.warn('[batch/evaluate] chunk failed', (err as { message?: string })?.message || 'error');
        }
      }

      const scored = candidates.map((c, i) => {
        const ev = scoreMap.get(i) ?? {
          score: heuristicScore(c),
          why: `${c.fullName || 'This candidate'} has ${c.experienceYears ?? 0} years of experience. This score is an automatic estimate, not an AI evaluation.`,
          strengths: (c.skills ?? []).slice(0, 3),
          missing: [] as string[],
          rec: 'Moderate Fit' as const,
          source: 'heuristic' as const,
        };
        return { candidate: c, ...ev };
      });
      scored.sort((a, b) => b.score - a.score);

      const rankedCandidates: RankedCandidate[] = scored.map((item, rank) => ({
        ...item.candidate,
        id: crypto.randomUUID(),
        batchId,
        rankPosition: rank + 1,
        overallScore: item.score,
        whyThisCandidate: item.why,
        keyStrengths: item.strengths,
        missingSkills: item.missing,
        recommendation: item.rec,
        scoreSource: item.source,
      }));

      const heuristicCount = rankedCandidates.filter((c) => c.scoreSource === 'heuristic').length;
      const source = heuristicCount === 0 ? 'ai' : heuristicCount === rankedCandidates.length ? 'heuristic' : 'mixed';
      return json({
        success: true,
        rankedCandidates,
        source,
        aiGenerated: heuristicCount === 0,
        fallback: heuristicCount > 0,
        heuristicCount,
        ...(heuristicCount > 0 ? { message: HEURISTIC_FALLBACK_NOTICE } : {}),
      });
    } catch (err) {
      console.error('[batch/evaluate]', (err as { message?: string })?.message || 'error');
      return json({ error: AI_BUSY_MESSAGE }, 503);
    }
  });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
