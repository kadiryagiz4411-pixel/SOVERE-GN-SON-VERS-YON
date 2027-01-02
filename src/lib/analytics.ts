/**
 * Sovereign Analytics & User Journey Tracker
 *
 * - Primary destination: Google Analytics 4 (`G-FBS4JZCR68`, loaded via `GTM-P5K98SVW`).
 * - Respects Consent Mode v2: custom events fire only when `readConsent() === 'granted'`.
 * - Zero PII: strips email, name, CV/proposal text, JWTs, and sensitive tokens.
 * - Sensitive routes (`/pay`, `pay.sovereignapp.pro`) never emit browser analytics.
 * - Prevents duplicate page_view (GTM Enhanced Measurement owns SPA `page_view`) and
 *   deduplicates session/burst events cleanly.
 */

import { readConsent } from '@/lib/cookieConsent';

export type EventName =
  // Traffic & attribution
  | 'page_view'
  | 'session_start'
  | 'landing_page_view'
  | 'traffic_source'
  // Registration & onboarding
  | 'sign_up'
  | 'signup_completed'
  | 'login'
  | 'onboarding_started'
  | 'onboarding_completed'
  // Product usage
  | 'cv_created'
  | 'cv_uploaded'
  | 'cv_optimized'
  | 'proposal_generated'
  | 'proposal_refined'
  | 'job_analysis_completed'
  | 'fit_analysis_completed'
  | 'document_exported'
  // Guided Job URL -> CV / Proposal workflow events (safe metadata only, zero PII/raw text)
  | 'job_url_submitted'
  | 'job_url_extraction_completed'
  | 'job_url_extraction_failed'
  | 'cv_job_match_started'
  | 'cv_job_match_completed'
  | 'tailored_cv_generation_started'
  | 'tailored_cv_generation_completed'
  | 'proposal_job_match_completed'
  | 'job_proposal_generation_started'
  | 'job_proposal_generation_completed'
  // Conversion (purchase_completed / subscription_* are server-verified only)
  | 'pricing_viewed'
  | 'plan_selected'
  | 'checkout_initiated'
  | 'purchase_completed'
  | 'subscription_started'
  | 'subscription_cancelled'
  // Retention
  | 'returning_user'
  | 'repeat_cv_action'
  | 'repeat_proposal_action'
  // Existing backward-compatible conversion & landing events
  | 'cta_click'
  | 'signup_start'
  | 'signup_complete'
  | 'upgrade_click'
  | 'resume_generated'
  | 'score_viewed'
  | 'scroll_depth'
  | 'exit_intent_shown'
  | 'exit_intent_converted'
  | 'email_capture'
  | 'segment_selected'
  | 'platform_selected'
  | 'cluster_selected'
  | 'profession_selected'
  | 'freelance_score_viewed'
  | 'output_language_changed'
  | 'cultural_tone_changed'
  | 'proposal_regenerated'
  | 'proposal_exported'
  | 'proposal_copied'
  | 'upgrade_prompt_shown'
  | 'upgrade_prompt_clicked'
  | 'demo_generate_click'
  | 'demo_to_signup'
  | 'hero_cta_click'
  | 'acceptance_predictor_start'
  | 'acceptance_predictor_reveal_cta'
  | 'acceptance_predictor_file_drop'
  | 'acceptance_score_page_view'
  | 'lead_form_submit'
  | 'popup_submit'
  | 'user_registered'
  | 'user_upgraded'
  | 'fit_score_checked'
  | 'fit_score_rewrite_cta'
  | 'opportunity_search_started'
  | 'opportunity_search_completed'
  | 'opportunity_search_partial'
  | 'opportunity_search_failed'
  | 'opportunity_viewed'
  | 'opportunity_saved'
  | 'opportunity_unsaved'
  | 'opportunity_application_started'
  | 'opportunity_application_confirmed'
  | 'opportunity_reported_expired'
  | 'opportunity_relevance_feedback'
  | 'writing_generation_started'
  | 'writing_generation_completed'
  | 'writing_generation_failed'
  | 'writing_quality_feedback'
  | 'writing_revision_requested'
  | 'writing_document_approved'
  | 'application_created'
  | 'application_status_updated'
  | 'application_followup_scheduled'
  | 'application_followup_completed'
  | 'application_interview_marked'
  | 'application_outcome_reported'
  | 'application_review_completed'
  | 'b2b_job_specification_created'
  | 'b2b_cv_batch_started'
  | 'b2b_cv_processed'
  | 'b2b_cv_processing_failed'
  | 'b2b_batch_report_viewed'
  | 'b2b_candidate_reviewed'
  | 'b2b_report_exported'
  | 'opportunity_source_unavailable'
  | 'opportunity_verification_failed'
  | 'opportunity_duplicate_removed'
  | 'opportunity_expired'
  | 'opportunity_cache_fallback'
  | 'writing_quality_validation_failed'
  | 'subscription_cancel_feedback'
  | 'seo_landing_view'
  | 'free_tool_started'
  | 'free_tool_completed'
  | 'signup_cta_clicked'
  | 'first_product_action';

export type AnalyticsParamValue = string | number | boolean | undefined;

export interface EventParams {
  [key: string]: AnalyticsParamValue;
}

export interface TrafficAttribution {
  source: string;
  medium: string;
  campaign: string;
  term: string;
  content: string;
  gclid_present: boolean;
  referrer_host: string;
  landing_path: string;
  has_utm: boolean;
}

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

const ATTRIBUTION_KEY = 'sovereign_traffic_attribution_v1';
const FIRST_SEEN_KEY = 'sovereign_first_seen_at_v1';
const PENDING_SIGNUP_KEY = 'sovereign_pending_signup_v1';
const SIGNUP_RECORDED_PREFIX = 'sovereign_signup_recorded_v1_';
const CV_ACTION_COUNT_KEY = 'sovereign_cv_actions_count_v1';
const PROPOSAL_ACTION_COUNT_KEY = 'sovereign_proposal_actions_count_v1';
const SESSION_EVENT_PREFIX = 'sovereign_ga_once_';
const GA_DEBUG_KEY = 'sovereign_ga_debug';

const SENSITIVE_QUERY_KEYS = new Set([
  'handoff',
  '_ptxn',
  'checkout_id',
  'checkoutid',
  'token',
  'access_token',
  'refresh_token',
  'code',
  'sharecode',
  'share_code',
  'email',
  'key',
  'api_key',
  'apikey',
  'password',
  'secret',
  'session',
  'jwt',
]);

const FORBIDDEN_PARAM_KEY =
  /email|full_?name|first_?name|last_?name|user_?name|phone|address|cv_?text|resume_?text|proposal_?text|job_?text|job_?description|document_?text|content|body|password|token|secret|api_?key|cookie|jwt|authorization|handoff|checkout_?id/i;

/**
 * Narrow allowlist for standardized attribution keys whose name contains a blocked substring
 * (`utm_content` contains `content`). Values still go through full email/JWT/Bearer/length scrubbing.
 */
const EXPLICITLY_ALLOWED_PARAM_KEYS: ReadonlySet<string> = new Set(['utm_content']);

const EMAIL_VALUE_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const JWT_VALUE_RE = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
const BEARER_VALUE_RE = /^Bearer\s+/i;

const SERVER_ONLY_EVENTS: ReadonlySet<EventName> = new Set([
  'purchase_completed',
  'subscription_started',
  'subscription_cancelled',
]);

const DEDUP_WINDOW_MS = 1500;
const recentEvents = new Map<string, number>();

export function isSensitiveAnalyticsHostOrPath(hostname?: string, pathname?: string): boolean {
  const host = String(hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).toLowerCase();
  const path = String(pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '')).replace(/\/+$/, '') || '/';
  if (host === 'pay.sovereignapp.pro') return true;
  if (path === '/pay' || path.startsWith('/pay/')) return true;
  return false;
}

export function sanitizeAnalyticsPath(rawPath: string): string {
  const path = (rawPath || '/').split('?')[0].split('#')[0] || '/';
  if (/^\/p\/[^/]+/i.test(path)) return '/p/[token]';
  if (/^\/share\/[^/]+/i.test(path)) return '/share/[code]';
  if (/^\/reports\/[^/]+/i.test(path)) return '/reports/[slug]';
  if (/^\/invite\/[^/]+/i.test(path)) return '/invite/[code]';
  if (/^\/reset-password/i.test(path)) return '/reset-password';
  return path.replace(/\/+$/, '') || '/';
}

export function sanitizeAnalyticsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl, 'https://sovereignapp.pro');
    if (isSensitiveAnalyticsHostOrPath(parsed.hostname, parsed.pathname)) {
      return null;
    }
    parsed.pathname = sanitizeAnalyticsPath(parsed.pathname);
    parsed.hash = '';
    const kept = new URLSearchParams();
    for (const [key, value] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (SENSITIVE_QUERY_KEYS.has(lower)) continue;
      if (EMAIL_VALUE_RE.test(value) || JWT_VALUE_RE.test(value) || value.length > 100) continue;
      kept.set(key, value);
    }
    const qs = kept.toString();
    return `${parsed.origin}${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return null;
  }
}

export function sanitizeAnalyticsParams(params?: EventParams): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  if (!params) return clean;
  for (const [rawKey, rawValue] of Object.entries(params)) {
    if (rawValue === undefined || rawValue === null) continue;
    const key = rawKey.slice(0, 40);
    if (!EXPLICITLY_ALLOWED_PARAM_KEYS.has(key) && FORBIDDEN_PARAM_KEY.test(key)) continue;
    if (typeof rawValue === 'string') {
      const trimmed = rawValue.trim();
      if (!trimmed || trimmed.length > 100) continue;
      if (EMAIL_VALUE_RE.test(trimmed) || JWT_VALUE_RE.test(trimmed) || BEARER_VALUE_RE.test(trimmed)) continue;
      clean[key] = trimmed;
    } else if (typeof rawValue === 'number') {
      if (Number.isFinite(rawValue)) clean[key] = rawValue;
    } else if (typeof rawValue === 'boolean') {
      clean[key] = rawValue;
    }
  }
  return clean;
}

export function isAnalyticsDebugMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('ga_debug') === '1' || params.get('debug_mode') === 'true') {
      localStorage.setItem(GA_DEBUG_KEY, '1');
      return true;
    }
    if (params.get('ga_debug') === '0') {
      localStorage.removeItem(GA_DEBUG_KEY);
      return false;
    }
    return localStorage.getItem(GA_DEBUG_KEY) === '1';
  } catch {
    return false;
  }
}

function readSessionStorage(key: string): string | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function readLocalStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeLocalStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

function removeLocalStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    /* private mode */
  }
}

export function captureTrafficAttribution(href?: string, referrer?: string): TrafficAttribution {
  const existingRaw = readSessionStorage(ATTRIBUTION_KEY);
  const currentHref = href ?? (typeof window !== 'undefined' ? window.location.href : 'https://sovereignapp.pro/');
  const currentReferrer = referrer ?? (typeof document !== 'undefined' ? document.referrer : '');

  let parsed: URL;
  try {
    parsed = new URL(currentHref, 'https://sovereignapp.pro');
  } catch {
    parsed = new URL('https://sovereignapp.pro/');
  }

  const sp = parsed.searchParams;
  const utmSource = (sp.get('utm_source') || '').trim().slice(0, 60);
  const utmMedium = (sp.get('utm_medium') || '').trim().slice(0, 60);
  const utmCampaign = (sp.get('utm_campaign') || '').trim().slice(0, 80);
  const utmTerm = (sp.get('utm_term') || '').trim().slice(0, 80);
  const utmContent = (sp.get('utm_content') || '').trim().slice(0, 80);
  const gclidPresent = Boolean(sp.get('gclid'));
  const hasUtm = Boolean(utmSource || utmMedium || utmCampaign || gclidPresent);

  if (existingRaw && !hasUtm) {
    try {
      return JSON.parse(existingRaw) as TrafficAttribution;
    } catch {
      /* rebuild */
    }
  }

  let refHost = 'direct';
  if (currentReferrer) {
    try {
      const refUrl = new URL(currentReferrer);
      if (refUrl.hostname && refUrl.hostname.toLowerCase() !== parsed.hostname.toLowerCase()) {
        refHost = refUrl.hostname.toLowerCase().slice(0, 80);
      }
    } catch {
      refHost = 'direct';
    }
  }

  const attribution: TrafficAttribution = {
    source: utmSource || (gclidPresent ? 'google' : refHost),
    medium: utmMedium || (gclidPresent ? 'cpc' : refHost === 'direct' ? 'none' : 'referral'),
    campaign: utmCampaign || 'none',
    term: utmTerm || 'none',
    content: utmContent || 'none',
    gclid_present: gclidPresent,
    referrer_host: refHost,
    landing_path: sanitizeAnalyticsPath(parsed.pathname),
    has_utm: hasUtm,
  };

  writeSessionStorage(ATTRIBUTION_KEY, JSON.stringify(attribution));
  return attribution;
}

export function getTrafficAttribution(): TrafficAttribution {
  const existingRaw = readSessionStorage(ATTRIBUTION_KEY);
  if (existingRaw) {
    try {
      return JSON.parse(existingRaw) as TrafficAttribution;
    } catch {
      /* fall through */
    }
  }
  return captureTrafficAttribution();
}

export function resetAnalyticsDedupForTests(): void {
  recentEvents.clear();
}

function shouldSuppressBurst(name: EventName, cleanParams: Record<string, string | number | boolean>): boolean {
  const now = Date.now();
  const key = `${name}:${JSON.stringify(cleanParams)}`;
  const last = recentEvents.get(key);
  if (last !== undefined && now - last < DEDUP_WINDOW_MS) {
    return true;
  }
  recentEvents.set(key, now);
  if (recentEvents.size > 100) {
    const cutoff = now - DEDUP_WINDOW_MS * 2;
    for (const [k, ts] of recentEvents.entries()) {
      if (ts < cutoff) recentEvents.delete(k);
    }
  }
  return false;
}

/**
 * Send a standardized GA4 event.
 * - Strictly refuses browser-emitted server-only purchase/subscription events.
 * - Strictly refuses sending before cookie consent is granted.
 * - Refuses sending on sensitive checkout hosts/paths (`/pay`, `pay.sovereignapp.pro`).
 * - Scrubs all PII and deduplicates rapid duplicate calls.
 */
export const trackEvent = (name: EventName, params?: EventParams): boolean => {
  try {
    if (SERVER_ONLY_EVENTS.has(name)) {
      return false;
    }
    if (typeof window === 'undefined') return false;
    if (isSensitiveAnalyticsHostOrPath(window.location.hostname, window.location.pathname)) {
      return false;
    }
    if (readConsent() !== 'granted') {
      return false;
    }

    const cleanParams = sanitizeAnalyticsParams(params);
    if (shouldSuppressBurst(name, cleanParams)) {
      return false;
    }

    const pagePath = sanitizeAnalyticsPath(window.location.pathname);
    const payload: Record<string, string | number | boolean> = {
      page_path: pagePath,
      ...cleanParams,
    };
    if (isAnalyticsDebugMode()) {
      payload.debug_mode = true;
    }

    if (typeof window.gtag === 'function') {
      window.gtag('event', name, payload);
      return true;
    }

    if (import.meta.env.DEV) {
      console.log(`[Analytics] ${name}`, payload);
    }
    return false;
  } catch {
    return false;
  }
};

export function trackEventOncePerSession(name: EventName, dedupSuffix = 'default', params?: EventParams): boolean {
  const storageKey = `${SESSION_EVENT_PREFIX}${name}_${dedupSuffix}`;
  if (readSessionStorage(storageKey) === '1') return false;
  const sent = trackEvent(name, params);
  if (sent) {
    writeSessionStorage(storageKey, '1');
  }
  return sent;
}

export function markPendingSignup(method: 'email' | 'google'): void {
  writeLocalStorage(PENDING_SIGNUP_KEY, JSON.stringify({ method, at: Date.now() }));
}

export function consumePendingSignup(): { method: 'email' | 'google'; at: number } | null {
  const raw = readLocalStorage(PENDING_SIGNUP_KEY);
  if (!raw) return null;
  removeLocalStorage(PENDING_SIGNUP_KEY);
  try {
    const parsed = JSON.parse(raw) as { method?: string; at?: number };
    const method = parsed.method === 'google' ? 'google' : 'email';
    const at = Number(parsed.at || 0);
    // Ignore stale pending flags older than 7 days
    if (!Number.isFinite(at) || Date.now() - at > 7 * 24 * 60 * 60 * 1000) return null;
    return { method, at };
  } catch {
    return null;
  }
}

function opaqueShortId(rawId: string): string {
  // Deterministic non-PII local key suffix (never sent to GA4 as PII)
  let hash = 2166136261;
  for (let i = 0; i < rawId.length; i += 1) {
    hash ^= rawId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Records a confirmed signup once per account on this browser.
 * Covers immediate signups, email-confirmation signups, and Google OAuth signups.
 */
export function trackConfirmedSignupOnce(opts: {
  userId: string;
  method: 'email' | 'google';
  emitSignUpAlso?: boolean;
}): boolean {
  const key = `${SIGNUP_RECORDED_PREFIX}${opaqueShortId(opts.userId)}`;
  if (readLocalStorage(key) === '1') return false;
  const attribution = getTrafficAttribution();
  const baseParams: EventParams = {
    method: opts.method,
    utm_source: attribution.source,
    utm_medium: attribution.medium,
    utm_campaign: attribution.campaign,
  };
  if (opts.emitSignUpAlso) {
    trackEvent('sign_up', baseParams);
  }
  const sent = trackEvent('signup_completed', baseParams);
  if (sent) {
    writeLocalStorage(key, '1');
  }
  return sent;
}

export function trackLoginOncePerSession(method: 'email' | 'google'): boolean {
  return trackEventOncePerSession('login', 'auth', { method });
}

export function trackReturningUserOncePerSession(isAuthenticated: boolean): boolean {
  const now = Date.now();
  const firstSeenRaw = readLocalStorage(FIRST_SEEN_KEY);
  if (!firstSeenRaw) {
    writeLocalStorage(FIRST_SEEN_KEY, String(now));
    return false;
  }
  const firstSeen = Number(firstSeenRaw);
  if (!Number.isFinite(firstSeen)) {
    writeLocalStorage(FIRST_SEEN_KEY, String(now));
    return false;
  }
  const hoursSinceFirst = (now - firstSeen) / (1000 * 60 * 60);
  // Count as returning user on a later session (>= 4 hours since first visit)
  if (hoursSinceFirst < 4) return false;
  const daysSinceFirst = Math.max(0, Math.floor(hoursSinceFirst / 24));
  return trackEventOncePerSession('returning_user', 'session', {
    days_since_first_seen: daysSinceFirst,
    is_authenticated: isAuthenticated,
  });
}

export function recordProductActionAndTrackRepeat(
  kind: 'cv' | 'proposal',
  actionType: 'created' | 'optimized' | 'generated' | 'refined',
): number {
  const storageKey = kind === 'cv' ? CV_ACTION_COUNT_KEY : PROPOSAL_ACTION_COUNT_KEY;
  const prev = Number(readLocalStorage(storageKey) || '0');
  const safePrev = Number.isFinite(prev) && prev >= 0 ? Math.floor(prev) : 0;
  const next = safePrev + 1;
  writeLocalStorage(storageKey, String(next));
  if (next === 1) {
    trackEvent('first_product_action', { action_kind: kind, action_type: actionType });
  }
  if (next >= 2) {
    trackEvent(kind === 'cv' ? 'repeat_cv_action' : 'repeat_proposal_action', {
      action_type: actionType,
      action_count: next,
    });
  }
  return next;
}

export function fileTypeFromName(fileName: string): 'pdf' | 'docx' | 'txt' | 'other' {
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (ext === 'pdf' || ext === 'docx' || ext === 'txt') return ext;
  return 'other';
}

export function scoreBucket(score: number): string {
  if (!Number.isFinite(score)) return 'unknown';
  if (score >= 80) return '80_100';
  if (score >= 60) return '60_79';
  if (score >= 40) return '40_59';
  return '0_39';
}

export function createVercelAnalyticsBeforeSend() {
  return <T extends { url: string }>(event: T): T | null => {
    const cleanUrl = sanitizeAnalyticsUrl(event.url);
    if (!cleanUrl) return null;
    return { ...event, url: cleanUrl };
  };
}

const LANDING_ROUTE_PREFIXES = [
  '/',
  '/features',
  '/enterprise',
  '/fit-score',
  '/cv-job-match',
  '/proposal-checker',
  '/tools',
  '/freelance-jobs',
  '/upwork-proposal-guide',
  '/upwork-proposal-checker',
  '/fiverr-gig-optimizer',
  '/fiverr-gig-description-guide',
  '/freelance-application-tracker',
  '/freelance-job-application-guide',
  '/demo',
  '/cv-builder',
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

export function isLandingAnalyticsPath(pathname: string): boolean {
  const clean = sanitizeAnalyticsPath(pathname);
  if (clean === '/') return true;
  return LANDING_ROUTE_PREFIXES.some(
    (prefix) => prefix !== '/' && (clean === prefix || clean.startsWith(`${prefix}/`) || clean.startsWith(prefix)),
  );
}

/**
 * Emits consent-gated, deduplicated entry/page analytics for the current route:
 * `traffic_source`, `landing_page_view`, `pricing_viewed` (only on `/pricing`), and `returning_user`.
 * Returns the updated `lastPricingVisitKey` so `/pricing` fires at most once per visit even if
 * consent is updated while staying on `/pricing`.
 */
export function trackPageEntryEvents(opts: {
  pathname: string;
  search: string;
  href?: string;
  referrer?: string;
  isAuthenticated: boolean;
  lastPricingVisitKey: string | null;
}): string | null {
  if (typeof window === 'undefined') return opts.lastPricingVisitKey;
  if (isSensitiveAnalyticsHostOrPath(window.location.hostname, opts.pathname)) {
    return opts.lastPricingVisitKey;
  }

  const attribution = captureTrafficAttribution(opts.href ?? window.location.href, opts.referrer ?? document.referrer);

  trackEventOncePerSession('traffic_source', 'entry', {
    utm_source: attribution.source,
    utm_medium: attribution.medium,
    utm_campaign: attribution.campaign,
    utm_term: attribution.term,
    utm_content: attribution.content,
    referrer_host: attribution.referrer_host,
    has_utm: attribution.has_utm,
    gclid_present: attribution.gclid_present,
  });

  const cleanPath = sanitizeAnalyticsPath(opts.pathname);
  if (isLandingAnalyticsPath(cleanPath)) {
    trackEventOncePerSession('seo_landing_view', cleanPath, {
      landing_path: cleanPath,
    });
    trackEventOncePerSession('landing_page_view', cleanPath, {
      landing_path: cleanPath,
      utm_source: attribution.source,
      utm_medium: attribution.medium,
      utm_campaign: attribution.campaign,
      utm_term: attribution.term,
      utm_content: attribution.content,
      referrer_host: attribution.referrer_host,
    });
  }

  let nextPricingVisitKey = opts.lastPricingVisitKey;
  if (cleanPath === '/pricing') {
    const visitKey = `${cleanPath}:${opts.search}`;
    if (opts.lastPricingVisitKey !== visitKey) {
      const params = new URLSearchParams(opts.search);
      const sent = trackEvent('pricing_viewed', {
        plan_param: params.get('plan') || 'none',
        cycle_param: params.get('cycle') || 'none',
        utm_source: attribution.source,
      });
      if (sent) {
        nextPricingVisitKey = visitKey;
      }
    }
  } else {
    nextPricingVisitKey = null;
  }

  trackReturningUserOncePerSession(opts.isAuthenticated);
  return nextPricingVisitKey;
}

export const initScrollDepthTracking = () => {
  const milestones = new Set<number>();
  const checkDepth = () => {
    const scrolled = window.scrollY + window.innerHeight;
    const total = document.documentElement.scrollHeight;
    if (total <= 0) return;
    const percent = Math.round((scrolled / total) * 100);
    [25, 50, 75, 90].forEach((milestone) => {
      if (percent >= milestone && !milestones.has(milestone)) {
        milestones.add(milestone);
        trackEvent('scroll_depth', { value: milestone, label: `${milestone}%` });
      }
    });
  };
  window.addEventListener('scroll', checkDepth, { passive: true });
  return () => window.removeEventListener('scroll', checkDepth);
};
