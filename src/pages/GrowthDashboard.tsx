import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { growthFetch } from '@/lib/growth/client';

export default function GrowthDashboard() {
  const [body, setBody] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const res = await growthFetch('/api/growth/admin/metrics');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error === 'forbidden' ? 'Owner access is required.' : 'Growth metrics are unavailable.');
        return;
      }
      setBody(json);
    })();
  }, []);

  const metrics = body?.metrics as Record<string, unknown> | null | undefined;

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead title="Growth metrics | Sovereign" description="Internal growth metrics." canonical="https://sovereignapp.pro/admin/growth" noindex />
      <Header />
      <main className="container mx-auto max-w-4xl px-4 pb-20 pt-40">
        <p className="text-sm"><Link className="text-amber-400 underline" to="/admin">Back to admin</Link></p>
        <h1 className="mt-3 text-3xl font-black">Growth metrics</h1>
        <p className="mt-2 text-sm text-zinc-400">Figures appear only when stored events exist. Empty values are not estimates.</p>
        {error ? <p className="mt-6 text-orange-300">{error}</p> : null}
        {body && body.available === false ? <p className="mt-6 text-zinc-300">{String(body.message || 'No data yet.')}</p> : null}
        {metrics ? (
          <dl className="mt-6 grid gap-3 sm:grid-cols-2">
            {Object.entries(metrics).filter(([key]) => key !== 'eventCounts').map(([key, value]) => (
              <div key={key} className="rounded-xl border border-zinc-800 p-4">
                <dt className="text-xs uppercase tracking-wide text-zinc-500">{key}</dt>
                <dd className="mt-1 text-lg">{value === null || value === undefined ? 'Unavailable' : String(value)}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {Array.isArray(body?.notes) ? (
          <ul className="mt-6 list-disc space-y-1 pl-5 text-sm text-zinc-500">
            {(body?.notes as string[]).map((note) => <li key={note}>{note}</li>)}
          </ul>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}
