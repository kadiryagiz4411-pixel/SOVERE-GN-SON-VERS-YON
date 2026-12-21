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

function makeCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

export async function createShareLink(opts: {
  userId: string;
  batchId: string;
  title?: string;
  passcode?: string;
}): Promise<ShareLink> {
  const shareCode = makeCode();
  const { data, error } = await db
    .from('share_links')
    .insert({
      user_id: opts.userId,
      batch_id: opts.batchId,
      share_code: shareCode,
      passcode: opts.passcode || null,
      title: opts.title || 'Document reports',
      is_active: true,
    })
    .select('id, batch_id, share_code, passcode, title')
    .single();

  if (error || !data) throw new Error(error?.message || 'Could not create share link');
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
    passcode: (data.passcode as string) ?? null,
    title: (data.title as string) ?? null,
  };
}

export function shareUrl(code: string): string {
  return `${window.location.origin}/share/${code}`;
}

export type SharePortalResult =
  | { locked: true; title: string | null }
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
  title?: string | null;
  share_id?: string;
  batch_id?: string;
  owner_user_id?: string | null;
  candidates?: PortalCandidateRow[];
}

/**
 * Loads a shared batch through the server-side get_share_portal RPC. The share code and passcode are checked in
 * the database; without the right passcode only the title comes back. The browser never reads the share tables.
 * Only the documents and their reports are used from the payload: evaluation rows and decisions that an earlier
 * version stored are ignored.
 */
export async function loadShareByCode(code: string, passcode?: string): Promise<SharePortalResult | null> {
  const { data, error } = await db.rpc('get_share_portal', { p_code: code, p_passcode: passcode ?? null });
  const payload = data as PortalPayload | null;
  if (error || !payload) return null;
  if (payload.locked) return { locked: true, title: payload.title ?? null };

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
