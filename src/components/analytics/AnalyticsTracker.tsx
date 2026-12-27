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
import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { useSession } from '@/contexts/SessionContext';
import { trackGrowthEvent } from '@/lib/growth/client';
import {
  captureTrafficAttribution,
  consumePendingSignup,
  createVercelAnalyticsBeforeSend,
  isSensitiveAnalyticsHostOrPath,
  sanitizeAnalyticsPath,
  trackConfirmedSignupOnce,
  trackEvent,
  trackEventOncePerSession,
  trackLoginOncePerSession,
  trackReturningUserOncePerSession,
} from '@/lib/analytics';

const LANDING_ROUTE_PREFIXES = [
  '/',
  '/features',
  '/enterprise',
  '/fit-score',
  '/proposal-checker',
  '/tools',
  '/proposals-for',
  '/get-hired-at',
  '/how-to-get-job-at',
  '/resume-for',
  '/ats-resume-checker',
  '/best-resume-for',
  '/upwork-proposal',
  '/fiverr-proposal',
  '/best-proposal',
  '/acceptance-rate',
  '/proposal/',
  '/resume/',
  '/proposal-template/',
];

function isLandingPath(pathname: string): boolean {
  const clean = sanitizeAnalyticsPath(pathname);
  if (clean === '/') return true;
  return LANDING_ROUTE_PREFIXES.some((prefix) => prefix !== '/' && (clean === prefix || clean.startsWith(`${prefix}/`) || clean.startsWith(prefix)));
}

export function AnalyticsTracker() {
  const location = useLocation();
  const { user, sessionReady } = useSession();
  const lastPricingVisitRef = useRef<string | null>(null);
  const vercelBeforeSend = useMemo(() => createVercelAnalyticsBeforeSend(), []);

  // Capture attribution, traffic_source, landing_page_view, pricing_viewed, and returning_user.
  useEffect(() => {
    if (isSensitiveAnalyticsHostOrPath(window.location.hostname, location.pathname)) {
      return;
    }

    const attribution = captureTrafficAttribution(window.location.href, document.referrer);

    trackEventOncePerSession('traffic_source', 'entry', {
      source: attribution.source,
      medium: attribution.medium,
      campaign: attribution.campaign,
      term: attribution.term,
      content: attribution.content,
      referrer_host: attribution.referrer_host,
      has_utm: attribution.has_utm,
      gclid_present: attribution.gclid_present,
    });

    const cleanPath = sanitizeAnalyticsPath(location.pathname);
    if (isLandingPath(cleanPath)) {
      trackEventOncePerSession('landing_page_view', cleanPath, {
        landing_path: cleanPath,
        utm_source: attribution.source,
        utm_medium: attribution.medium,
        utm_campaign: attribution.campaign,
        referrer_host: attribution.referrer_host,
      });
    }

    if (cleanPath === '/pricing') {
      const visitKey = `${cleanPath}:${location.search}`;
      if (lastPricingVisitRef.current !== visitKey) {
        lastPricingVisitRef.current = visitKey;
        const params = new URLSearchParams(location.search);
        trackEvent('pricing_viewed', {
          plan_param: params.get('plan') || 'none',
          cycle_param: params.get('cycle') || 'none',
          utm_source: attribution.source,
        });
      }
    } else {
      lastPricingVisitRef.current = null;
    }

    trackReturningUserOncePerSession(Boolean(user));
  }, [location.pathname, location.search, user]);

  // Confirmed signup (covers email-confirmation + Google OAuth) & login tracking.
  useEffect(() => {
    if (!sessionReady || !user?.id) return;
    if (isSensitiveAnalyticsHostOrPath(window.location.hostname, location.pathname)) return;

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
  }, [sessionReady, user, location.pathname]);

  // Mount cookieless Vercel Web Analytics everywhere except isolated checkout handoff host/path.
  if (typeof window !== 'undefined' && isSensitiveAnalyticsHostOrPath(window.location.hostname, location.pathname)) {
    return null;
  }

  return <Analytics beforeSend={vercelBeforeSend} />;
}
