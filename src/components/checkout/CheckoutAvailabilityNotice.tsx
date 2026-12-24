import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CHECKOUT_UNAVAILABLE_DESCRIPTION,
  CHECKOUT_UNAVAILABLE_HEADING,
  SUPPORT_CONTACT_PATH,
} from '@/config/supportChannel';

export function CheckoutAvailabilityNotice() {
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/billing/config-check', { headers: { Accept: 'application/json' } })
      .then((res) => res.json().catch(() => ({})))
      .then((data: { checkoutReady?: unknown }) => {
        if (!cancelled) setPending(data.checkoutReady !== true);
      })
      .catch(() => {
        if (!cancelled) setPending(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!pending) return null;

  return (
    <aside
      className="mx-auto mb-8 max-w-3xl rounded-2xl border border-amber-400/25 bg-amber-500/10 px-4 py-4 text-left sm:px-5"
      role="status"
      aria-live="polite"
    >
      <h2 className="text-base font-semibold text-amber-50 sm:text-lg">{CHECKOUT_UNAVAILABLE_HEADING}</h2>
      <p className="mt-2 text-sm leading-relaxed text-amber-100/90">{CHECKOUT_UNAVAILABLE_DESCRIPTION}</p>
      <p className="mt-3 text-sm text-amber-100/80">
        This is a payment-provider approval step, not a problem with your account or card.
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Link
          to="/pricing"
          className="inline-flex min-h-10 items-center justify-center rounded-lg border border-amber-300/40 px-4 text-sm font-medium text-amber-50 hover:bg-amber-400/10"
        >
          Review plans
        </Link>
        <Link
          to={SUPPORT_CONTACT_PATH}
          className="inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-amber-100 underline-offset-2 hover:underline"
        >
          Contact support
        </Link>
      </div>
    </aside>
  );
}
