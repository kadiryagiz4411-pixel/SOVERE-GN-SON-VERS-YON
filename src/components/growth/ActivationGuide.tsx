import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchGrowthStatus } from '@/lib/growth/flags';

const KEY = 'sovereign_activation_guide_dismissed';

export function ActivationGuide() {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    void fetchGrowthStatus().then((status) => setEnabled(status.flags.onboardingGuide !== false));
  }, []);

  if (hidden || !enabled) return null;
  return (
    <section className="rounded-2xl border border-amber-500/20 bg-zinc-950/70 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">First useful result</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Choose one workflow. You can dismiss this guide. It does not block the dashboard.
          </p>
        </div>
        <button
          type="button"
          className="text-xs text-zinc-500 hover:text-zinc-300"
          onClick={() => {
            try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ }
            setHidden(true);
          }}
        >
          Dismiss
        </button>
      </div>
      <ol className="mt-4 grid gap-2 text-sm text-zinc-300 sm:grid-cols-2">
        <li><Link className="text-amber-400 underline" to="/fit-score">1. Compare a brief with your draft</Link></li>
        <li><Link className="text-amber-400 underline" to="/cv-builder">2. Build or update a CV</Link></li>
        <li><Link className="text-amber-400 underline" to="/dashboard">3. Generate a proposal draft below</Link></li>
        <li><Link className="text-amber-400 underline" to="/tools">4. See the other document tools</Link></li>
      </ol>
    </section>
  );
}
