/**
 * Paddle.js overlay checkout.
 * Only opens transactions created by POST /api/billing/checkout, so price,
 * custom_data and customer come from the server. Missing token or transaction
 * id returns false so callers can use the hosted URL or the pricing fallback.
 */
import { initializePaddle, type Paddle } from '@paddle/paddle-js';

let paddlePromise: Promise<Paddle | undefined> | null = null;
let checkoutLoaded = false;

const TRANSACTION_ID = /^txn_[a-z0-9]{10,64}$/i;
/** Paddle.js opens `_ptxn` itself on initialize; wait this long before opening it explicitly. */
const AUTO_OPEN_GRACE_MS = 1500;

export function paddleClientToken(): string {
  try {
    return String(import.meta.env.VITE_PADDLE_CLIENT_TOKEN || '').trim();
  } catch {
    return '';
  }
}

export function paddleClientEnv(): 'sandbox' | 'production' {
  try {
    return String(import.meta.env.VITE_PADDLE_ENV || '').toLowerCase() === 'sandbox'
      ? 'sandbox'
      : 'production';
  } catch {
    return 'production';
  }
}

export function paddleClientReady(): boolean {
  return Boolean(paddleClientToken());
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
  const token = paddleClientToken();
  if (!token || typeof window === 'undefined') return null;
  if (!paddlePromise) {
    paddlePromise = initializePaddle({
      environment: paddleClientEnv(),
      token,
      eventCallback(event) {
        if (event?.name === 'checkout.loaded') checkoutLoaded = true;
        if (event?.name === 'checkout.closed') checkoutLoaded = false;
        if (event?.name === 'checkout.completed') {
          const txn = String((event.data as { transaction_id?: string } | undefined)?.transaction_id || '');
          const query = txn ? `&checkout_id=${encodeURIComponent(txn)}` : '';
          window.location.assign(`/dashboard?payment=success${query}`);
        }
      },
    }).catch((err) => {
      paddlePromise = null;
      throw err;
    });
  }
  return paddlePromise;
}

export async function openPaddleCheckout(opts: { transactionId?: string | null }): Promise<boolean> {
  const transactionId = String(opts.transactionId || '').trim();
  if (!isPaddleTransactionId(transactionId)) return false;
  const pending = loadPaddle();
  if (!pending) return false;
  const paddle = await pending;
  if (!paddle) return false;
  paddle.Checkout.open({ transactionId });
  return true;
}

/** Opens the transaction in `?_ptxn=` (Paddle default payment link / hosted checkout URL). */
export async function openPaddleCheckoutFromUrl(search: string): Promise<boolean> {
  const transactionId = transactionIdFromSearch(search);
  if (!transactionId) return false;
  const pending = loadPaddle();
  if (!pending) return false;
  const paddle = await pending;
  if (!paddle) return false;
  await new Promise((resolve) => setTimeout(resolve, AUTO_OPEN_GRACE_MS));
  if (!checkoutLoaded) paddle.Checkout.open({ transactionId });
  return true;
}
