/**
 * Paddle's own price preview for the pricing page: Paddle.PricePreview() in the browser, with the totals from
 * GET /api/billing/prices (Paddle API, same data) as the per-entry fallback.
 * The strings are Paddle's `formattedTotals.total` and are displayed exactly as received:
 * nothing here calculates, rounds, converts or reformats an amount.
 */
import { useEffect, useState } from 'react';
import { previewPaddlePrice } from '@/lib/paddleClient';

export type PaddlePreview = { total: string; subtotal?: string; tax?: string; currency: string } | null;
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

/**
 * Paddle.PricePreview() for every Price ID the server listed. When the server country header was absent,
 * countryCode is null so Paddle.PricePreview() omits the country code and lets Paddle detect visitor location.
 * Any entry Paddle.js cannot answer keeps the server-side Paddle total; nothing is ever computed here.
 */
async function withPaddleJsTotals(state: PaddlePricesState, priceIds: unknown): Promise<PaddlePricesState> {
  if (!priceIds || typeof priceIds !== 'object') return state;
  const basePrices: PaddlePriceMap = state.status === 'ready' ? state.prices : {};
  const countryCode = state.status === 'ready' ? state.countryCode : null;
  const prices: PaddlePriceMap = {};
  const jobs: Array<Promise<void>> = [];
  for (const [plan, cycles] of Object.entries(priceIds as Record<string, Record<string, unknown>>)) {
    prices[plan] = { ...(basePrices[plan] || {}) };
    for (const [cycle, id] of Object.entries(cycles || {})) {
      if (typeof id !== 'string' || !id) continue;
      jobs.push(previewPaddlePrice(id, countryCode).then((preview) => { if (preview) prices[plan][cycle] = preview; }));
    }
  }
  await Promise.all(jobs);
  const hasAny = Object.values(prices).some((cycles) => Object.values(cycles).some((p) => Boolean(p?.total)));
  if (!hasAny) return state;
  return { status: 'ready', countryCode, prices };
}

export function loadPaddlePrices(): Promise<PaddlePricesState> {
  if (!pending) {
    pending = fetch('/api/billing/prices', { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        const state = parsePricesResponse(res.ok, data);
        return withPaddleJsTotals(state, (data as { priceIds?: unknown } | null)?.priceIds);
      })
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
