import { supabase, isMisconfigured, missingVars } from '@/integrations/supabase/client';
import { describeAuthError } from '@/lib/authErrors';
import type { Provider } from '@supabase/supabase-js';
import { oauthRedirectUrl, rememberOauthNext, stashGuestDraft, type GuestActionKind } from '@/lib/guestMode';
import { promptGoogleIdentity } from '@/lib/googleIdentity';

export type SocialProvider = 'google';

let socialLoginInFlight = false;

export async function startGoogleOAuthRedirect(): Promise<{ error: string | null }> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google' as Provider,
    options: {
      redirectTo: oauthRedirectUrl(),
      queryParams: { access_type: 'offline', prompt: 'select_account' },
    },
  });
  if (error) return { error: describeAuthError(error as { message?: string; code?: string; status?: number }) };
  return { error: null };
}

export async function startSocialLogin(
  provider: SocialProvider | string,
  opts?: {
    redirectPath?: string;
    draft?: {
      kind: GuestActionKind | 'mixed';
      jobDescription?: string;
      generatedProposal?: string;
      cvText?: string;
    };
  },
): Promise<{ error: string | null }> {
  if (provider !== 'google') {
    return { error: 'This sign-in method is not available.' };
  }

  // No placeholder-project fallback for sign-in: say what is missing instead of failing against a fake host.
  if (isMisconfigured) {
    console.error('[auth] Supabase is not configured in this build. Missing:', missingVars.join(', '));
    return { error: 'Sign-in is unavailable: this site build is missing its Supabase configuration.' };
  }

  if (socialLoginInFlight) {
    return { error: 'Google sign-in is already in progress.' };
  }
  socialLoginInFlight = true;

  try {
    const path = opts?.redirectPath || '/dashboard';
    rememberOauthNext(path);
    if (opts?.draft) {
      stashGuestDraft({
        kind: opts.draft.kind,
        path,
        jobDescription: opts.draft.jobDescription,
        generatedProposal: opts.draft.generatedProposal,
        cvText: opts.draft.cvText,
      });
    }

    // Prefer an ID token issued on this origin so Google shows Sovereign, not the
    // Supabase project host. If Google Identity Services cannot run, keep the
    // existing working redirect. A cancelled prompt must not open a second one.
    const identity = await promptGoogleIdentity();
    if (identity.status === 'signed_in') return { error: null };
    if (identity.status === 'cancelled') return { error: 'Google sign-in was cancelled.' };
    if (identity.status === 'error') return { error: identity.error };

    return await startGoogleOAuthRedirect();
  } finally {
    socialLoginInFlight = false;
  }
}
