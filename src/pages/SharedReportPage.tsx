import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import type { PublicSharePayload } from '@/lib/growth/shareSanitize';
import { trackGrowthEvent } from '@/lib/growth/client';

export default function SharedReportPage() {
  const { publicId } = useParams<{ publicId: string }>();
  const [payload, setPayload] = useState<PublicSharePayload | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!publicId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/growth/reports/public?id=${encodeURIComponent(publicId)}`);
        const body = await res.json();
        if (cancelled) return;
        if (!res.ok || !body.report?.payload) {
          setError('This report is unavailable.');
          return;
        }
        setPayload(body.report.payload);
        void trackGrowthEvent('shared_report_viewed');
      } catch {
        if (!cancelled) setError('This report is unavailable.');
      }
    })();
    return () => { cancelled = true; };
  }, [publicId]);

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title="Shared document comparison | Sovereign"
        description="A document comparison shared by its owner. Not a hiring decision."
        canonical={`https://sovereignapp.pro/reports/${publicId || ''}`}
        noindex
      />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 pb-20 pt-40">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">Shared summary</p>
        <h1 className="mt-2 text-3xl font-black">Document comparison</h1>
        {error ? <p className="mt-6 text-zinc-300">{error}</p> : null}
        {payload ? (
          <article className="mt-6 space-y-4 rounded-3xl border border-zinc-800 bg-zinc-950 p-6">
            <h2 className="text-2xl font-semibold">{payload.advisoryLabel}</h2>
            <p className="text-zinc-300">{payload.summary}</p>
            {payload.matched.length ? (
              <section>
                <h3 className="text-sm font-semibold text-zinc-200">Terms found in both texts</h3>
                <p className="mt-1 text-sm text-zinc-400">{payload.matched.join(', ')}</p>
              </section>
            ) : null}
            {payload.missing.length ? (
              <section>
                <h3 className="text-sm font-semibold text-zinc-200">Brief terms not found in the draft</h3>
                <p className="mt-1 text-sm text-zinc-400">{payload.missing.join(', ')}</p>
              </section>
            ) : null}
            {payload.excerpt ? (
              <section>
                <h3 className="text-sm font-semibold text-zinc-200">Excerpt chosen by the owner</h3>
                <p className="mt-1 text-sm text-zinc-400">{payload.excerpt}</p>
              </section>
            ) : null}
            <p className="text-sm text-zinc-500">{payload.disclaimer}</p>
          </article>
        ) : null}
        <p className="mt-8 text-sm text-zinc-400">
          Sovereign compares application documents. It does not decide who should be hired.{' '}
          <Link className="text-amber-400 underline" to="/fit-score">Try the free match checker</Link>
          {' '}or{' '}
          <Link className="text-amber-400 underline" to="/pricing">see plans</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
