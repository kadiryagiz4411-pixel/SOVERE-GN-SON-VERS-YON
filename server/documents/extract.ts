/**
 * POST /api/documents/extract
 * Authenticated B2B stored-document extraction, including OCR for scanned PDF pages.
 * The caller JWT is used for every database and storage read. Client-supplied paths are ignored.
 */
import { jsonNoStore, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { authenticateRequest, readBearerToken } from '../_lib/authUser.js';
import { firstEnv } from '../_lib/env.js';
import { isB2BEntitled } from '../_lib/aiCredits.js';
import { checkRateLimit, clientAddressKey } from '../_lib/rateLimit.js';
import { readBoundedJson } from '../_lib/requestBody.js';
import { extractStoredDocumentDetailed, pathBelongsToOrganization } from '../_lib/documentExtract.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const MAX_BODY_BYTES = 8 * 1024;
const EXTRACT_RATE = { limit: 20, windowMs: 60_000 };

export interface DocumentExtractDeps {
  authenticate?: typeof authenticateRequest;
  loadCallerProfile?: (userId: string, token: string) => Promise<Record<string, unknown> | null>;
  loadEvaluation?: (evaluationId: string, orgId: string, token: string) => Promise<{ cv_storage_path: string | null } | null>;
  downloadDocument?: (path: string, token: string) => Promise<ArrayBuffer | null>;
  extract?: typeof extractStoredDocumentDetailed;
}

function supabaseConfig() {
  return {
    url: firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, ''),
    anon: firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY'),
  };
}

async function userRest(path: string, token: string): Promise<Response | null> {
  const { url, anon } = supabaseConfig();
  if (!url || !anon) return null;
  return fetch(`${url}${path}`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon, Accept: 'application/json' },
  });
}

async function defaultLoadProfile(userId: string, token: string): Promise<Record<string, unknown> | null> {
  const res = await userRest(
    `/rest/v1/profiles?select=user_id,org_id,role,is_admin,legacy_lifetime_tier,subscription_status,past_due_since,b2b_subscription_status,trial_ends_at,is_trial_active,b2b_access,plan_type,subscription_tier,subscription_plan,plan_tier&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
    token,
  );
  if (!res?.ok) return null;
  const rows = await res.json().catch(() => []) as Array<Record<string, unknown>>;
  return rows[0] || null;
}

async function defaultLoadEvaluation(evaluationId: string, orgId: string, token: string) {
  const res = await userRest(
    `/rest/v1/candidate_evaluations?select=id,organization_id,cv_storage_path&id=eq.${encodeURIComponent(evaluationId)}&organization_id=eq.${encodeURIComponent(orgId)}&limit=1`,
    token,
  );
  if (!res?.ok) return null;
  const rows = await res.json().catch(() => []) as Array<{ cv_storage_path?: string | null }>;
  return rows[0] ? { cv_storage_path: rows[0].cv_storage_path ?? null } : null;
}

async function defaultDownload(path: string, token: string): Promise<ArrayBuffer | null> {
  const { url, anon } = supabaseConfig();
  if (!url || !anon) return null;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${url}/storage/v1/object/organization-cvs/${encoded}`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!res.ok) return null;
  return res.arrayBuffer();
}

export function createDocumentExtractHandler(deps: DocumentExtractDeps = {}) {
  return async function handle(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return preflight();
    if (req.method !== 'POST') return jsonNoStore({ error: 'method_not_allowed', message: 'Use POST.' }, 405);

    const limited = checkRateLimit(`documents-extract:${clientAddressKey(req)}`, EXTRACT_RATE);
    if (!limited.allowed) return jsonNoStore({ error: 'rate_limited', message: 'Please wait a minute and try again.' }, 429);

    const auth = await (deps.authenticate || authenticateRequest)(req);
    if (auth.kind === 'none' || auth.kind === 'invalid') {
      return jsonNoStore({ error: 'auth_required', message: 'Please sign in to continue.' }, 401);
    }
    if (auth.kind === 'unavailable') {
      return jsonNoStore({ error: 'auth_unavailable', message: 'Please try again shortly.' }, 503);
    }

    const token = readBearerToken(req).token;
    if (!token) return jsonNoStore({ error: 'auth_required', message: 'Please sign in to continue.' }, 401);

    const parsed = await readBoundedJson(req, MAX_BODY_BYTES);
    if (parsed.ok === false) return parsed.response;
    const evaluationId = typeof parsed.body.evaluation_id === 'string' ? parsed.body.evaluation_id.trim() : '';
    const orgId = typeof parsed.body.org_id === 'string' ? parsed.body.org_id.trim() : '';
    if (!evaluationId || !orgId) return jsonNoStore({ error: 'missing_fields', message: 'Missing required fields.' }, 400);

    const profile = await (deps.loadCallerProfile || defaultLoadProfile)(auth.userId, token);
    if (!profile) return jsonNoStore({ error: 'profile_unavailable', message: 'Your account could not be verified.' }, 503);
    if (!isB2BEntitled(profile, auth.email, auth.emailConfirmed)) {
      return jsonNoStore({ error: 'b2b_required', message: 'This document extract requires an organization account.' }, 403);
    }
    if (String(profile.org_id || '') !== orgId) {
      return jsonNoStore({ error: 'forbidden_org', message: 'This document does not belong to your organization.' }, 403);
    }

    const evaluation = await (deps.loadEvaluation || defaultLoadEvaluation)(evaluationId, orgId, token);
    const storagePath = evaluation?.cv_storage_path || '';
    if (!evaluation || !pathBelongsToOrganization(storagePath, orgId)) {
      return jsonNoStore({ error: 'document_unavailable', message: 'The uploaded document could not be loaded.' }, 409);
    }

    const bytes = await (deps.downloadDocument || defaultDownload)(storagePath, token);
    if (!bytes) return jsonNoStore({ error: 'document_unavailable', message: 'The uploaded document could not be loaded.' }, 409);

    try {
      const extracted = await (deps.extract || extractStoredDocumentDetailed)(bytes, storagePath);
      return jsonNoStore({
        success: true,
        text: extracted.text,
        extraction: extracted.extraction,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'document_unreadable';
      const status = code === 'ocr_timeout' ? 504 : 409;
      return jsonNoStore({
        error: code,
        message: code === 'ocr_timeout'
          ? 'Reading this scanned document took too long. Please try again or upload a clearer file.'
          : 'The uploaded document could not be read.',
      }, status);
    }
  };
}

const handle = createDocumentExtractHandler();

export default exposeApi(handle);
