/**
 * aiService.ts
 *
 * Paid CV and proposal generation use the verified Vercel API only.
 * This module does not call OpenAI from the browser.
 */

import { hasByokKeyStored, BYOK_STORAGE_KEY, resolveOpenAIKey } from '@/lib/apiKeyResolver';
import { sanitizeAiText } from '@/lib/ai/sanitizer';
import { invokeCvFunction } from '@/lib/edgeFunctions';
import { runPaidProposal, PAID_OPERATION_MESSAGES } from '@/lib/paidOperations';

/** @deprecated Import BYOK_STORAGE_KEY from @/lib/apiKeyResolver instead. */
export { BYOK_STORAGE_KEY };

/**
 * Resolve the OpenAI API key the browser may forward to the verified API.
 * Returns '' when none is configured (does not throw).
 */
export const getApiKey = (): string => resolveOpenAIKey();

/**
 * Returns true when the user has an active BYOK key stored in localStorage.
 * Components use this to surface the "BYOK ACTIVE" badge.
 */
export const hasByokKey = (): boolean => hasByokKeyStored();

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

/**
 * One request to the verified Vercel API (/api/proposal or /api/generate-cv),
 * which authenticates the caller and reserves/settles credits on the server.
 * When that request fails for any reason the operation stops. There is no
 * Edge Function fallback, no browser-side OpenAI call and no retry with a new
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
