import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { clearRememberedInviteCode, normalizeInviteCode, rememberInviteCode } from '@/lib/growth/invite';

export default function InviteLanding() {
  const { code } = useParams<{ code: string }>();
  const [state, setState] = useState<'checking' | 'valid' | 'invalid'>('checking');

  useEffect(() => {
    const normalized = normalizeInviteCode(code);
    if (!normalized) {
      clearRememberedInviteCode();
      setState('invalid');
      return;
    }
    void fetch(`/api/growth/invite/preview?code=${encodeURIComponent(normalized)}`)
      .then((res) => {
        if (res.ok) {
          rememberInviteCode(normalized);
          setState('valid');
          return;
        }
        clearRememberedInviteCode();
        setState('invalid');
      })
      .catch(() => {
        clearRememberedInviteCode();
        setState('invalid');
      });
  }, [code]);

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead title="Sovereign invite | Sovereign" description="An invite link for Sovereign document tools." canonical="https://sovereignapp.pro/invite" noindex />
      <Header />
      <main className="container mx-auto max-w-2xl px-4 pb-20 pt-40">
        <h1 className="text-3xl font-black">You were invited to Sovereign</h1>
        {state === 'checking' ? <p className="mt-4 text-zinc-400">Checking this invite link.</p> : null}
        {state === 'invalid' ? <p className="mt-4 text-zinc-300">This invite link is unavailable.</p> : null}
        {state === 'valid' ? (
          <p className="mt-4 text-zinc-300">
            Opening this link does not create a reward. If you create an account, the invite can be recorded after registration.
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-3">
          <Link className="rounded-md bg-amber-400 px-4 py-2 text-sm font-semibold text-black" to="/auth?mode=signup">Create an account</Link>
          <Link className="rounded-md border border-zinc-700 px-4 py-2 text-sm" to="/tools">See the free tools</Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
