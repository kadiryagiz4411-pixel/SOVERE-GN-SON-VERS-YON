/**
 * GET /api/billing/prices
 * Paddle price preview for the pricing page. The totals are Paddle's own `formatted_totals.total` strings,
 * returned untouched: nothing here calculates, rounds or reformats a price.
 *
 * The page prefers Paddle.PricePreview() in the browser (it receives the Price IDs from this endpoint); the totals
 * returned here come from the Paddle API and are the fallback when Paddle.js cannot answer. The location is:
 *   1. the country from Vercel's x-vercel-ip-country header, only when it is a real two-letter code;
 *   2. otherwise the visitor's IP address, so Paddle detects the location itself;
 *   3. otherwise nothing is sent and no price is shown (never a placeholder country).
 */
import { isIP } from 'node:net';
import { jsonNoStore, preflightNoStore } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { asRecord, paddleConfigured, paddlePreviewRequest, paddlePriceId } from '../_lib/paddle.js';
import { PRICE_VARIABLES } from '../_lib/billingConfigReport.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

/** Vercel reports XX for an unknown country and T1 for Tor; neither is a Paddle country. */
export function validCountryCode(raw: string | null | undefined): string | null {
  const code = String(raw || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null;
}

export function visitorIp(req: Request): string | null {
  const forwarded = (req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || '').split(',')[0].trim();
  if (!forwarded || isIP(forwarded) === 0) return null;
  if (/^(127\.|10\.|192\.168\.|::1$|fe80:)/i.test(forwarded)) return null;
  return forwarded;
}

type Preview = { total: string; subtotal?: string; tax?: string; currency: string } | null;

function configuredPriceIds(): Record<string, Record<string, string | null>> {
  const priceIds: Record<string, Record<string, string | null>> = {};
  for (const [plan, cycles] of Object.entries(PRICE_VARIABLES)) {
    priceIds[plan] = {};
    for (const cycle of Object.keys(cycles)) {
      const priceId = paddlePriceId(plan === 'enterprise' ? 'agency' : plan, cycle === 'once' ? 'once' : cycle === 'yearly' ? 'annual' : 'monthly');
      priceIds[plan][cycle] = priceId || null;
    }
  }
  return priceIds;
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflightNoStore();
  if (req.method !== 'GET' && req.method !== 'HEAD') return jsonNoStore({ error: 'Method not allowed' }, 405);

  const countryCode = validCountryCode(req.headers.get('x-vercel-ip-country'));
  const ip = countryCode ? null : visitorIp(req);
  if (!paddleConfigured()) return jsonNoStore({ available: false, reason: 'not_configured', countryCode, prices: {} });
  // Price IDs are public identifiers (they identify what Paddle.js previews and opens); they are not credentials.
  // When the country header and public IP are both absent, return priceIds with countryCode: null so browser
  // Paddle.PricePreview() can omit the country code and let Paddle detect visitor location itself.
  const priceIds = configuredPriceIds();
  if (!countryCode && !ip) {
    return jsonNoStore({ available: false, reason: 'location_unknown', countryCode: null, prices: {}, priceIds });
  }

  const prices: Record<string, Record<string, Preview>> = {};
  const jobs: Array<Promise<void>> = [];
  for (const [plan, cycles] of Object.entries(PRICE_VARIABLES)) {
    prices[plan] = {};
    for (const cycle of Object.keys(cycles)) {
      const priceId = priceIds[plan]?.[cycle] || '';
      if (!priceId) {
        prices[plan][cycle] = null;
        continue;
      }
      jobs.push((async () => {
        const result = await paddlePreviewRequest(priceId, countryCode ? { countryCode } : { ip: ip as string });
        const details = asRecord(asRecord(result?.details));
        const lines = Array.isArray(details.line_items) ? details.line_items : [];
        const totals = asRecord(asRecord(lines[0]).formatted_totals);
        const total = String(totals.total || '');
        const subtotal = String(totals.subtotal || '');
        const tax = String(totals.tax || '');
        prices[plan][cycle] = total
          ? {
            total,
            ...(subtotal ? { subtotal } : {}),
            ...(tax ? { tax } : {}),
            currency: String(result?.currency_code || ''),
          }
          : null;
      })().catch(() => { prices[plan][cycle] = null; }));
    }
  }
  await Promise.all(jobs);
  const available = Object.values(prices).some((cycles) => Object.values(cycles).some(Boolean));
  return jsonNoStore({ available, countryCode, prices, priceIds }, 200, { 'Cache-Control': 'private, max-age=300' });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
