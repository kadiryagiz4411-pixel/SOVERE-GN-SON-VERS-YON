/**
 * Paddle.js overlay checkout.
 * Only opens transactions created by POST /api/billing/checkout, so price,
 * custom_data and customer come from the server. Missing token or transaction
 * id returns false so callers can use the hosted URL or the pricing fallback.
 */
import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { isAllowedLiveCheckoutHost, resolvePaddleClientConfig, type PaddleClientConfig } from './paddleClientConfig';

let paddlePromise: Promise<Paddle | undefined> | null = null;
let checkoutLoaded = false;
let serverReady: Promise<boolean> | null = null;

/** Server fail-closed gate. Paddle.js stays unloaded until checkout is actually ready. */
function serverCheckoutReady(): Promise<boolean> {
  if (!serverReady) {
    serverReady = fetch('/api/billing/config-check', { headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const data = await res.json().catch(() => ({})) as { checkoutReady?: unknown };
        return res.ok && data.checkoutReady === true;
      })
      .catch(() => false);
  }
  return serverReady;
}

const TRANSACTION_ID = /^txn_[a-z0-9]{10,64}$/i;
/** Paddle.js opens `_ptxn` itself on initialize; wait this long before opening it explicitly. */
const AUTO_OPEN_GRACE_MS = 1500;

/** Validated environment + token, or the reason the checkout is unavailable (fail closed). */
export function paddleClientConfig(): PaddleClientConfig {
  try {
    return resolvePaddleClientConfig(import.meta.env.VITE_PADDLE_ENV, import.meta.env.VITE_PADDLE_CLIENT_TOKEN);
  } catch {
    return { ok: false, reason: 'Paddle client configuration is unavailable' };
  }
}

export function paddleClientToken(): string {
  const config = paddleClientConfig();
  return config.ok ? config.token : '';
}

export function paddleClientReady(): boolean {
  return paddleClientConfig().ok;
}

export function isPaddleTransactionId(value: unknown): value is string {
  return typeof value === 'string' && TRANSACTION_ID.test(value.trim());
}

export function transactionIdFromSearch(search: string): string {
  try {
    const id = new URLSearchParams(search).get('_ptxn')?.trim() || '';
    return isPaddleTransactionId(id) ? id : '';
  } catch {
    return '';
  }
}

function loadPaddle(): Promise<Paddle | undefined> | null {
  const config = paddleClientConfig();
  if (!config.ok || typeof window === 'undefined') return null;
  if (!paddlePromise) {
    paddlePromise = serverCheckoutReady().then((ready) => {
      if (!ready) return undefined;
      return initializePaddle({
        environment: config.env,
        token: config.token,
        eventCallback(event) {
          if (event?.name === 'checkout.loaded') checkoutLoaded = true;
          if (event?.name === 'checkout.closed') checkoutLoaded = false;
          if (event?.name === 'checkout.completed') {
            const txn = String((event.data as { transaction_id?: string } | undefined)?.transaction_id || '');
            const query = txn ? `&checkout_id=${encodeURIComponent(txn)}` : '';
            // Only a completed checkout redirects: opening the overlay never does.
            window.location.assign(`/welcome?payment=success${query}`);
          }
        },
      });
    }).catch((err) => {
      paddlePromise = null;
      throw err;
    });
  }
  return paddlePromise;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Checkout.open options. The transaction (items, price, custom data) was created by the server, so the
 * overlay shows exactly the selected price. The e-mail comes from the signed-in session only, as a convenience
 * prefill; no access is ever derived from it (the webhook trusts the server-written custom_data).
 */
export function checkoutOptions(transactionId: string, email?: string | null) {
  const clean = String(email || '').trim();
  return {
    transactionId,
    settings: { displayMode: 'overlay' as const, variant: 'one-page' as const },
    ...(EMAIL.test(clean) ? { customer: { email: clean } } : {}),
  };
}

function liveCheckoutHostAllowed(): boolean {
  const config = paddleClientConfig();
  if (!config.ok || config.env !== 'production') return true;
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  if (host === 'sovereignapp.pro' || host === 'www.sovereignapp.pro' || host === 'pay.sovereignapp.pro') {
    return true;
  }
  return isAllowedLiveCheckoutHost(host, import.meta.env.VITE_CHECKOUT_HANDOFF_ORIGIN);
}

export async function openPaddleCheckout(opts: { transactionId?: string | null; email?: string | null }): Promise<boolean> {
  const transactionId = String(opts.transactionId || '').trim();
  if (!isPaddleTransactionId(transactionId)) return false;
  if (!liveCheckoutHostAllowed()) return false;
  const pending = loadPaddle();
  if (!pending) return false;
  const paddle = await pending;
  if (!paddle) return false;
  paddle.Checkout.open(checkoutOptions(transactionId, opts.email));
  return true;
}

/**
 * Paddle.PricePreview() for one Price ID. Returns Paddle's own `formattedTotals` strings and currency code,
 * untouched: no calculation, rounding or reformatting happens here. When countryCode is absent or not a valid
 * ISO-3166 alpha-2 code (never sending UNKNOWN, OTHER, XX or T1), `address` is omitted so Paddle detects
 * the visitor's location automatically.
 */
export async function previewPaddlePrice(
  priceId: string,
  countryCode?: string | null,
): Promise<{ total: string; subtotal?: string; tax?: string; currency: string } | null> {
  if (!/^pri_[a-z0-9]+$/i.test(String(priceId || ''))) return null;
  const pending = loadPaddle();
  if (!pending) return null;
  try {
    const paddle = await pending;
    if (!paddle) return null;
    const country = String(countryCode || '').trim().toUpperCase();
    const validCountry = /^[A-Z]{2}$/.test(country) && country !== 'XX' && country !== 'T1' ? country : '';
    const result = await paddle.PricePreview({
      items: [{ priceId, quantity: 1 }],
      ...(validCountry ? { address: { countryCode: validCountry } } : {}),
    });
    const total = String(result?.data?.details?.lineItems?.[0]?.formattedTotals?.total || '');
    const subtotal = String(result?.data?.details?.lineItems?.[0]?.formattedTotals?.subtotal || '');
    const tax = String(result?.data?.details?.lineItems?.[0]?.formattedTotals?.tax || '');
    return total
      ? {
        total,
        ...(subtotal ? { subtotal } : {}),
        ...(tax ? { tax } : {}),
        currency: String(result?.data?.currencyCode || ''),
      }
      : null;
  } catch {
    return null;
  }
}

/** Opens the transaction in `?_ptxn=` (Paddle default payment link / hosted checkout URL). */
export async function openPaddleCheckoutFromUrl(search: string): Promise<boolean> {
  const transactionId = transactionIdFromSearch(search);
  if (!transactionId) return false;
  if (!liveCheckoutHostAllowed()) return false;
  const pending = loadPaddle();
  if (!pending) return false;
  const paddle = await pending;
  if (!paddle) return false;
  await new Promise((resolve) => setTimeout(resolve, AUTO_OPEN_GRACE_MS));
  if (!checkoutLoaded) paddle.Checkout.open(checkoutOptions(transactionId));
  return true;
}
