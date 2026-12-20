/**
 * shareLinks.ts — Live client portal links + decision sync.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { logActivity } from '@/lib/memory/activityLogger';
import type { RankedCandidate, Recommendation } from '@/lib/schemas/candidate';

export type DecisionStatus = 'APPROVED' | 'REJECTED' | 'PENDING';

export interface ShareLink {
  id: string;
  batchId: string;
  shareCode: string;
  passcode: string | null;
  title: string | null;
  userId?: string | null;
}

export interface SharedCandidate extends RankedCandidate {
  decision: DecisionStatus;
  dbCandidateId?: string;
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
      title: opts.title || 'Candidate Shortlist',
      is_active: true,
    })
    .select('id, batch_id, share_code, passcode, title')
    .single();

  if (error || !data) throw new Error(error?.message || 'Could not create share link');
  void logActivity({
    userId: opts.userId,
    activityType: 'SHARE_LINK_CREATED',
    entityName: opts.title || 'Candidate Shortlist',
    entityId: data.id as string,
    summary: `Live portal ${shareCode}`,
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
  | { locked: false; link: ShareLink; candidates: SharedCandidate[] };

interface PortalCandidateRow {
  id: string;
  full_name?: string | null;
  title?: string | null;
  email?: string | null;
  location?: string | null;
  experience_years?: number | null;
  photo_url?: string | null;
  summary?: string | null;
  skills?: string[] | null;
  education?: string | null;
  work_history?: unknown;
  raw_data?: Record<string, unknown> | null;
}

interface PortalEvaluationRow {
  candidate_id: string;
  overall_score?: number | null;
  rank_position?: number | null;
  why_this_candidate?: string | null;
  key_strengths?: string[] | null;
  missing_skills?: string[] | null;
  recommendation?: string | null;
}

interface PortalPayload {
  locked?: boolean;
  title?: string | null;
  share_id?: string;
  batch_id?: string;
  owner_user_id?: string | null;
  candidates?: PortalCandidateRow[];
  evaluations?: PortalEvaluationRow[];
  decisions?: Array<{ candidate_id: string; status: DecisionStatus }>;
}

/**
 * Loads a shared shortlist through the server-side get_share_portal RPC. The share code and passcode are checked in
 * the database; without the right passcode only the title comes back. The browser never reads the share tables.
 */
export async function loadShareByCode(code: string, passcode?: string): Promise<SharePortalResult | null> {
  const { data, error } = await db.rpc('get_share_portal', { p_code: code, p_passcode: passcode ?? null });
  const payload = data as PortalPayload | null;
  if (error || !payload) return null;
  if (payload.locked) return { locked: true, title: payload.title ?? null };

  const batchId = String(payload.batch_id ?? '');
  const evalByCand = new Map((payload.evaluations ?? []).map((e) => [e.candidate_id, e]));
  const decByCand = new Map((payload.decisions ?? []).map((d) => [d.candidate_id, d.status]));

  const candidates: SharedCandidate[] = (payload.candidates ?? []).map((row) => {
    const ev = evalByCand.get(row.id);
    const rec = (ev?.recommendation as Recommendation) || 'Moderate Fit';
    return {
      id: row.id,
      dbCandidateId: row.id,
      batchId,
      fullName: String(row.full_name ?? 'Unknown'),
      title: String(row.title ?? ''),
      email: row.email ?? undefined,
      location: row.location ?? undefined,
      experienceYears: Number(row.experience_years ?? 0),
      photoUrl: row.photo_url ?? undefined,
      summary: String(row.summary ?? ''),
      skills: row.skills ?? [],
      education: row.education ?? undefined,
      workHistory: Array.isArray(row.work_history) ? row.work_history as RankedCandidate['workHistory'] : [],
      rawContent: String(row.raw_data?.rawContent ?? ''),
      rankPosition: Number(ev?.rank_position ?? 0),
      overallScore: Number(ev?.overall_score ?? 0),
      whyThisCandidate: String(ev?.why_this_candidate ?? ''),
      keyStrengths: ev?.key_strengths ?? [],
      missingSkills: ev?.missing_skills ?? [],
      recommendation: rec,
      decision: decByCand.get(row.id) ?? 'PENDING',
    };
  }).sort((a, b) => a.rankPosition - b.rankPosition || b.overallScore - a.overallScore);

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
    candidates,
  };
}

export async function upsertDecision(opts: {
  shareCode: string;
  passcode?: string;
  candidateId: string;
  status: DecisionStatus;
  feedback?: string;
}): Promise<void> {
  const { error } = await db.rpc('submit_client_decision', {
    p_code: opts.shareCode,
    p_passcode: opts.passcode ?? null,
    p_candidate_id: opts.candidateId,
    p_status: opts.status,
    p_feedback: opts.feedback ?? null,
  });
  if (error) throw new Error('Your decision could not be saved. Reload the page and try again.');
}

const DECISION_POLL_MS = 8000;

/** Anonymous visitors cannot use realtime on the (now private) decisions table, so changes are polled. */
export function subscribeDecisions(
  shareCode: string,
  passcode: string | undefined,
  onChange: (candidateId: string, status: DecisionStatus) => void,
): () => void {
  let stopped = false;
  const seen = new Map<string, DecisionStatus>();
  const tick = async () => {
    const { data } = await db.rpc('get_share_decisions', { p_code: shareCode, p_passcode: passcode ?? null });
    if (stopped || !Array.isArray(data)) return;
    for (const row of data as Array<{ candidate_id: string; status: DecisionStatus }>) {
      if (seen.get(row.candidate_id) !== row.status) {
        const first = !seen.has(row.candidate_id);
        seen.set(row.candidate_id, row.status);
        if (!first) onChange(row.candidate_id, row.status);
      }
    }
  };
  void tick();
  const timer = window.setInterval(() => { void tick(); }, DECISION_POLL_MS);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}