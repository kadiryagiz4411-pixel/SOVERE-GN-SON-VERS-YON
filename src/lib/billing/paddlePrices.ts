/**
 * Paddle's own price preview for the pricing page (GET /api/billing/prices).
 * The strings are `formatted_totals.total` from Paddle and are displayed exactly as received:
 * nothing here calculates, rounds, converts or reformats an amount.
 */
import { useEffect, useState } from 'react';

export type PaddlePreview = { total: string; currency: string } | null;
export type PaddlePriceMap = Record<string, Record<string, PaddlePreview>>;
export type PaddlePricesState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; countryCode: string | null; prices: PaddlePriceMap };

let pending: Promise<PaddlePricesState> | null = null;

export function parsePricesResponse(ok: boolean, data: unknown): PaddlePricesState {
  const body = (data && typeof data === 'object' ? data : {}) as { available?: unknown; countryCode?: unknown; prices?: unknown };
  if (!ok || body.available !== true || !body.prices || typeof body.prices !== 'object') return { status: 'unavailable' };
  return {
    status: 'ready',
    countryCode: typeof body.countryCode === 'string' ? body.countryCode : null,
    prices: body.prices as PaddlePriceMap,
  };
}

export function loadPaddlePrices(): Promise<PaddlePricesState> {
  if (!pending) {
    pending = fetch('/api/billing/prices', { headers: { Accept: 'application/json' } })
      .then(async (res) => parsePricesResponse(res.ok, await res.json().catch(() => null)))
      .catch((): PaddlePricesState => ({ status: 'unavailable' }));
  }
  return pending;
}

export function usePaddlePrices(): PaddlePricesState {
  const [state, setState] = useState<PaddlePricesState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    void loadPaddlePrices().then((next) => { if (alive) setState(next); });
    return () => { alive = false; };
  }, []);
  return state;
}

/** The plan/cycle keys the server uses. */
export function previewKey(planId: string, cycle: 'monthly' | 'yearly' | 'once'): { plan: string; cycle: string } {
  return { plan: planId === 'single_pass' ? 'single_pass' : planId, cycle: planId === 'single_pass' ? 'once' : cycle };
}
