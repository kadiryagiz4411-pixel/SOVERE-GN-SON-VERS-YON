/**
 * AnalyticsTracker — mounted once inside <BrowserRouter> in App.tsx.
 *
 * Responsibilities:
 * - Preserves UTM attribution across SPA navigation (`captureTrafficAttribution`).
 * - Emits consent-gated, deduplicated journey events (`traffic_source`,
 *   `landing_page_view`, `pricing_viewed`, `returning_user`, confirmed `signup_completed`
 *   for email-confirm & Google OAuth, and `login`).
 * - Does NOT emit a manual duplicate `page_view` (GTM-P5K98SVW -> G-FBS4JZCR68
 *   Enhanced Measurement already tracks initial + React Router pushState page views).
 * - Mounts cookieless Vercel Web Analytics with strict URL/token sanitization.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { useSession } from '@/contexts/SessionContext';
import { trackGrowthEvent } from '@/lib/growth/client';
import { CONSENT_UPDATED_EVENT, readConsent } from '@/lib/cookieConsent';
import {
  consumePendingSignup,
  createVercelAnalyticsBeforeSend,
  isSensitiveAnalyticsHostOrPath,
  trackConfirmedSignupOnce,
  trackLoginOncePerSession,
  trackPageEntryEvents,
} from '@/lib/analytics';

export function AnalyticsTracker() {
  const location = useLocation();
  const { user, sessionReady } = useSession();
  const lastPricingVisitRef = useRef<string | null>(null);
  const [consentVersion, setConsentVersion] = useState(0);
  const vercelBeforeSend = useMemo(() => createVercelAnalyticsBeforeSend(), []);

  // Re-run current-page entry tracking once if the visitor grants cookie consent after landing.
  useEffect(() => {
    const onConsentUpdated = () => {
      if (readConsent() === 'granted') {
        setConsentVersion((v) => v + 1);
      }
    };
    window.addEventListener(CONSENT_UPDATED_EVENT, onConsentUpdated);
    return () => window.removeEventListener(CONSENT_UPDATED_EVENT, onConsentUpdated);
  }, []);

  // Capture attribution, traffic_source, landing_page_view, pricing_viewed, and returning_user.
  useEffect(() => {
    lastPricingVisitRef.current = trackPageEntryEvents({
      pathname: location.pathname,
      search: location.search,
      href: window.location.href,
      referrer: document.referrer,
      isAuthenticated: Boolean(user),
      lastPricingVisitKey: lastPricingVisitRef.current,
    });
  }, [location.pathname, location.search, user, consentVersion]);

  // Confirmed signup (covers email-confirmation + Google OAuth) & login tracking.
  useEffect(() => {
    if (!sessionReady || !user?.id) return;
    if (isSensitiveAnalyticsHostOrPath(window.location.hostname, location.pathname)) return;
    if (readConsent() !== 'granted') return;

    const emailConfirmed = Boolean(user.email_confirmed_at || (user as { confirmed_at?: string | null }).confirmed_at);
    if (!emailConfirmed) return;

    const provider = String(user.app_metadata?.provider || 'email').toLowerCase() === 'google' ? 'google' : 'email';
    const pending = consumePendingSignup();
    const createdAtMs = user.created_at ? Date.parse(user.created_at) : Number.NaN;
    const isFreshAccount = Number.isFinite(createdAtMs) && (Date.now() - createdAtMs) < 24 * 60 * 60 * 1000;

    if (pending || isFreshAccount) {
      const method = pending?.method ?? provider;
      const recorded = trackConfirmedSignupOnce({
        userId: user.id,
        method,
        // Email password signups already emitted sign_up on supabase.auth.signUp success;
        // OAuth signups emit sign_up here once confirmed.
        emitSignUpAlso: method === 'google',
      });
      if (recorded) {
        void trackGrowthEvent('registration_completed', { method });
      }
    } else {
      trackLoginOncePerSession(provider);
    }
  }, [sessionReady, user, location.pathname, consentVersion]);

  // Mount cookieless Vercel Web Analytics everywhere except isolated checkout handoff host/path.
  if (typeof window !== 'undefined' && isSensitiveAnalyticsHostOrPath(window.location.hostname, location.pathname)) {
    return null;
  }

  return <Analytics beforeSend={vercelBeforeSend} />;
}
