/**
 * First-party growth event schema. Versioned and idempotent.
 * CV text, emails and other personal document content are rejected.
 */

export const GROWTH_EVENT_SCHEMA_VERSION = 1;

export const GROWTH_EVENT_NAMES = [
  'landing_viewed',
  'pricing_viewed',
  'registration_started',
  'registration_completed',
  'onboarding_completed',
  'dashboard_first_visit',
  'first_job_analysis_started',
  'cv_upload_started',
  'cv_upload_completed',
  'first_analysis_completed',
  'proposal_improvement_started',
  'cv_optimization_started',
  'report_generated',
  'upgrade_viewed',
  'checkout_initiated',
  'checkout_completed',
  'subscription_cancelled',
  'user_returned',
  'invite_link_created',
  'invite_registration_completed',
  'shared_report_viewed',
] as const;

export type GrowthEventName = (typeof GROWTH_EVENT_NAMES)[number];

const NAME_SET = new Set<string>(GROWTH_EVENT_NAMES);

const FORBIDDEN_KEY = /cv|resume|document|email|phone|password|token|proposaltext|jobtext|content|body/i;

export interface GrowthEventInput {
  schemaVersion?: unknown;
  eventId?: unknown;
  name?: unknown;
  occurredAt?: unknown;
  anonymousId?: unknown;
  consent?: unknown;
  props?: unknown;
}

export interface AcceptedGrowthEvent {
  schemaVersion: number;
  eventId: string;
  name: GrowthEventName;
  occurredAt: string;
  anonymousId: string | null;
  props: Record<string, string | number | boolean>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateGrowthEvent(input: GrowthEventInput): { ok: true; event: AcceptedGrowthEvent } | { ok: false; error: string } {
  if (input.consent !== 'granted') return { ok: false, error: 'consent_required' };
  if (Number(input.schemaVersion) !== GROWTH_EVENT_SCHEMA_VERSION) return { ok: false, error: 'unsupported_schema' };
  const eventId = String(input.eventId ?? '');
  if (!UUID_RE.test(eventId)) return { ok: false, error: 'invalid_event_id' };
  const name = String(input.name ?? '');
  if (!NAME_SET.has(name)) return { ok: false, error: 'unknown_event' };
  if (name === 'checkout_completed') return { ok: false, error: 'server_verified_only' };
  const occurred = Date.parse(String(input.occurredAt ?? ''));
  if (!Number.isFinite(occurred)) return { ok: false, error: 'invalid_time' };
  const props: Record<string, string | number | boolean> = {};
  if (input.props && typeof input.props === 'object' && !Array.isArray(input.props)) {
    for (const [key, value] of Object.entries(input.props as Record<string, unknown>)) {
      if (FORBIDDEN_KEY.test(key)) return { ok: false, error: 'forbidden_property' };
      if (typeof value === 'string') {
        if (value.length > 80 || /@/.test(value)) return { ok: false, error: 'forbidden_property' };
        props[key.slice(0, 40)] = value;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        props[key.slice(0, 40)] = value;
      } else if (typeof value === 'boolean') {
        props[key.slice(0, 40)] = value;
      }
    }
  }
  const anonymousId = String(input.anonymousId ?? '').slice(0, 64) || null;
  return {
    ok: true,
    event: {
      schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
      eventId: eventId.toLowerCase(),
      name: name as GrowthEventName,
      occurredAt: new Date(occurred).toISOString(),
      anonymousId,
      props,
    },
  };
}

export function conversionRate(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}
