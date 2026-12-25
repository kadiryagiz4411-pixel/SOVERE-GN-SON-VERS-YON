/**
 * AI Servis Başlatıcı — tek kaynak OpenAI anahtar çözümlemesi.
 *
 * The browser may use only a user-supplied BYOK key. Platform OpenAI keys stay
 * on the server and are never read from VITE_ / NEXT_PUBLIC_ aliases.
 */

export const BYOK_STORAGE_KEY = 'sovereign_byok_key';

function uiLanguage(): string {
  try {
    return localStorage.getItem('sovereign-language') || 'en';
  } catch {
    return 'en';
  }
}

export const AI_NOT_CONFIGURED_MESSAGE_EN =
  'AI engine is currently updating. Please try again in a few moments.';
export const AI_NOT_CONFIGURED_MESSAGE_TR =
  'AI motoru şu anda güncelleniyor. Lütfen birkaç dakika sonra tekrar deneyin.';

export const AI_NOT_CONFIGURED_MESSAGE = AI_NOT_CONFIGURED_MESSAGE_EN;

export function aiNotConfiguredMessage(): string {
  return uiLanguage() === 'tr' ? AI_NOT_CONFIGURED_MESSAGE_TR : AI_NOT_CONFIGURED_MESSAGE_EN;
}

function isUsableKey(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 10;
}

function readStoredByok(): string {
  try {
    const byok = localStorage.getItem(BYOK_STORAGE_KEY);
    return isUsableKey(byok) ? byok.trim() : '';
  } catch {
    return '';
  }
}

export const getActiveApiKey = (userCustomKey?: string | null): string => {
  if (isUsableKey(userCustomKey)) return userCustomKey.trim();
  return readStoredByok();
};

/** @deprecated Use getActiveApiKey — never throws. */
export const getOpenAIApiKey = (userCustomKey?: string | null): string => getActiveApiKey(userCustomKey);

export function resolveOpenAIKey(userCustomKey?: string | null): string {
  return getActiveApiKey(userCustomKey);
}

export function hasByokKeyStored(): boolean {
  return !!readStoredByok();
}

export function isAiNotConfiguredError(err: unknown): boolean {
  return err instanceof Error && (
    err.message.startsWith('AI_NOT_CONFIGURED') ||
    err.message.startsWith('OPENAI_KEY_MISSING') ||
    err.message.startsWith('AI_BUSY') ||
    err.message.includes("API Anahtarınızı") ||
    err.message.includes('OPENAI_API_KEY is not configured') ||
    err.message.includes('AI engine is currently updating')
  );
}
