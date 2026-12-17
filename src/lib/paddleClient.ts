/**
 * Paddle.js overlay checkout.
 * Missing token or price id returns false so callers can use the hosted URL
 * or the pricing fallback without throwing.
 */
import { initializePaddle, type Paddle } from '@paddle/paddle-js';

let paddlePromise: Promise<Paddle | undefined> | null = null;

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

export async function openPaddleCheckout(opts: {
  priceId?: string | null;
  email?: string | null;
  userId?: string | null;
  planId?: string;
  billingCycle?: string;
}): Promise<boolean> {
  const token = paddleClientToken();
  const priceId = String(opts.priceId || '').trim();
  if (!token || !priceId || typeof window === 'undefined') return false;

  if (!paddlePromise) {
    paddlePromise = initializePaddle({
      environment: paddleClientEnv(),
      token,
      eventCallback(event) {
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

  const paddle = await paddlePromise;
  if (!paddle) return false;
  paddle.Checkout.open({
    items: [{ priceId, quantity: 1 }],
    customData: {
      user_id: opts.userId || '',
      plan_id: opts.planId || '',
      billing_cycle: opts.billingCycle || '',
      email: opts.email || '',
    },
    ...(opts.email ? { customer: { email: opts.email } } : {}),
  });
  return true;
}
