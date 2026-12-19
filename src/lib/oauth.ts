import { supabase } from '@/integrations/supabase/client';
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

  if (error) return { error: error.message };
  return { error: null };
}
