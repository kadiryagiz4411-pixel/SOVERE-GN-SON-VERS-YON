import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';

interface CheckoutConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called only after both the Terms of Service and the Refund Policy were accepted. */
  onConfirm: () => void;
  busy?: boolean;
}

/**
 * Explicit legal acceptance step shown before any Paddle checkout is created.
 * Both checkboxes always start unchecked and are reset every time the dialog opens.
 */
export function CheckoutConsentDialog({ open, onOpenChange, onConfirm, busy = false }: CheckoutConsentDialogProps) {
  const [acceptTerms, setAcceptTerms] = React.useState(false);
  const [acceptRefund, setAcceptRefund] = React.useState(false);
  const termsId = React.useId();
  const refundId = React.useId();

  React.useEffect(() => {
    if (open) {
      setAcceptTerms(false);
      setAcceptRefund(false);
    }
  }, [open]);

  const accepted = acceptTerms && acceptRefund;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[1000] bg-black/80" />
        <DialogPrimitive.Content
          data-testid="checkout-consent-dialog"
          className="fixed left-1/2 top-1/2 z-[1001] max-h-[90vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-950 p-5 text-zinc-100 shadow-xl sm:p-6"
          onClick={(event) => event.stopPropagation()}
        >
          <DialogPrimitive.Title className="pr-6 text-lg font-semibold">
            Before you continue to checkout
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-2 text-sm text-zinc-400">
            Please confirm that you have read and accept our policies. Payment is processed by Paddle.com,
            our Merchant of Record. The next step shows the plan, price, currency and billing period before you pay.
            Subscriptions renew automatically until you cancel; the Single Pass is a one-time payment.{' '}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-amber-400 underline underline-offset-2"
            >
              Privacy Policy
            </a>
          </DialogPrimitive.Description>

          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-3">
              <Checkbox
                id={termsId}
                checked={acceptTerms}
                onCheckedChange={(value) => setAcceptTerms(value === true)}
                className="mt-0.5 h-5 w-5 border-zinc-400"
                aria-required="true"
              />
              <label htmlFor={termsId} className="cursor-pointer text-sm leading-snug text-zinc-200">
                I have read and accept the{' '}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-amber-400 underline underline-offset-2"
                >
                  Terms of Service
                </a>
                .
              </label>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id={refundId}
                checked={acceptRefund}
                onCheckedChange={(value) => setAcceptRefund(value === true)}
                className="mt-0.5 h-5 w-5 border-zinc-400"
                aria-required="true"
              />
              <label htmlFor={refundId} className="cursor-pointer text-sm leading-snug text-zinc-200">
                I have read and accept the{' '}
                <a
                  href="/refund"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-amber-400 underline underline-offset-2"
                >
                  Refund Policy
                </a>
                .
              </label>
            </div>
          </div>

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-11 items-center justify-center rounded-md border border-zinc-700 px-4 text-sm font-medium text-zinc-200 hover:bg-zinc-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="checkout-consent-confirm"
              disabled={!accepted || busy}
              onClick={() => {
                if (accepted && !busy) onConfirm();
              }}
              className="inline-flex h-11 items-center justify-center rounded-md bg-amber-400 px-5 text-sm font-semibold text-black hover:bg-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Continue to secure checkout
            </button>
          </div>

          <DialogPrimitive.Close
            className="absolute right-3 top-3 rounded-sm p-1 text-zinc-400 hover:text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
