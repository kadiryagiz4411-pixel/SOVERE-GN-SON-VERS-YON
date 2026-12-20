import { env } from './env.js';

export const OPENAI_DUMMY_KEY = 'dummy-key-to-prevent-crash';

export const AI_BUSY_MESSAGE =
  'AI engine is currently updating. Please try again in a few moments.';

export const OPENAI_KEY_MISSING_PAYLOAD = {
  error: 'AI_BUSY',
  message: AI_BUSY_MESSAGE,
} as const;

const KEY_ALIASES = [
  // Server-only names. NEXT_PUBLIC_* / VITE_* values are bundled into the browser and are never read here.
  'OPENAI_API_KEY',
  'OPEN_AI_KEY',
  'OPEN_AI_API_KEY',
  'OPENAI_SECRET_KEY',
];

function cleanKey(value: unknown): string {
  return String(value || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

export function getOpenAIApiKey(): string {
  for (const alias of KEY_ALIASES) {
    const key = cleanKey(env(alias));
    if (key && key !== OPENAI_DUMMY_KEY && key.length > 10) return key;
  }
  return '';
}

/** Prefer a valid BYOK `customApiKey` from the request, then the server env. */
export function resolveRequestApiKey(body?: { customApiKey?: unknown } | null): string {
  const custom = cleanKey(body?.customApiKey);
  if (custom && custom !== OPENAI_DUMMY_KEY && custom.length > 10) return custom;
  return getOpenAIApiKey();
}

/**
 * True only when resolveRequestApiKey would really use the caller's key. The credit gate uses this so a
 * short or placeholder value can never be treated as bring-your-own-key while the platform key does the work.
 */
export function isUsableCustomApiKey(value: unknown): boolean {
  const custom = cleanKey(value);
  return custom.length > 10 && custom !== OPENAI_DUMMY_KEY;
}

export function isOpenAIApiKeyConfigured(key = getOpenAIApiKey()): boolean {
  return Boolean(key) && key !== OPENAI_DUMMY_KEY && key.length > 10;
}

export function getOpenAIClient(): { apiKey: string } {
  const apiKey = getOpenAIApiKey();
  if (!isOpenAIApiKeyConfigured(apiKey)) {
    console.error('CRITICAL: OpenAI API Key could not be resolved from process.env runtime.');
    throw new Error(AI_BUSY_MESSAGE);
  }
  return { apiKey };
}
