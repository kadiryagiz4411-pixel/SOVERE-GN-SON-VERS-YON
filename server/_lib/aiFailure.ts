import { AI_BUSY_MESSAGE } from './openai.js';
import { jsonNoStore } from './cors.js';

export type AiFailureCode = 'ai_timeout' | 'ai_rate_limited' | 'ai_error';

export interface AiFailure {
  status: 500 | 503 | 504;
  code: AiFailureCode;
}

/**
 * Classifies a model-provider failure so the client can tell "try again in a moment"
 * (timeout, provider rate limit) from a hard error. The caller never sees provider
 * details. A failed call is never billed: the gate refunds every non-genuine result.
 */
export function classifyAiFailure(error: unknown): AiFailure {
  const err = error as { name?: string; message?: string; response?: { status?: number } } | null;
  const name = String(err?.name || '');
  const message = String(err?.message || '');
  if (name === 'TimeoutError' || name === 'AbortError' || /timed? ?out|aborted/i.test(message)) {
    return { status: 504, code: 'ai_timeout' };
  }
  if (/\b429\b/.test(message) || err?.response?.status === 429) {
    return { status: 503, code: 'ai_rate_limited' };
  }
  return { status: 500, code: 'ai_error' };
}

export function aiFailureResponse(error: unknown): Response {
  const { status, code } = classifyAiFailure(error);
  return jsonNoStore(
    { success: false, error: AI_BUSY_MESSAGE, code, retryable: code !== 'ai_error' },
    status,
    status === 503 ? { 'Retry-After': '30' } : undefined,
  );
}
/**
 * The platform has no usable model key. This is a server configuration problem, not a
 * transient outage, so it is a 503 with a stable code, it is never billed (the gate
 * refunds every non-200), and it never names or echoes any secret value.
 */
export function aiNotConfiguredResponse(): Response {
  return jsonNoStore(
    {
      success: false,
      error: 'ai_not_configured',
      code: 'ai_not_configured',
      message: 'AI generation is not configured on this server. You were not charged. Please contact support.',
      retryable: false,
    },
    503,
  );
}