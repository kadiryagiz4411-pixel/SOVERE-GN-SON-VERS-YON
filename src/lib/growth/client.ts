import { supabase } from '@/integrations/supabase/client';
import { readConsent } from '@/lib/cookieConsent';
import { GROWTH_EVENT_SCHEMA_VERSION, type GrowthEventName } from '@/lib/growth/events';
import { clearRememberedInviteCode, readRememberedInviteCode } from '@/lib/growth/invite';

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function growthFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(path, { ...init, headers });
}

function anonymousId(): string {
  const key = 'sovereign_growth_anon';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const next = crypto.randomUUID();
    localStorage.setItem(key, next);
    return next;
  } catch {
    return crypto.randomUUID();
  }
}

export async function trackGrowthEvent(name: GrowthEventName, props?: Record<string, string | number | boolean>): Promise<void> {
  if (readConsent() !== 'granted') return;
  try {
    await fetch('/api/growth/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        schemaVersion: GROWTH_EVENT_SCHEMA_VERSION,
        eventId: crypto.randomUUID(),
        name,
        occurredAt: new Date().toISOString(),
        anonymousId: anonymousId(),
        consent: 'granted',
        props: props ?? {},
      }),
    });
  } catch {
    /* analytics must never break the product */
  }
}

export async function attributeRememberedInvite(): Promise<void> {
  const code = readRememberedInviteCode();
  if (!code) return;
  try {
    const res = await growthFetch('/api/growth/invite/attribute', {
      method: 'POST',
      body: JSON.stringify({ code, qualifyingEvent: 'registration_completed' }),
    });
    if (res.ok || res.status === 409 || res.status === 400) clearRememberedInviteCode();
  } catch {
    /* attribution failure must not block signup */
  }
}
