/**
 * Shared OpenAI client — never throw at import time when the key is missing.
 * Reads process.env.OPENAI_API_KEY first, then Vite / Next public aliases.
 * Uses a lightweight fetch client (no `openai` npm package).
 */

export const OPENAI_DUMMY_KEY = 'dummy-key-to-prevent-crash';

function readProcessEnv(key: string): string {
  try {
    const bag = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return String(bag?.[key] ?? '').trim();
  } catch {
    return '';
  }
}

function readEnvValue(key: string): string {
  const fromProcess = readProcessEnv(key);
  if (fromProcess) return fromProcess;
  try {
    const meta = (typeof import.meta !== 'undefined'
      ? (import.meta.env as Record<string, string | undefined>)
      : {}) as Record<string, string | undefined>;
    const fromMeta = String(meta[key] ?? '').trim();
    if (fromMeta) return fromMeta;
  } catch {
    /* ignore */
  }
  return '';
}

let missingKeyLogged = false;

function cleanKey(value: string): string {
  return String(value || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

export function getOpenAIApiKey(): string {
  // Browser bundles must never read a platform key. Server callers still use OPENAI_API_KEY.
  const browser = typeof window !== 'undefined';
  const key = cleanKey(
    browser
      ? ''
      : (
        readEnvValue('OPENAI_API_KEY') ||
        readEnvValue('OPEN_AI_KEY') ||
        readEnvValue('OPEN_AI_API_KEY') ||
        readEnvValue('OPENAI_SECRET_KEY') ||
        ''
      ),
  );

  if (!key && !missingKeyLogged) {
    missingKeyLogged = true;
    console.warn(
      'OPENAI_API_KEY is missing. Using fallback mock mode or throwing a descriptive server error.',
    );
  }

  return key === OPENAI_DUMMY_KEY ? '' : key;
}

export function isOpenAIApiKeyConfigured(key = getOpenAIApiKey()): boolean {
  return Boolean(key) && key !== OPENAI_DUMMY_KEY && key.length > 10;
}

export const AI_BUSY_MESSAGE =
  'AI engine is currently updating. Please try again in a few moments.';

export const OPENAI_KEY_MISSING_PAYLOAD = {
  error: 'AI_BUSY',
  message: AI_BUSY_MESSAGE,
} as const;

export function getOpenAIClient(): OpenAI {
  const apiKey = getOpenAIApiKey();
  if (!isOpenAIApiKeyConfigured(apiKey)) {
    console.error('CRITICAL: OpenAI API Key could not be resolved from process.env runtime.');
    throw new Error(AI_BUSY_MESSAGE);
  }
  return new OpenAI({ apiKey, dangerouslyAllowBrowser: true });
}

export type ChatCompletionParams = {
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  max_tokens?: number;
  response_format?: { type: string };
};

type HttpError = Error & { status?: number; code?: string };

async function openaiFetch(path: string, apiKey: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`https://api.openai.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err: HttpError = new Error(body || `OpenAI ${res.status}`);
    err.status = res.status;
    err.code = String(res.status);
    throw err;
  }
  return res;
}

/** Lightweight OpenAI-compatible client (no eager SDK crash when the key is missing). */
export class OpenAI {
  readonly apiKey: string;

  constructor(opts: { apiKey: string; dangerouslyAllowBrowser?: boolean }) {
    this.apiKey = opts.apiKey || OPENAI_DUMMY_KEY;
  }

  chat = {
    completions: {
      create: async (params: ChatCompletionParams) => {
        const res = await openaiFetch('/chat/completions', this.apiKey, {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return res.json() as Promise<{
          choices: Array<{ message?: { content?: string | null } }>;
        }>;
      },
    },
  };

  models = {
    list: async () => {
      const res = await openaiFetch('/models', this.apiKey);
      return res.json() as Promise<{ data: unknown[] }>;
    },
  };
}

export function createOpenAIClient(apiKey?: string): OpenAI {
  return new OpenAI({
    apiKey: apiKey || getOpenAIApiKey() || OPENAI_DUMMY_KEY,
    dangerouslyAllowBrowser: true,
  });
}

export const openai = new OpenAI({
  apiKey: getOpenAIApiKey() || OPENAI_DUMMY_KEY,
  dangerouslyAllowBrowser: true,
});
