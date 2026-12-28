import { supabase } from '@/integrations/supabase/client';
import { describeAuthError } from '@/lib/authErrors';
import { googleWebClientId } from '@/config/googleAuth';

type GoogleCredentialResponse = { credential?: string };

type GooglePromptNotification = {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
};

type GoogleAccountsId = {
  initialize: (config: Record<string, unknown>) => void;
  prompt: (listener?: (notification: GooglePromptNotification) => void) => void;
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
  cancel: () => void;
};

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';

let scriptPromise: Promise<boolean> | null = null;
let activeNonce = '';
let credentialWaiter: ((result: GoogleIdentityResult) => void) | null = null;
let exchangeInFlight = false;

export type GoogleIdentityResult =
  | { status: 'signed_in' }
  | { status: 'cancelled' }
  | { status: 'unavailable'; reason: string }
  | { status: 'error'; error: string };

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Raw nonce for Supabase, hashed nonce for Google. */
export async function createGoogleNonce(): Promise<{ nonce: string; hashedNonce: string }> {
  const nonce = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
  const hashedNonce = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return { nonce, hashedNonce };
}

function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve) => {
    const existing = document.querySelector(`script[src="${GIS_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return scriptPromise;
}

async function exchangeIdToken(credential: string): Promise<GoogleIdentityResult> {
  if (exchangeInFlight) return { status: 'error', error: 'Google sign-in is already in progress.' };
  if (!credential || !activeNonce) {
    return { status: 'error', error: 'Google sign-in did not return a usable token.' };
  }
  exchangeInFlight = true;
  try {
    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: credential,
      nonce: activeNonce,
    });
    if (error) {
      return {
        status: 'error',
        error: describeAuthError(error as { message?: string; code?: string; status?: number }),
      };
    }
    return { status: 'signed_in' };
  } finally {
    exchangeInFlight = false;
  }
}

async function prepareGis(): Promise<{ clientId: string; nonce: string } | null> {
  const clientId = googleWebClientId();
  if (!clientId) return null;
  const loaded = await loadGisScript();
  const gis = window.google?.accounts?.id;
  if (!loaded || !gis) return null;
  const { nonce, hashedNonce } = await createGoogleNonce();
  activeNonce = nonce;
  gis.initialize({
    client_id: clientId,
    nonce: hashedNonce,
    auto_select: false,
    cancel_on_tap_outside: true,
    context: 'signin',
    ux_mode: 'popup',
    use_fedcm_for_prompt: true,
    callback: (response: GoogleCredentialResponse) => {
      const waiter = credentialWaiter;
      credentialWaiter = null;
      void exchangeIdToken(String(response?.credential || '')).then((result) => {
        waiter?.(result);
      });
    },
  });
  return { clientId, nonce };
}

/** Render the official Google button. Returns false when GIS cannot run on this origin. */
export async function mountGoogleSignInButton(
  parent: HTMLElement,
  onResult: (result: GoogleIdentityResult) => void,
): Promise<boolean> {
  const prepared = await prepareGis();
  const gis = window.google?.accounts?.id;
  if (!prepared || !gis) return false;
  parent.replaceChildren();
  credentialWaiter = onResult;
  gis.renderButton(parent, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    logo_alignment: 'left',
    width: Math.max(240, Math.min(400, parent.clientWidth || 320)),
  });
  return parent.childElementCount > 0;
}

/**
 * Ask Google Identity Services for an ID token on this origin.
 * `unavailable` means the caller should keep the existing Supabase OAuth redirect.
 * `cancelled` must not immediately open a second Google prompt.
 */
export async function promptGoogleIdentity(): Promise<GoogleIdentityResult> {
  const prepared = await prepareGis();
  const gis = window.google?.accounts?.id;
  if (!prepared || !gis) return { status: 'unavailable', reason: 'gis_unavailable' };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: GoogleIdentityResult) => {
      if (settled) return;
      settled = true;
      credentialWaiter = null;
      resolve(result);
    };
    credentialWaiter = finish;
    try {
      gis.prompt((notification) => {
        if (notification.isDismissedMoment?.()) {
          finish({ status: 'cancelled' });
          return;
        }
        if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.()) {
          finish({ status: 'unavailable', reason: 'prompt_not_displayed' });
        }
      });
    } catch {
      finish({ status: 'unavailable', reason: 'prompt_failed' });
    }
  });
}
