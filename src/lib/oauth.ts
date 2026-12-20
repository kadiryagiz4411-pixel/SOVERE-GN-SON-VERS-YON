import { supabase, isMisconfigured, missingVars } from '@/integrations/supabase/client';
import { describeAuthError } from '@/lib/authErrors';
import type { Provider } from '@supabase/supabase-js';
import { oauthRedirectUrl, rememberOauthNext, stashGuestDraft, type GuestActionKind } from '@/lib/guestMode';

export type SocialProvider = 'google';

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
