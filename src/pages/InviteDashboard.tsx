import { useEffect, useState } from 'react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { growthFetch, trackGrowthEvent } from '@/lib/growth/client';

export default function InviteDashboard() {
  const [code, setCode] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [message, setMessage] = useState('Loading invite details.');

  useEffect(() => {
    void (async () => {
      const res = await growthFetch('/api/growth/invite/me');
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(body.message || 'Invite links are not available.');
        return;
      }
      setCode(body.code);
      setCount(body.qualifiedRegistrations ?? 0);
      setMessage(body.rewardNote || '');
      void trackGrowthEvent('invite_link_created');
    })();
  }, []);

  const url = code ? `${window.location.origin}/invite/${code}` : '';

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead title="Your Sovereign invite link | Sovereign" description="Create and review your Sovereign invite link." canonical="https://sovereignapp.pro/invite" noindex />
      <Header />
      <main className="container mx-auto max-w-2xl px-4 pb-20 pt-40">
        <h1 className="text-3xl font-black">Invite link</h1>
        <p className="mt-3 text-sm text-zinc-400">
          Share this link if you want. A visit is not a signup, and invite rewards are not active.
        </p>
        {url ? (
          <p className="mt-6 break-all rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm">{url}</p>
        ) : null}
        {count !== null ? <p className="mt-4 text-sm text-zinc-300">Qualified registrations recorded: {count}</p> : null}
        {message ? <p className="mt-3 text-sm text-zinc-400">{message}</p> : null}
      </main>
      <Footer />
    </div>
  );
}
