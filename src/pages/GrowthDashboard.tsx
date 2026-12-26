import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { growthFetch } from '@/lib/growth/client';

const METRIC_LABELS: Record<string, string> = {
  landingViews: 'Landing page views',
  pricingViews: 'Pricing page views',
  signups: 'Signups completed',
  onboardingCompletions: 'Onboarding completed',
  firstJobAnalysesStarted: 'Job analyses started',
  firstActions: 'First useful actions completed',
  proposalImprovementsStarted: 'Proposal generations started',
  cvOptimizationsStarted: 'CV optimizations started',
  returningUsers: 'Returning user sessions',
  checkoutStarts: 'Checkouts started',
  checkoutCompletions: 'Paid checkouts completed (server-verified)',
  signupToActivationRate: 'Signup → activation conversion',
  activationToCheckoutRate: 'Activation → checkout conversion',
  activePaidUsers: 'Active paid users (billing ledger)',
  mrrUsd: 'Monthly recurring revenue (USD)',
  monthlyChurnRate: 'Monthly churn rate',
};

function formatMetricValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return 'Not measured yet';
  if (typeof value === 'number' && key.endsWith('Rate')) {
    return `${value.toFixed(1)}%`;
  }
  return String(value);
}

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
  const entries = metrics
    ? Object.entries(metrics).filter(([key]) => key !== 'eventCounts')
    : [];
  const measuredEntries = entries.filter(([, value]) => value !== null && value !== undefined);
  const unmeasuredEntries = entries.filter(([, value]) => value === null || value === undefined);

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead title="Growth metrics | Sovereign" description="Internal growth metrics." canonical="https://sovereignapp.pro/admin/growth" noindex />
      <Header />
      <main className="container mx-auto max-w-4xl px-4 pb-20 pt-40">
        <p className="text-sm"><Link className="text-amber-400 underline" to="/admin">Back to admin</Link></p>
        <h1 className="mt-3 text-3xl font-black">Growth & Activation Funnel</h1>
        <p className="mt-2 text-sm text-zinc-400">
          Figures reflect stored, privacy-safe product events only. No CV text, job text, or payment data is collected. Unmeasured billing figures are clearly labeled and never estimated.
        </p>
        {error ? <p className="mt-6 text-orange-300">{error}</p> : null}
        {body && body.available === false ? <p className="mt-6 text-zinc-300">{String(body.message || 'No data yet.')}</p> : null}

        {measuredEntries.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-xs font-mono uppercase tracking-[0.18em] text-amber-400">Measured Funnel Events</h2>
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              {measuredEntries.map(([key, value]) => (
                <div key={key} className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                  <dt className="text-xs text-zinc-400">{METRIC_LABELS[key] || key}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{formatMetricValue(key, value)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {unmeasuredEntries.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-xs font-mono uppercase tracking-[0.18em] text-zinc-500">Not Measured in Event Store</h2>
            <dl className="mt-3 grid gap-3 sm:grid-cols-2">
              {unmeasuredEntries.map(([key, value]) => (
                <div key={key} className="rounded-xl border border-zinc-800/70 p-4">
                  <dt className="text-xs text-zinc-500">{METRIC_LABELS[key] || key}</dt>
                  <dd className="mt-1 text-sm text-zinc-500">{formatMetricValue(key, value)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {Array.isArray(body?.notes) ? (
          <ul className="mt-8 list-disc space-y-1 pl-5 text-sm text-zinc-500">
            {(body?.notes as string[]).map((note) => <li key={note}>{note}</li>)}
          </ul>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}
