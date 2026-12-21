/**
 * POST /api/batch/evaluate
 * Server-side multi-CV document analysis for Sovereign Agency (AI CV Intelligence & Job Requirements Analysis).
 *
 * For every uploaded document the response carries an evidence report: what the document states (skills,
 * experience, qualifications) and, for each job requirement the customer wrote, the excerpts that mention it
 * or a plain statement that nothing was found in the document. The route never scores, ranks, sorts,
 * categorizes, shortlists or rejects anyone: documents come back in the order they were sent, and the report
 * contains no hiring label, no overall figure and no risk or authenticity label.
 *
 * The model output is untrusted. Every excerpt is checked against the document text here (see
 * evidenceReport.ts) and the status of each requirement is decided from the verified excerpts only. Where the
 * model is unavailable the report is built by searching the document text, and it is labelled as such.
 *
 * Requires a verified account with a B2B / Enterprise entitlement, accepts at most MAX_BATCH_CANDIDATES
 * documents with bounded field sizes, and is rate limited (see server/_lib/aiGate.ts).
 */
import { preflight, json } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { getOpenAIApiKey, AI_BUSY_MESSAGE } from '../_lib/openai.js';
import { runWithGate } from '../_lib/aiGate.js';
import { aiNotConfiguredResponse } from '../_lib/aiFailure.js';
import { MAX_BATCH_CANDIDATES, MAX_BATCH_JOB_CONTEXT } from '../_lib/aiPolicy.js';
import {
  buildExtractionUserPrompt,
  buildTextMatchReport,
  EVIDENCE_EXTRACTION_JSON_SCHEMA,
  EVIDENCE_EXTRACTION_SYSTEM_PROMPT,
  parseRequirements,
  validateAiExtraction,
  type EvidenceReport,
} from '../_lib/evidenceReport.js';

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

type AnalyzedDocument = Candidate & {
  id: string;
  batchId: string;
  report: EvidenceReport;
  analysisSource: 'ai' | 'text_match';
};

/** Concurrent model calls, and the point after which the remaining documents are read without the model. */
const CONCURRENCY = 6;
const MODEL_BUDGET_MS = 40_000;

const TEXT_MATCH_NOTICE =
  'AI extraction was not available for some documents. Their reports were built by searching the document text for each requirement, so they list only text found in the document. They are labelled "Text search only".';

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

/** The text a report is checked against: the document's own text, or what was extracted from it when that is all there is. */
function documentTextOf(c: Candidate): string {
  if (c.rawContent && c.rawContent.length >= 40) return c.rawContent;
  const work = (c.workHistory ?? []).map((w) => [w.role, w.company, w.period].filter(Boolean).join(' ')).filter(Boolean);
  return [c.summary, (c.skills ?? []).join(', '), ...work, c.education].filter(Boolean).join('\n');
}

async function extractWithModel(
  documentText: string,
  requirements: string[],
  jobContext: string,
  apiKey: string,
): Promise<unknown> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0,
      max_tokens: 2000,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'document_evidence_extraction_v1', strict: true, schema: EVIDENCE_EXTRACTION_JSON_SCHEMA },
      },
      messages: [
        { role: 'system', content: EVIDENCE_EXTRACTION_SYSTEM_PROMPT },
        { role: 'user', content: buildExtractionUserPrompt(documentText, requirements, jobContext) },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`OpenAI ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? '';
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('empty model output');
  return JSON.parse(match[0]);
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  return runWithGate(req, { operation: 'batch_evaluate' }, async ({ body }) => {
    // The platform key only: a caller-supplied key is never used for batch analysis.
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
          message: `A batch can contain at most ${MAX_BATCH_CANDIDATES} documents.`,
          maxCandidates: MAX_BATCH_CANDIDATES,
        }, 413);
      }
      const candidates = rawCandidates.map(cleanCandidate);

      const jobContext = str(body.jobContext, MAX_BATCH_JOB_CONTEXT).slice(0, 500);
      const batchId = str(body.batchId, 80);
      // Requirements are only what the customer wrote. None are invented.
      const requirements = parseRequirements(body.requirements);

      const startedAt = Date.now();
      const reports: Array<{ report: EvidenceReport; source: 'ai' | 'text_match' }> = new Array(candidates.length);
      let next = 0;

      const worker = async () => {
        for (;;) {
          const index = next++;
          if (index >= candidates.length) return;
          const c = candidates[index];
          const documentText = documentTextOf(c);
          const input = {
            documentText,
            requirements,
            documentLabel: c.fullName || 'Uploaded document',
            hints: { skills: c.skills, workHistory: c.workHistory },
          };
          if (Date.now() - startedAt < MODEL_BUDGET_MS && documentText.trim().length > 0) {
            try {
              const raw = await extractWithModel(documentText, requirements, jobContext, apiKey);
              reports[index] = { report: validateAiExtraction(raw, input), source: 'ai' };
              continue;
            } catch (err) {
              console.warn('[batch/evaluate] extraction failed', (err as { message?: string })?.message || 'error');
            }
          }
          reports[index] = { report: buildTextMatchReport(input), source: 'text_match' };
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, worker));

      // Same order as received. Nothing here sorts or ranks.
      const documents: AnalyzedDocument[] = candidates.map((c, i) => ({
        ...c,
        id: crypto.randomUUID(),
        batchId,
        report: reports[i].report,
        analysisSource: reports[i].source,
      }));

      const textMatchCount = documents.filter((d) => d.analysisSource === 'text_match').length;
      const source = textMatchCount === 0 ? 'ai' : textMatchCount === documents.length ? 'heuristic' : 'mixed';
      return json({
        success: true,
        documents,
        source,
        aiGenerated: textMatchCount === 0,
        fallback: textMatchCount > 0,
        textMatchCount,
        ...(textMatchCount > 0 ? { message: TEXT_MATCH_NOTICE } : {}),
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
