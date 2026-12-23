/**
 * Growth persistence.
 *
 * memory: local and test only. Refused when VERCEL_ENV=production.
 * supabase: service-role REST, used only when the additive migration is present.
 * unconfigured: reads and writes fail closed. Nothing is invented.
 *
 * This module never updates remaining_credits or any billing table.
 */
import { firstEnv } from '../../_lib/env.js';
import { memoryStoreAllowed } from './flags.js';
import type { PublicSharePayload } from '../../../src/lib/growth/shareSanitize.js';
import type { AcceptedGrowthEvent } from '../../../src/lib/growth/events.js';

export type ShareStatus = 'draft' | 'published' | 'revoked';

export interface ShareRecord {
  id: string;
  publicId: string;
  ownerId: string;
  status: ShareStatus;
  payload: PublicSharePayload;
  expiresAt: string | null;
  createdAt: string;
  publishedAt: string | null;
  revokedAt: string | null;
}

export interface InviteCodeRecord {
  userId: string;
  email: string;
  code: string;
  createdAt: string;
}

export interface AttributionRecord {
  referredUserId: string;
  referrerUserId: string;
  code: string;
  status: 'qualified' | 'rejected';
  qualifyingEvent: string;
  createdAt: string;
}

export interface RewardRecord {
  id: string;
  referrerUserId: string;
  referredUserId: string;
  qualifyingEvent: string;
  eligible: boolean;
  granted: false;
  reason: string;
  createdAt: string;
}

export interface PilotRecord {
  id: string;
  organization: string;
  contactEmail: string;
  role: string;
  notes: string;
  status: 'received';
  createdAt: string;
}

export interface EmailRecord {
  idempotencyKey: string;
  template: string;
  status: string;
  createdAt: string;
}

type StoreKind = 'memory' | 'supabase' | 'unconfigured';

const memory = {
  shares: new Map<string, ShareRecord>(),
  sharesByPublic: new Map<string, string>(),
  invites: new Map<string, InviteCodeRecord>(),
  invitesByCode: new Map<string, string>(),
  attributions: new Map<string, AttributionRecord>(),
  rewards: new Map<string, RewardRecord>(),
  events: new Map<string, AcceptedGrowthEvent & { userId: string | null }>(),
  pilots: [] as PilotRecord[],
  emails: new Map<string, EmailRecord>(),
};

export function __resetGrowthMemory(): void {
  memory.shares.clear();
  memory.sharesByPublic.clear();
  memory.invites.clear();
  memory.invitesByCode.clear();
  memory.attributions.clear();
  memory.rewards.clear();
  memory.events.clear();
  memory.pilots = [];
  memory.emails.clear();
}

function supabaseReady(): boolean {
  return Boolean(firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL') && firstEnv('SUPABASE_SERVICE_ROLE_KEY'));
}

export function growthStoreKind(): StoreKind {
  if (memoryStoreAllowed()) return 'memory';
  if (supabaseReady() && firstEnv('GROWTH_SUPABASE_STORE') === '1') return 'supabase';
  return 'unconfigured';
}

async function sb(path: string, init: RequestInit): Promise<Response> {
  const base = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const key = firstEnv('SUPABASE_SERVICE_ROLE_KEY');
  return fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
}

const GROWTH_TABLES = [
  'growth_shared_reports',
  'growth_invite_codes',
  'growth_invite_attributions',
  'growth_invite_rewards',
  'growth_events',
  'growth_b2b_pilot_requests',
  'growth_email_outbox',
] as const;

export async function probeSupabaseGrowthSchema(): Promise<boolean> {
  if (!supabaseReady()) return false;
  try {
    for (const table of GROWTH_TABLES) {
      const res = await sb(`${table}?select=*&limit=1`, { method: 'GET' });
      if (!res.ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function saveShare(record: ShareRecord): Promise<void> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    memory.shares.set(record.id, record);
    memory.sharesByPublic.set(record.publicId, record.id);
    return;
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_shared_reports', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      id: record.id,
      public_id: record.publicId,
      owner_id: record.ownerId,
      status: record.status,
      payload: record.payload,
      expires_at: record.expiresAt,
      created_at: record.createdAt,
      published_at: record.publishedAt,
      revoked_at: record.revokedAt,
    }),
  });
  if (!res.ok) throw new Error('growth_store_write_failed');
}

export async function updateShare(record: ShareRecord): Promise<void> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    const current = memory.shares.get(record.id);
    if (!current || current.ownerId !== record.ownerId) throw new Error('growth_store_write_failed');
    memory.shares.set(record.id, record);
    memory.sharesByPublic.set(record.publicId, record.id);
    return;
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb(`growth_shared_reports?id=eq.${encodeURIComponent(record.id)}&owner_id=eq.${encodeURIComponent(record.ownerId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: record.status,
      payload: record.payload,
      expires_at: record.expiresAt,
      published_at: record.publishedAt,
      revoked_at: record.revokedAt,
    }),
  });
  if (!res.ok) throw new Error('growth_store_write_failed');
  const rows = await res.json().catch(() => []) as unknown[];
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('growth_store_write_failed');
}

function rowToShare(row: Record<string, unknown>): ShareRecord {
  return {
    id: String(row.id),
    publicId: String(row.public_id),
    ownerId: String(row.owner_id),
    status: row.status as ShareStatus,
    payload: row.payload as PublicSharePayload,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    publishedAt: row.published_at ? String(row.published_at) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
  };
}

export async function getShareById(id: string): Promise<ShareRecord | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') return memory.shares.get(id) ?? null;
  if (kind !== 'supabase') return null;
  const res = await sb(`growth_shared_reports?id=eq.${encodeURIComponent(id)}&select=*`, { method: 'GET' });
  if (!res.ok) return null;
  const rows = await res.json() as Record<string, unknown>[];
  return rows[0] ? rowToShare(rows[0]) : null;
}

export async function getShareByPublicId(publicId: string): Promise<ShareRecord | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    const id = memory.sharesByPublic.get(publicId);
    return id ? memory.shares.get(id) ?? null : null;
  }
  if (kind !== 'supabase') return null;
  const res = await sb(`growth_shared_reports?public_id=eq.${encodeURIComponent(publicId)}&select=*`, { method: 'GET' });
  if (!res.ok) return null;
  const rows = await res.json() as Record<string, unknown>[];
  return rows[0] ? rowToShare(rows[0]) : null;
}

export async function listSharesForOwner(ownerId: string): Promise<ShareRecord[]> {
  const kind = growthStoreKind();
  if (kind === 'memory') return [...memory.shares.values()].filter((row) => row.ownerId === ownerId);
  if (kind !== 'supabase') return [];
  const res = await sb(`growth_shared_reports?owner_id=eq.${encodeURIComponent(ownerId)}&select=*&order=created_at.desc`, { method: 'GET' });
  if (!res.ok) return [];
  const rows = await res.json() as Record<string, unknown>[];
  return rows.map(rowToShare);
}

export async function saveInvite(record: InviteCodeRecord): Promise<void> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    memory.invites.set(record.userId, record);
    memory.invitesByCode.set(record.code, record.userId);
    return;
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_invite_codes', {
    method: 'POST',
    body: JSON.stringify({ user_id: record.userId, code: record.code, created_at: record.createdAt }),
  });
  if (!res.ok) throw new Error('growth_store_write_failed');
}

export async function getInviteByUser(userId: string): Promise<InviteCodeRecord | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') return memory.invites.get(userId) ?? null;
  if (kind !== 'supabase') return null;
  const res = await sb(`growth_invite_codes?user_id=eq.${encodeURIComponent(userId)}&select=*`, { method: 'GET' });
  if (!res.ok) return null;
  const rows = await res.json() as Record<string, unknown>[];
  if (!rows[0]) return null;
  return { userId, email: '', code: String(rows[0].code), createdAt: String(rows[0].created_at) };
}

export async function lookupUserEmail(userId: string): Promise<{ ok: true; email: string | null } | { ok: false }> {
  const kind = growthStoreKind();
  if (kind === 'memory') return { ok: true, email: memory.invites.get(userId)?.email || null };
  if (kind !== 'supabase' || !supabaseReady()) return { ok: false };
  const base = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const key = firstEnv('SUPABASE_SERVICE_ROLE_KEY');
  try {
    const res = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return { ok: false };
    const body = await res.json() as { email?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    return { ok: true, email: email || null };
  } catch {
    return { ok: false };
  }
}

export async function getInviteByCode(code: string): Promise<InviteCodeRecord | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    const userId = memory.invitesByCode.get(code);
    return userId ? memory.invites.get(userId) ?? null : null;
  }
  if (kind !== 'supabase') return null;
  const res = await sb(`growth_invite_codes?code=eq.${encodeURIComponent(code)}&select=*`, { method: 'GET' });
  if (!res.ok) return null;
  const rows = await res.json() as Record<string, unknown>[];
  if (!rows[0]) return null;
  return { userId: String(rows[0].user_id), email: '', code, createdAt: String(rows[0].created_at) };
}

export async function getAttribution(referredUserId: string): Promise<AttributionRecord | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') return memory.attributions.get(referredUserId) ?? null;
  if (kind !== 'supabase') return null;
  const res = await sb(`growth_invite_attributions?referred_user_id=eq.${encodeURIComponent(referredUserId)}&select=*`, { method: 'GET' });
  if (!res.ok) return null;
  const rows = await res.json() as Record<string, unknown>[];
  if (!rows[0]) return null;
  return {
    referredUserId,
    referrerUserId: String(rows[0].referrer_user_id),
    code: String(rows[0].code),
    status: rows[0].status as AttributionRecord['status'],
    qualifyingEvent: String(rows[0].qualifying_event),
    createdAt: String(rows[0].created_at),
  };
}

export async function saveAttribution(record: AttributionRecord): Promise<'created' | 'duplicate'> {
  const existing = await getAttribution(record.referredUserId);
  if (existing) return 'duplicate';
  const kind = growthStoreKind();
  if (kind === 'memory') {
    memory.attributions.set(record.referredUserId, record);
    return 'created';
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_invite_attributions', {
    method: 'POST',
    body: JSON.stringify({
      referred_user_id: record.referredUserId,
      referrer_user_id: record.referrerUserId,
      code: record.code,
      status: record.status,
      qualifying_event: record.qualifyingEvent,
      created_at: record.createdAt,
    }),
  });
  if (res.status === 409) return 'duplicate';
  if (!res.ok) throw new Error('growth_store_write_failed');
  return 'created';
}

export async function listAttributionsForReferrer(referrerUserId: string): Promise<AttributionRecord[]> {
  const kind = growthStoreKind();
  if (kind === 'memory') return [...memory.attributions.values()].filter((row) => row.referrerUserId === referrerUserId);
  if (kind !== 'supabase') return [];
  const res = await sb(`growth_invite_attributions?referrer_user_id=eq.${encodeURIComponent(referrerUserId)}&select=*`, { method: 'GET' });
  if (!res.ok) return [];
  const rows = await res.json() as Record<string, unknown>[];
  return rows.map((row) => ({
    referredUserId: String(row.referred_user_id),
    referrerUserId,
    code: String(row.code),
    status: row.status as AttributionRecord['status'],
    qualifyingEvent: String(row.qualifying_event),
    createdAt: String(row.created_at),
  }));
}

export async function saveReward(record: RewardRecord): Promise<'created' | 'duplicate'> {
  const kind = growthStoreKind();
  const key = `${record.referredUserId}:${record.qualifyingEvent}`;
  if (kind === 'memory') {
    if (memory.rewards.has(key)) return 'duplicate';
    memory.rewards.set(key, record);
    return 'created';
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_invite_rewards', {
    method: 'POST',
    body: JSON.stringify({
      id: record.id,
      referrer_user_id: record.referrerUserId,
      referred_user_id: record.referredUserId,
      qualifying_event: record.qualifyingEvent,
      eligible: record.eligible,
      granted: false,
      reason: record.reason,
      created_at: record.createdAt,
    }),
  });
  if (res.status === 409) return 'duplicate';
  if (!res.ok) throw new Error('growth_store_write_failed');
  return 'created';
}

export async function saveEvent(event: AcceptedGrowthEvent, userId: string | null): Promise<'created' | 'duplicate'> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    if (memory.events.has(event.eventId)) return 'duplicate';
    memory.events.set(event.eventId, { ...event, userId });
    return 'created';
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_events', {
    method: 'POST',
    body: JSON.stringify({
      event_id: event.eventId,
      schema_version: event.schemaVersion,
      name: event.name,
      occurred_at: event.occurredAt,
      anonymous_id: event.anonymousId,
      user_id: userId,
      props: event.props,
    }),
  });
  if (res.status === 409) return 'duplicate';
  if (!res.ok) throw new Error('growth_store_write_failed');
  return 'created';
}

export async function countEvents(): Promise<{ counts: Record<string, number>; truncated: boolean } | null> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    const counts: Record<string, number> = {};
    for (const event of memory.events.values()) counts[event.name] = (counts[event.name] || 0) + 1;
    return { counts, truncated: false };
  }
  if (kind !== 'supabase') return null;
  const counts: Record<string, number> = {};
  const pageSize = 1000;
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const res = await sb(`growth_events?select=name&order=occurred_at.asc,event_id.asc&limit=${pageSize}&offset=${offset}`, { method: 'GET' });
    if (!res.ok) return null;
    const rows = await res.json() as { name: string }[];
    for (const row of rows) counts[row.name] = (counts[row.name] || 0) + 1;
    if (rows.length < pageSize) return { counts, truncated: false };
  }
  return { counts, truncated: true };
}

export async function savePilot(record: PilotRecord): Promise<void> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    memory.pilots.push(record);
    return;
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_b2b_pilot_requests', {
    method: 'POST',
    body: JSON.stringify({
      id: record.id,
      organization: record.organization,
      contact_email: record.contactEmail,
      role: record.role,
      notes: record.notes,
      status: record.status,
      created_at: record.createdAt,
    }),
  });
  if (!res.ok) throw new Error('growth_store_write_failed');
}

export async function listPilots(): Promise<PilotRecord[]> {
  const kind = growthStoreKind();
  if (kind === 'memory') return [...memory.pilots];
  if (kind !== 'supabase') return [];
  const res = await sb('growth_b2b_pilot_requests?select=*&order=created_at.desc&limit=100', { method: 'GET' });
  if (!res.ok) return [];
  const rows = await res.json() as Record<string, unknown>[];
  return rows.map((row) => ({
    id: String(row.id),
    organization: String(row.organization),
    contactEmail: String(row.contact_email),
    role: String(row.role || ''),
    notes: String(row.notes || ''),
    status: 'received',
    createdAt: String(row.created_at),
  }));
}

export async function saveEmail(record: EmailRecord): Promise<'created' | 'duplicate'> {
  const kind = growthStoreKind();
  if (kind === 'memory') {
    if (memory.emails.has(record.idempotencyKey)) return 'duplicate';
    memory.emails.set(record.idempotencyKey, record);
    return 'created';
  }
  if (kind !== 'supabase') throw new Error('growth_store_unconfigured');
  const res = await sb('growth_email_outbox', {
    method: 'POST',
    body: JSON.stringify({
      idempotency_key: record.idempotencyKey,
      template: record.template,
      status: record.status,
      created_at: record.createdAt,
    }),
  });
  if (res.status === 409) return 'duplicate';
  if (!res.ok) throw new Error('growth_store_write_failed');
  return 'created';
}
