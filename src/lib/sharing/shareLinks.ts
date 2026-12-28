/**
 * shareLinks.ts: read-only portal links for a batch of document reports.
 *
 * A share link shows the documents of one batch and their document reports. It is read-only: visitors cannot
 * approve, reject, shortlist or otherwise mark anyone. Earlier versions of the product had approve / reject buttons
 * on this page; the database functions behind them (`submit_client_decision`, `get_share_decisions`) are no longer
 * called by the app, and decisions stored earlier are not loaded or shown.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { logActivity } from '@/lib/memory/activityLogger';
import { readStoredReport, type EvidenceReport } from '@/lib/b2b/evidenceReport';
import type { WorkHistoryItem } from '@/lib/schemas/candidate';

export interface ShareLink {
  id: string;
  batchId: string;
  shareCode: string;
  passcode: string | null;
  title: string | null;
  userId?: string | null;
}

/** One shared document: what was extracted from it, plus its report when it has one. No score, rank or decision. */
export interface SharedDocument {
  id: string;
  batchId: string;
  fullName: string;
  title: string;
  email?: string;
  location?: string;
  experienceYears: number;
  summary: string;
  skills: string[];
  education?: string;
  workHistory: WorkHistoryItem[];
  /** Null for documents analyzed by an earlier version of the product. */
  report: EvidenceReport | null;
}

/** The generated types do not list every table or RPC this module uses. */
const db = supabase as unknown as SupabaseClient;

/** True when the database rejected a write because `share_links.expires_at` is not in this schema. */
export function isMissingShareExpiryColumn(error: { message?: string; code?: string } | null | undefined): boolean {
  const message = String(error?.message ?? '');
  if (error?.code === '42703' && /expires_at/i.test(message)) return true;
  return /expires_at/i.test(message) && /(does not exist|could not find|schema cache)/i.test(message);
}

/** 128 random bits, URL-safe (22 characters). Links made by earlier versions are shorter and keep working. */
export function makeCode(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createShareLink(opts: {
  userId: string;
  batchId: string;
  title?: string;
  /** Sent to the database. The share-link trigger stores only a bcrypt hash and blanks the plain-text column. */
  passcode?: string;
  /** Optional lifetime. Without it the link stays open until its owner closes it. */
  expiresInDays?: number;
}): Promise<ShareLink> {
  const shareCode = makeCode();
  const expiresAt = opts.expiresInDays && opts.expiresInDays > 0
    ? new Date(Date.now() + opts.expiresInDays * 86_400_000).toISOString()
    : null;
  const row = {
    user_id: opts.userId,
    batch_id: opts.batchId,
    share_code: shareCode,
    passcode: opts.passcode || null,
    title: opts.title || 'Document reports',
    is_active: true,
  };
  // Production share_links has no expires_at until the share-link proposal is applied. The default create
  // path does not send the column. A requested expiry is sent only when asked; if the column is absent the
  // insert fails before a row exists, and the caller gets a clear error instead of the database message.
  const { data, error } = await db
    .from('share_links')
    .insert(expiresAt ? { ...row, expires_at: expiresAt } : row)
    .select('id, batch_id, share_code, title')
    .single();

  if (error || !data) {
    if (expiresAt && isMissingShareExpiryColumn(error)) {
      throw new Error('A share-link expiry cannot be saved until the database supports it. The link was not created.');
    }
    throw new Error(error?.message || 'Could not create share link');
  }
  void logActivity({
    userId: opts.userId,
    activityType: 'SHARE_LINK_CREATED',
    entityName: opts.title || 'Document reports',
    entityId: data.id as string,
    summary: `Read-only report portal ${shareCode}`,
  });
  return {
    id: data.id as string,
    batchId: data.batch_id as string,
    shareCode: data.share_code as string,
    passcode: null,
    title: (data.title as string) ?? null,
  };
}

/** Closes a link. Only the link's owner can (row level security); the link stops opening at once. */
export async function revokeShareLink(shareId: string): Promise<void> {
  const { data, error } = await db.from('share_links').update({ is_active: false }).eq('id', shareId).select('id');
  if (error) throw new Error(error.message || 'Could not close the link');
  if (!data?.length) throw new Error('Could not close the link');
}

export function shareUrl(code: string): string {
  return `${window.location.origin}/share/${code}`;
}

export type SharePortalResult =
  | { locked: true; title: string | null; throttled?: boolean }
  | { locked: false; link: ShareLink; documents: SharedDocument[] };

interface PortalCandidateRow {
  id: string;
  full_name?: string | null;
  title?: string | null;
  email?: string | null;
  location?: string | null;
  experience_years?: number | null;
  summary?: string | null;
  skills?: string[] | null;
  education?: string | null;
  work_history?: unknown;
  raw_data?: Record<string, unknown> | null;
}

interface PortalPayload {
  locked?: boolean;
  /** Too many wrong passcodes or unknown codes from this client: try again later. */
  throttled?: boolean;
  title?: string | null;
  share_id?: string;
  batch_id?: string;
  owner_user_id?: string | null;
  candidates?: PortalCandidateRow[];
}

/**
 * Loads a shared batch through the server-side get_share_portal RPC. The share code and passcode are checked in
 * the database. A missing or wrong passcode returns a locked response without the title or documents.
 * Only the documents and their reports are used from the payload: evaluation rows and decisions that an earlier
 * version stored are ignored.
 */
export async function loadShareByCode(code: string, passcode?: string): Promise<SharePortalResult | null> {
  const { data, error } = await db.rpc('get_share_portal', { p_code: code, p_passcode: passcode ?? null });
  const payload = data as PortalPayload | null;
  if (error || !payload) return null;
  if (payload.locked) return { locked: true, title: payload.title ?? null, throttled: payload.throttled === true };

  const batchId = String(payload.batch_id ?? '');

  // Upload order. Nothing sorts these by suitability.
  const documents: SharedDocument[] = (payload.candidates ?? []).map((row) => ({
    id: row.id,
    batchId,
    fullName: String(row.full_name ?? 'Unknown'),
    title: String(row.title ?? ''),
    email: row.email ?? undefined,
    location: row.location ?? undefined,
    experienceYears: Number(row.experience_years ?? 0),
    summary: String(row.summary ?? ''),
    skills: row.skills ?? [],
    education: row.education ?? undefined,
    workHistory: Array.isArray(row.work_history) ? row.work_history as WorkHistoryItem[] : [],
    report: readStoredReport(row.raw_data),
  }));

  return {
    locked: false,
    link: {
      id: String(payload.share_id ?? ''),
      batchId,
      shareCode: code,
      passcode: null,
      title: payload.title ?? null,
      userId: payload.owner_user_id ?? null,
    },
    documents,
  };
}
