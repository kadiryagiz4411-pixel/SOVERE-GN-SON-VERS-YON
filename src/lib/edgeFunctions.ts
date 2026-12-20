import { supabase, getSupabaseUrl, getSupabaseAnonKey } from '@/integrations/supabase/client';
import { resolveOpenAIKey } from '@/lib/apiKeyResolver';
import { postLiveCv, readGeneratedText } from '@/lib/liveGenerate';
import { isLegacyPaidEdgeFunction, paidOperationError, PAID_OPERATION_MESSAGES } from '@/lib/paidOperations';

export interface EdgeInvokeResult<T> {
  data: T | null;
  error: string | null;
  status: number;
  functionName: string;
  /** True when a 401 means "sign in to continue" (anonymous quota reached). */
  gate?: boolean;
}

function functionsBaseUrl(): string {
  return getSupabaseUrl();
}

function anonKey(): string {
  return getSupabaseAnonKey();
}

export async function invokeEdgeJson<T>(
  functionName: string,
  body: unknown,
  fallbacks: string[] = [],
): Promise<EdgeInvokeResult<T>> {
  const names = [functionName, ...fallbacks.filter(name => name && name !== functionName)];
  let lastStatus = 0;
  let lastError = 'Edge function request failed';
  let lastName = functionName;

  // Paid AI work must run on the verified Vercel API only. A legacy paid Edge
  // Function is refused before any network call, as primary or as a fallback.
  const blocked = names.find(isLegacyPaidEdgeFunction);
  if (blocked) {
    console.error(`[SOVEREIGN_ERR] edge:${blocked} is a legacy paid AI function and is blocked on the client.`);
    return { data: null, error: PAID_OPERATION_MESSAGES.disabled, status: 0, functionName: blocked };
  }

  for (const name of names) {
    lastName = name;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const base = functionsBaseUrl();
      if (!base) {
        const msg = 'AI engine is currently updating. Please try again in a few moments.';
        console.error('[SOVEREIGN_ERR] edgeFunctions: ' + msg);
        return { data: null, error: msg, status: 0, functionName: name };
      }

      // Diagnostic — surfaces auth state and key availability in console.
      console.log('[Auth Check]', { component: 'edgeFunctions', functionName: name, userId: sessionData.session?.user?.id, email: sessionData.session?.user?.email, hasSession: !!token });

      // Forward BYOK first, then Vercel VITE_OPENAI_API_KEY, as customApiKey.
      const clientApiKey = resolveOpenAIKey();
      const enrichedBody =
        clientApiKey && typeof body === 'object' && body !== null
          ? { ...(body as Record<string, unknown>), customApiKey: clientApiKey }
          : body;

      console.log('[AI Engine Request]', { functionName: name, hasKey: !!clientApiKey, hasSession: !!token });

      const response = await fetch(`${base}/functions/v1/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey(),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(enrichedBody),
      });

      lastStatus = response.status;

      if (response.status === 404) {
        console.error(`[edge:${name}] 404 — function not found. Trying fallback if available.`, {
          url: `${base}/functions/v1/${name}`,
          fallbacks: names.slice(names.indexOf(name) + 1),
        });
        continue;
      }

      const json = await response.json().catch(() => null);
      if (!response.ok) {
        const errDetail = (json as { error?: string } | null)?.error || `HTTP ${response.status}`;
        console.error(`[SOVEREIGN_ERR] edge:${name} — HTTP ${response.status}:`, errDetail, json);
        return {
          data: null,
          error: errDetail,
          status: response.status,
          functionName: name,
        };
      }

      return { data: json as T, error: null, status: response.status, functionName: name };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const isNetwork = err instanceof TypeError || /fetch|CORS|network/i.test(errMsg);
      const humanMsg = isNetwork
        ? `Connection Timeout — ${name} edge function unreachable. Check your Supabase project is running and VITE_SUPABASE_URL is correct. (${errMsg})`
        : `Edge Function Error (${name}): ${errMsg}`;
      console.error(`[SOVEREIGN_ERR] edge:${name} — network/CORS error:`, errMsg, err);
      lastError = humanMsg;
      lastStatus = 0;
    }
  }

  return { data: null, error: lastError, status: lastStatus, functionName: lastName };
}

/**
 * CV generation and optimisation: the verified Vercel `/api/generate-cv` only.
 * One request. On any failure the operation stops; there is no Edge Function
 * fallback, no browser-side OpenAI call and no retry with a new request id.
 */
export async function invokeCvFunction<T>(body: {
  mode: string;
  targetRole?: string;
  targetCompany?: string;
  jobDescription?: string;
  outputLanguage?: string;
  existingCvText?: string;
  formData?: unknown;
}): Promise<EdgeInvokeResult<T>> {
  const live = await postLiveCv(body as Record<string, unknown>);
  const cvText = readGeneratedText(live.data, ['cv', 'proposal', 'proposalText']);
  if (live.ok && cvText) {
    return {
      data: { ...(live.data as object), cv: cvText } as T,
      error: null,
      status: live.status,
      functionName: 'api/generate-cv',
    };
  }

  if (live.ok) {
    return { data: null, error: PAID_OPERATION_MESSAGES.empty, status: live.status, functionName: 'api/generate-cv' };
  }
  const failure = paidOperationError(
    live.status,
    live.error,
    live.data as { error?: unknown; message?: unknown; gate?: unknown } | null,
  );
  return {
    data: null,
    error: failure.message,
    status: live.status,
    functionName: 'api/generate-cv',
    gate: failure.gate,
  };
}
