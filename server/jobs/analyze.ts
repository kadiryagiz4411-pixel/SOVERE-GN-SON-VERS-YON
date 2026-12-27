/**
 * POST /api/jobs/analyze
 * Shared, zero-credit server-side job URL ingestion + normalization +
 * CV comparison / proposal experience matching endpoint.
 *
 * Security:
 * - Rate-limited per IP and per caller.
 * - Rejects invalid/expired Bearer tokens (never downgrades bad tokens to guest).
 * - Uses strict SSRF + DNS rebinding + size + timeout + content-type guards via jobIngestion.ts.
 * - Never forwards caller auth headers or cookies to external job websites.
 * - Never fabricates success when automatic extraction fails; returns structured fallbackRequired=true.
 */
import { jsonNoStore, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { authenticateRequest } from '../_lib/authUser.js';
import { checkRateLimit, clientAddressKey, type RateLimitRule } from '../_lib/rateLimit.js';
import { IP_RATE } from '../_lib/aiPolicy.js';
import { readBoundedJson } from '../_lib/requestBody.js';
import { safeErrorMessage } from '../_lib/safeLog.js';
import {
  JOB_MIN_DESCRIPTION_LENGTH,
  analyzeJobText,
  compareCvWithJob,
  ingestJobUrl,
  matchUserExperienceWithJob,
  validateJobUrlSyntax,
  type IngestJobUrlDeps,
  type JobAnalysisResult,
  type UserExperienceInput,
} from '../_lib/jobIngestion.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };

const USER_ANALYZE_RATE: RateLimitRule = { limit: 30, windowMs: 60_000 };
const GUEST_ANALYZE_RATE: RateLimitRule = { limit: 20, windowMs: 60 * 60_000 };
const MAX_BODY_BYTES = 128 * 1024;

interface AnalyzeRequestBody {
  mode?: 'url' | 'manual';
  workflow?: 'cv' | 'proposal' | 'agency';
  url?: string;
  jobDescription?: string;
  cvText?: string;
  userProfile?: UserExperienceInput;
}

function asString(value: unknown, max = 16_000): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function parseUserProfile(raw: unknown, cvText: string): UserExperienceInput {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const skills = Array.isArray(rec.skills)
    ? rec.skills.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 30)
    : [];
  const rawProjects = Array.isArray(rec.portfolioProjects) ? rec.portfolioProjects : [];
  const portfolioProjects = rawProjects
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, 12)
    .map((p) => ({
      title: asString(p.title, 120),
      description: asString(p.description, 400),
      outcome: asString(p.outcome, 300),
      url: asString(p.url, 300),
    }));
  const rateNum = typeof rec.hourlyRate === 'number' && Number.isFinite(rec.hourlyRate) && rec.hourlyRate > 0
    ? rec.hourlyRate
    : null;

  return {
    fullName: asString(rec.fullName, 120) || null,
    profession: asString(rec.profession, 120) || null,
    bio: asString(rec.bio, 1200) || null,
    skills,
    experience: asString(rec.experience, 5000) || null,
    portfolioProjects,
    cvText: cvText || asString(rec.cvText, 12_000) || null,
    hourlyRate: rateNum,
  };
}

export interface JobAnalyzeHandlerDeps extends IngestJobUrlDeps {
  authenticateRequest?: typeof authenticateRequest;
  checkRateLimit?: typeof checkRateLimit;
}

export function createJobAnalyzeHandler(deps: JobAnalyzeHandlerDeps = {}) {
  const authFn = deps.authenticateRequest ?? authenticateRequest;
  const rateLimitFn = deps.checkRateLimit ?? checkRateLimit;
  return async function handleRequest(req: Request): Promise<Response> {
    const method = String(req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS' || req.headers.get('access-control-request-method')) {
      return preflight();
    }
    if (method === 'GET' || method === 'HEAD') {
      return jsonNoStore({
        ok: true,
        success: true,
        service: 'jobs-analyze',
        message: 'Sovereign Job Analysis API is LIVE.',
      });
    }
    if (method !== 'POST') {
      return jsonNoStore({ success: false, error: 'Method not allowed' }, 405);
    }

    // 1. IP flood protection
    const ipKey = clientAddressKey(req);
    const ipDecision = rateLimitFn(`ip:${ipKey}`, IP_RATE);
    if (!ipDecision.allowed && 'retryAfterSec' in ipDecision) {
      return jsonNoStore(
        {
          success: false,
          code: 'rate_limited',
          error: 'Too many requests. Please wait a moment and try again.',
          retryAfterSec: ipDecision.retryAfterSec,
        },
        429,
        { 'Retry-After': String(ipDecision.retryAfterSec) },
      );
    }

    // 2. Bounded JSON body
    const parsedBody = await readBoundedJson(req, MAX_BODY_BYTES);
    if (!parsedBody.ok && 'response' in parsedBody) {
      return parsedBody.response;
    }
    const body = (parsedBody.ok ? parsedBody.body : {}) as AnalyzeRequestBody;

    // 3. Optional caller authentication (strict: invalid Bearer token NEVER downgrades to guest)
    const auth = await authFn(req);
    if (auth.kind === 'invalid') {
      return jsonNoStore(
        { success: false, code: 'auth_expired', error: 'Your session expired. Please sign in again to continue.' },
        401,
      );
    }
    if (auth.kind === 'unavailable') {
      return jsonNoStore(
        { success: false, code: 'auth_unavailable', error: 'Authentication service is temporarily unavailable. Please try again.' },
        503,
      );
    }

    // 4. Per-caller rate limit
    const callerKey = auth.kind === 'user' ? `job-analyze:user:${auth.userId}` : `job-analyze:guest:${ipKey}`;
    const callerRule = auth.kind === 'user' ? USER_ANALYZE_RATE : GUEST_ANALYZE_RATE;
    const callerDecision = rateLimitFn(callerKey, callerRule);
    if (!callerDecision.allowed && 'retryAfterSec' in callerDecision) {
      return jsonNoStore(
        {
          success: false,
          code: 'rate_limited',
          error: 'Rate limit reached for job analysis. Please wait a moment before trying again.',
          retryAfterSec: callerDecision.retryAfterSec,
        },
        429,
        { 'Retry-After': String(callerDecision.retryAfterSec) },
      );
    }

    try {
      const workflow: 'cv' | 'proposal' | 'agency' = body.workflow === 'proposal'
        ? 'proposal'
        : body.workflow === 'agency'
          ? 'agency'
          : 'cv';
      const rawUrl = asString(body.url, 2048);
      const rawManualDesc = asString(body.jobDescription, 14_000);
      const cvText = asString(body.cvText, 14_000);
      const mode: 'url' | 'manual' = body.mode === 'manual' || (!rawUrl && Boolean(rawManualDesc)) ? 'manual' : 'url';

      let analysis: JobAnalysisResult;

      if (mode === 'url') {
        if (!rawUrl) {
          return jsonNoStore(
            {
              success: false,
              code: 'invalid_url',
              error: 'Please paste a job listing URL to analyze.',
              fallbackRequired: false,
            },
            400,
          );
        }

        const outcome = await ingestJobUrl(rawUrl, deps);
        if (outcome.ok === false) {
          const status = outcome.code === 'invalid_url' || outcome.code === 'unsupported_protocol' || outcome.code === 'ssrf_blocked'
            ? 400
            : 422;
          return jsonNoStore(
            {
              success: false,
              code: outcome.code,
              error: outcome.message,
              fallbackRequired: outcome.fallbackRequired,
              sourceUrl: outcome.sourceUrl,
              ...(outcome.httpStatus ? { httpStatus: outcome.httpStatus } : {}),
            },
            status,
          );
        }
        analysis = outcome.analysis;
      } else {
        if (rawManualDesc.length < JOB_MIN_DESCRIPTION_LENGTH) {
          return jsonNoStore(
            {
              success: false,
              code: 'empty_description',
              error: 'Please paste the full job description (at least 40 characters) so Sovereign can analyze it.',
              fallbackRequired: true,
              sourceUrl: rawUrl || null,
            },
            400,
          );
        }

        // Preserve valid public URL reference if supplied alongside manual fallback text
        let safeSourceUrl: string | null = null;
        if (rawUrl) {
          const syntax = validateJobUrlSyntax(rawUrl);
          safeSourceUrl = syntax.ok ? syntax.url.href : null;
        }

        analysis = analyzeJobText({
          jobDescription: rawManualDesc,
          sourceUrl: safeSourceUrl,
          finalUrl: safeSourceUrl,
          extractionMode: 'manual',
        });
      }

      const cvComparison = workflow !== 'agency' && cvText.length >= 20 ? compareCvWithJob(cvText, analysis) : null;
      const experienceMatch = workflow === 'proposal' || (workflow !== 'agency' && Boolean(body.userProfile))
        ? matchUserExperienceWithJob(parseUserProfile(body.userProfile, cvText), analysis)
        : null;

      return jsonNoStore({
        success: true,
        analysis,
        cvComparison,
        experienceMatch,
      });
    } catch (err: unknown) {
      console.error('[jobs/analyze] error:', safeErrorMessage(err));
      return jsonNoStore(
        {
          success: false,
          code: 'analysis_error',
          error: 'Could not analyze that job listing right now. You can paste the job description manually to continue.',
          fallbackRequired: true,
        },
        500,
      );
    }
  };
}

const api = exposeApi(createJobAnalyzeHandler());
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
