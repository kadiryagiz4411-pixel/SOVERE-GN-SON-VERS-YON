import { safeErrorMessage } from './safeLog.js';

/** A single model call never outlives the route's own deadline (see HANDLER_DEADLINE_MS). */
export const OPENAI_REQUEST_TIMEOUT_MS = 40_000;

export async function completeChatDetailed(apiKey: string, opts: {
  system: string;
  user: string;
  model?: string;
  temperature?: number;
  top_p?: number;
  maxTokens?: number;
  json?: boolean;
}): Promise<{ text: string; finishReason: string }> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(OPENAI_REQUEST_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: opts.model || 'gpt-4o-mini',
      temperature: opts.temperature ?? 0.78,
      top_p: opts.top_p ?? 0.92,
      max_tokens: opts.maxTokens ?? 900,
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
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
    const err = new Error(`OpenAI API error: ${res.status} ${res.statusText}`) as Error & {
      response?: { data?: unknown };
    };
    err.response = { data: errorData };
    throw err;
  }

  const data = await res.json() as { choices?: Array<{ finish_reason?: string; message?: { content?: string } }> };
  const choice = data.choices?.[0];
  return {
    text: String(choice?.message?.content || '').trim(),
    finishReason: String(choice?.finish_reason || ''),
  };
}

export async function completeChat(apiKey: string, opts: {
  system: string;
  user: string;
  model?: string;
  temperature?: number;
  top_p?: number;
  maxTokens?: number;
  json?: boolean;
}): Promise<string> {
  const result = await completeChatDetailed(apiKey, opts);
  return result.text;
}

export function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const match = raw.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
