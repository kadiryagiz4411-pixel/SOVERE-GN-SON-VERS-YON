import { previewKey, usePaddlePrices } from '@/lib/billing/paddlePrices';

/**
 * Checkout total for the visitor's location, exactly as Paddle returned it (tax included where it applies).
 * While loading, or when Paddle cannot price the location, nothing is invented: the line is simply absent.
 */
export function PaddleTotal({ planId, isAnnual, isOneTime }: { planId: string; isAnnual: boolean; isOneTime?: boolean }) {
  const state = usePaddlePrices();
  if (state.status === 'loading') {
    return <p className="mt-1 text-xs text-slate-600" aria-live="polite">Checking your local price…</p>;
  }
  if (state.status !== 'ready') return null;
  const { plan, cycle } = previewKey(isOneTime ? 'single_pass' : planId, isAnnual ? 'yearly' : 'monthly');
  const preview = state.prices?.[plan]?.[cycle];
  if (!preview?.total) return null;
  return (
    <div className="mt-1 space-y-0.5 text-xs" data-testid="paddle-total">
      <p className="text-emerald-400">
        Checkout total{state.countryCode ? ` (${state.countryCode})` : ''}: <span className="font-semibold">{preview.total}</span>
      </p>
      {preview.tax && (
        <p className="text-slate-400" data-testid="paddle-tax">
          Est. tax: <span>{preview.tax}</span>
        </p>
      )}
    </div>
  );
}
