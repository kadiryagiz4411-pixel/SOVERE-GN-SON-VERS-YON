/**
 * Cookie / measurement consent for the Google tags loaded in index.html.
 *
 * index.html sets Google Consent Mode to "denied" before any tag runs, and re-applies a stored
 * "granted" choice. This module stores the visitor's choice and sends the matching
 * `gtag('consent', 'update', ...)`. Nothing here blocks the application, sign-in or checkout.
 */

export const CONSENT_STORAGE_KEY = 'sovereign_cookie_consent_v1';
export const OPEN_COOKIE_SETTINGS_EVENT = 'sovereign:open-cookie-settings';
export const CONSENT_UPDATED_EVENT = 'sovereign:consent-updated';

export type ConsentChoice = 'granted' | 'denied';

type GtagFn = (command: string, action: string, params?: Record<string, string>) => void;

export function readConsent(): ConsentChoice | null {
  try {
    const value = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null;
  }
}

export function consentParams(choice: ConsentChoice): Record<string, string> {
  return {
    ad_storage: choice,
    analytics_storage: choice,
    ad_user_data: choice,
    ad_personalization: choice,
  };
}

export function saveConsent(choice: ConsentChoice): void {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, choice);
  } catch {
    /* storage unavailable: the choice applies to this page view only */
  }
  const gtag = (window as unknown as { gtag?: GtagFn }).gtag;
  if (typeof gtag === 'function') gtag('consent', 'update', consentParams(choice));
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    const evt = typeof CustomEvent === 'function'
      ? new CustomEvent(CONSENT_UPDATED_EVENT, { detail: { choice } })
      : new Event(CONSENT_UPDATED_EVENT);
    window.dispatchEvent(evt);
  }
}

export function openCookieSettings(): void {
  window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT));
}
