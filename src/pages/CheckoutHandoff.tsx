import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { AlertCircle, ArrowLeft, Lock, Loader2 } from 'lucide-react';
import {
  CANONICAL_RETURN_ORIGIN,
  launchHandoffCheckoutOverlay,
  redeemCheckoutHandoff,
  sanitizeCanonicalReturnUrl,
} from '@/lib/billing/handoffClient';
import { isPaddleTransactionId } from '@/lib/paddleClient';

type HandoffState = 'loading' | 'ready' | 'redirecting' | 'error';

const CheckoutHandoff = () => {
  const [state, setState] = useState<HandoffState>('loading');
  const [message, setMessage] = useState('Verifying your secure payment session...');
  const [returnHref, setReturnHref] = useState(`${CANONICAL_RETURN_ORIGIN}/pricing`);
  const startedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const token = (params.get('handoff') || '').trim();
    const ptxn = (params.get('_ptxn') || '').trim();

    if (!token && isPaddleTransactionId(ptxn)) {
      // Paddle Default Payment Link (?_ptxn=...) is opened by PaddleTransactionBridge + Paddle.js.
      setState('ready');
      setMessage('Opening secure Paddle checkout...');
      return;
    }

    // Immediately remove the single-use handoff token from the browser URL bar and history.
    if (window.location.search) {
      window.history.replaceState({}, '', '/pay');
    }

    if (!token) {
      setState('error');
      setMessage('Missing payment handoff token. Return to sovereignapp.pro to start checkout.');
      return;
    }

    void redeemCheckoutHandoff(token)
      .then(async (redeemed) => {
        if (!mountedRef.current) return;
        const safeFailed = sanitizeCanonicalReturnUrl(redeemed.returnUrls.failed, '/pricing');
        setReturnHref(sanitizeCanonicalReturnUrl(redeemed.returnUrls.abandoned, '/pricing'));
        setState('ready');
        setMessage('Opening secure Paddle checkout...');

        const opened = await launchHandoffCheckoutOverlay(redeemed, {
          onCompleted: (url) => {
            if (mountedRef.current) {
              setState('redirecting');
              setMessage('Payment received. Returning to sovereignapp.pro to confirm activation...');
            }
            window.location.assign(url);
          },
          onCancelled: (url) => {
            if (mountedRef.current) {
              setState('redirecting');
              setMessage('Checkout cancelled. Returning to sovereignapp.pro...');
            }
            window.location.assign(url);
          },
          onFailed: (url) => {
            if (!mountedRef.current) return;
            setState('error');
            setReturnHref(url);
            setMessage('Checkout could not be completed. Return to sovereignapp.pro to try again.');
          },
        }).catch(() => false);

        if (!opened && mountedRef.current) {
          setState('error');
          setReturnHref(safeFailed);
          setMessage('Could not initialize payment overlay. Return to sovereignapp.pro to try again.');
        }
      })
      .catch((err) => {
        if (!mountedRef.current) return;
        setState('error');
        setMessage(err instanceof Error ? err.message : 'Payment handoff could not be verified.');
      });
  }, []);

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-card border border-border rounded-2xl p-8 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-full bg-primary/10 flex items-center justify-center">
          {state === 'error' ? (
            <AlertCircle className="w-7 h-7 text-destructive" />
          ) : state === 'ready' ? (
            <Lock className="w-7 h-7 text-primary" />
          ) : (
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
          )}
        </div>
        <h1 className="text-xl font-bold text-foreground">
          {state === 'error' ? 'Checkout Session Unavailable' : 'Sovereign Secure Checkout'}
        </h1>
        <p className="text-sm text-muted-foreground">{message}</p>
        <p className="text-xs text-muted-foreground">
          Subscriptions and credits activate on sovereignapp.pro only after Paddle confirms payment via webhook.
        </p>
        <Button
          variant="outline"
          className="w-full"
          onClick={() => window.location.assign(returnHref)}
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Return to sovereignapp.pro
        </Button>
      </div>
    </div>
  );
};

export default CheckoutHandoff;
