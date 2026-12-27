import * as React from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { buttonVariants, type ButtonProps } from '@/components/ui/button';
import { useSession } from '@/contexts/SessionContext';
import {
  attachCheckoutIdentity,
  getBillingFallbackUrl,
  parseCheckoutTarget,
} from '@/lib/checkout';
import { openCheckout } from '@/services/billing';
import { requestCheckoutSession } from '@/lib/billing/startCheckout';
import {
  buildHandoffAuthRedirectUrl,
  isHandoffCheckoutEnabled,
  isOnDedicatedCheckoutHost,
  requestCheckoutHandoff,
} from '@/lib/billing/handoffClient';
import { openPaddleCheckout } from '@/lib/paddleClient';
import { getGuestState } from '@/lib/guestMode';
import { CheckoutConsentDialog } from '@/components/checkout/CheckoutConsentDialog';
import { trackGrowthEvent } from '@/lib/growth/client';
import { trackEvent } from '@/lib/analytics';
import { PLAN_PRICES_USD } from '@/config/money';
import { CHECKOUT_CONSENT_VERSION } from '@/config/legal';
import {
  CHECKOUT_SUPPORT_HINT,
  CHECKOUT_UNAVAILABLE_HEADING,
  CheckoutUnavailableError,
  checkoutSupportHref,
} from '@/lib/billing/paymentFallback';

export function openHostedCheckout(
  checkoutUrl: string,
  userEmail?: string | null,
  userId?: string | null,
): void {
  try {
    openCheckout({ checkoutUrl, email: userEmail, userId });
  } catch (err) {
    console.error('[Checkout] Open failed', err);
    toast.error('Could not open checkout. Please disable your ad blocker and try again.');
  }
}

interface CheckoutButtonProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  overlay?: boolean;
  planId?: string;
  billingCycle?: string;
}

export const CheckoutButton = React.forwardRef<HTMLAnchorElement, CheckoutButtonProps>(
  ({ href, variant = 'default', size = 'default', className, children, overlay = true, onClick, planId, billingCycle, ...props }, ref) => {
    const { user, session } = useSession();
    const [busy, setBusy] = React.useState(false);
    const [consentOpen, setConsentOpen] = React.useState(false);
    const inferred = parseCheckoutTarget(href);
    const resolvedPlanId = planId || inferred.planId || 'standard';
    const resolvedCycle = resolvedPlanId === 'single_pass'
      ? 'once'
      : (billingCycle || inferred.billingCycle || 'monthly');
    const safeHref = attachCheckoutIdentity(href || getBillingFallbackUrl(resolvedPlanId, resolvedCycle), user?.email, user?.id);

    const checkoutValueUsd = (() => {
      if (resolvedPlanId === 'single_pass') return PLAN_PRICES_USD.single_pass.oneTime / 100;
      const tier = PLAN_PRICES_USD[resolvedPlanId as 'standard' | 'pro' | 'elite' | 'enterprise'];
      if (!tier) return undefined;
      return (resolvedCycle === 'yearly' ? tier.annual : tier.monthly) / 100;
    })();

    const handleClick: React.MouseEventHandler<HTMLAnchorElement> = (event) => {
      onClick?.(event);
      if (event.defaultPrevented) return;
      if (!overlay) return;
      event.preventDefault();
      trackEvent('plan_selected', {
        plan_id: resolvedPlanId,
        billing_cycle: resolvedCycle,
        value: checkoutValueUsd,
        currency: 'USD',
      });
      // Explicit Terms of Service + Refund Policy acceptance is required before any checkout is created.
      setConsentOpen(true);
    };

    const startAcceptedCheckout = () => {
      setConsentOpen(false);
      const emitCheckoutInitiated = () => {
        void trackGrowthEvent('checkout_initiated', { plan: resolvedPlanId });
        trackEvent('checkout_initiated', {
          plan_id: resolvedPlanId,
          billing_cycle: resolvedCycle,
          value: checkoutValueUsd,
          currency: 'USD',
        });
      };
      const open = (url: string) => openHostedCheckout(url, user?.email, user?.id);

      setBusy(true);
      const consentPayload = {
        termsAccepted: true,
        refundPolicyAccepted: true,
        version: CHECKOUT_CONSENT_VERSION,
      };
      if (isOnDedicatedCheckoutHost()) {
        setBusy(false);
        window.location.assign(buildHandoffAuthRedirectUrl(resolvedPlanId, resolvedCycle));
        return;
      }
      if (isHandoffCheckoutEnabled()) {
        if (!session?.access_token) {
          setBusy(false);
          window.location.assign(buildHandoffAuthRedirectUrl(resolvedPlanId, resolvedCycle));
          return;
        }
        emitCheckoutInitiated();
        void requestCheckoutHandoff({
          planId: resolvedPlanId,
          billingCycle: resolvedCycle,
          accessToken: session.access_token,
          consent: consentPayload,
        })
          .then((handoff) => {
            window.location.assign(handoff.handoffUrl);
          })
          .catch((err) => {
            console.warn('[Checkout] Handoff failed', err);
            const message = err instanceof Error ? err.message : 'Could not start checkout. Please try again.';
            toast.error(CHECKOUT_UNAVAILABLE_HEADING, {
              description: message,
              action: {
                label: 'Contact support',
                onClick: () => {
                  window.location.href = checkoutSupportHref();
                },
              },
              duration: 10000,
            });
          })
          .finally(() => setBusy(false));
        return;
      }

      emitCheckoutInitiated();
      void requestCheckoutSession({
        userId: user?.id,
        email: user?.email,
        planId: resolvedPlanId,
        billingCycle: resolvedCycle,
        accessToken: session?.access_token,
        guestId: user ? undefined : getGuestState().id,
        // This function runs only from the dialog's confirm button, which is
        // enabled only after both boxes are ticked.
        consent: consentPayload,
      })
        .then(async (checkout) => {
          const opened = await openPaddleCheckout({
            transactionId: checkout.transactionId,
            email: user?.email,
          }).catch(() => false);
          if (!opened) open(checkout.url);
        })
        .catch((err) => {
          console.warn('[Checkout] Hosted checkout failed', err);
          const unavailable = err instanceof CheckoutUnavailableError ? err : null;
          const message = unavailable?.message
            || (err instanceof Error ? err.message : 'Could not start checkout. Please try again.');
          toast.error(CHECKOUT_UNAVAILABLE_HEADING, {
            description: message.includes(CHECKOUT_UNAVAILABLE_HEADING) ? CHECKOUT_SUPPORT_HINT : message,
            action: {
              label: 'Contact support',
              onClick: () => {
                window.location.href = checkoutSupportHref();
              },
            },
            duration: 10000,
          });
        })
        .finally(() => setBusy(false));
    };

    return (
      <>
      <a
        ref={ref}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(buttonVariants({ variant, size }), className, busy && 'opacity-70 pointer-events-none')}
        aria-busy={busy}
        onClick={handleClick}
        {...props}
      >
        {children}
      </a>
      <CheckoutConsentDialog
        open={consentOpen}
        onOpenChange={setConsentOpen}
        onConfirm={startAcceptedCheckout}
        busy={busy}
      />
      </>
    );
  }
);

CheckoutButton.displayName = 'CheckoutButton';
