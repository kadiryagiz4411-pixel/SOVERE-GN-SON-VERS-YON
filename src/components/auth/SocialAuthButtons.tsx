import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { startGoogleOAuthRedirect, startSocialLogin, type SocialProvider } from '@/lib/oauth';
import { mountGoogleSignInButton } from '@/lib/googleIdentity';
import { rememberOauthNext, stashGuestDraft, type GuestActionKind } from '@/lib/guestMode';

interface SocialAuthButtonsProps {
  redirectPath?: string;
  draft?: {
    kind: GuestActionKind | 'mixed';
    jobDescription?: string;
    generatedProposal?: string;
    cvText?: string;
  };
  compact?: boolean;
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
      <path fill="#EA4335" d="M12 10.2v3.7h5.2c-.2 1.2-1.4 3.6-5.2 3.6-3.1 0-5.7-2.6-5.7-5.7S8.9 6.1 12 6.1c1.8 0 3 .8 3.7 1.4l2.5-2.5C16.7 3.6 14.6 2.7 12 2.7 6.9 2.7 2.7 6.9 2.7 12S6.9 21.3 12 21.3c5.5 0 9.1-3.9 9.1-9.3 0-.6 0-1.1-.1-1.8H12z" />
      <path fill="#4285F4" d="M21.1 12c0-.6 0-1.1-.1-1.8H12v3.7h5.2c-.2 1.2-1.4 3.6-5.2 3.6-2.1 0-3.9-1.1-4.8-2.8l-3 2.3c1.7 3.4 5.2 5.7 9 5.7 5.5 0 9.1-3.9 9.1-9.3z" opacity=".9" />
      <path fill="#FBBC05" d="M7.2 14.8A5.6 5.6 0 0 1 6.9 12c0-1 0-1.9.3-2.8L4.2 6.9A9.3 9.3 0 0 0 2.7 12c0 1.5.4 2.9 1.5 4.1l3-1.3z" />
      <path fill="#34A853" d="M12 6.1c1.8 0 3 .8 3.7 1.4l2.5-2.5C16.7 3.6 14.6 2.7 12 2.7 8.2 2.7 4.9 4.9 3.2 8.1l3 2.3C7.1 8 9.1 6.1 12 6.1z" />
    </svg>
  );
}

export function SocialAuthButtons({ redirectPath, draft, compact }: SocialAuthButtonsProps) {
  const [busy, setBusy] = useState<SocialProvider | null>(null);
  const [gisReady, setGisReady] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const path = redirectPath || '/dashboard';
    rememberOauthNext(path);
    if (draft) {
      stashGuestDraft({
        kind: draft.kind,
        path,
        jobDescription: draft.jobDescription,
        generatedProposal: draft.generatedProposal,
        cvText: draft.cvText,
      });
    }
  }, [redirectPath, draft]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    void mountGoogleSignInButton(host, (result) => {
      if (cancelled) return;
      if (result.status === 'signed_in') return;
      if (result.status === 'cancelled') {
        setBusy(null);
        return;
      }
      if (result.status === 'error') {
        toast.error(result.error);
        setBusy(null);
      }
    }).then((ready) => {
      if (!cancelled) setGisReady(ready);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const run = async (provider: SocialProvider) => {
    if (busy) return;
    setBusy(provider);
    const { error } = await startSocialLogin(provider, { redirectPath, draft });
    if (error) {
      toast.error(error);
      setBusy(null);
    }
  };

  return (
    <div className={compact ? 'flex flex-col gap-2' : 'flex flex-col gap-2.5'}>
      <div
        ref={hostRef}
        className={gisReady ? 'flex min-h-12 w-full justify-center' : 'hidden'}
        aria-hidden={!gisReady}
      />
      {!gisReady && (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void run('google')}
          className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-white/15 bg-white text-sm font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-70"
        >
          <GoogleMark />
          {busy === 'google' ? 'Connecting…' : 'Continue with Google'}
        </button>
      )}
      {gisReady && (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => {
            if (busy) return;
            setBusy('google');
            void startGoogleOAuthRedirect().then(({ error }) => {
              if (error) {
                toast.error(error);
                setBusy(null);
              }
            });
          }}
          className="text-xs text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline disabled:opacity-70"
        >
          Use Google sign-in in this window
        </button>
      )}
    </div>
  );
}
