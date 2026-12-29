/**
 * Stable application identity for Apply Queue save / confirm.
 * Same company + different listing URLs remain separate applications.
 * Opening a listing never writes a status.
 */

import { normalizeOpportunityIdentityUrl } from '@/lib/opportunityIdentity';



export function canonicalApplicationUrl(url?: string | null): string {
  return normalizeOpportunityIdentityUrl(url);
}

export interface ExistingApplicationRef {
  id: string;
  job_url?: string | null;
  opportunity_id?: string | null;
  status?: string | null;
  notes?: string | null;
}

export type ApplicationWriteDecision =
  | { action: 'insert'; status: 'saved' | 'applied' }
  | { action: 'confirm_existing'; id: string; status: 'applied' }
  | { action: 'duplicate'; id: string; message: string }
  | { action: 'invalid'; message: string };

export function findExistingApplication(
  rows: ExistingApplicationRef[],
  input: { jobUrl?: string | null; opportunityId?: string | null },
): ExistingApplicationRef | null {
  const opportunityId = String(input.opportunityId || '').trim();
  const url = canonicalApplicationUrl(input.jobUrl);
  if (opportunityId) {
    const byId = rows.find((row) => String(row.opportunity_id || '').trim() === opportunityId);
    if (byId) return byId;
  }
  if (!url) return null;
  return rows.find((row) => canonicalApplicationUrl(row.job_url) === url) || null;
}

export function decideApplicationWrite(input: {
  intent: 'save' | 'confirm_applied';
  jobUrl?: string | null;
  opportunityId?: string | null;
  existing: ExistingApplicationRef | null;
}): ApplicationWriteDecision {
  const url = canonicalApplicationUrl(input.jobUrl);
  if (!url && !String(input.opportunityId || '').trim()) {
    return { action: 'invalid', message: 'This listing has no stable identity, so it cannot be saved.' };
  }
  if (!input.existing) {
    return { action: 'insert', status: input.intent === 'confirm_applied' ? 'applied' : 'saved' };
  }
  const status = String(input.existing.status || '').toLowerCase();
  if (input.intent === 'save') {
    return {
      action: 'duplicate',
      id: input.existing.id,
      message: 'This listing is already in your pipeline. The existing application was left unchanged.',
    };
  }
  if (
    status === 'applied' || status === 'waiting' || status === 'interview' || status === 'offer'
    || status === 'rejected' || status === 'withdrawn' || status === 'closed'
    || status === 'awaiting' || status === 'won' || status === 'lost'
  ) {
    return {
      action: 'duplicate',
      id: input.existing.id,
      message: 'This listing is already recorded as submitted or closed. Status and notes were left unchanged.',
    };
  }
  return { action: 'confirm_existing', id: input.existing.id, status: 'applied' };
}

const inflight = new Map<string, Promise<unknown>>();

export function applicationWriteKey(userId: string, jobUrl?: string | null, opportunityId?: string | null): string {
  return `${userId}:${canonicalApplicationUrl(jobUrl) || String(opportunityId || '').trim()}`;
}

export async function withApplicationWriteLock<T>(key: string, work: () => Promise<T>): Promise<T | { locked: true }> {
  const current = inflight.get(key);
  if (current) {
    await current.catch(() => undefined);
    return { locked: true };
  }
  const pending = work();
  inflight.set(key, pending);
  try {
    return await pending;
  } finally {
    inflight.delete(key);
  }
}

export function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === '23505' || /duplicate key|unique constraint/i.test(String(error?.message || ''));
}

export function isMissingColumn(error: { code?: string; message?: string } | null | undefined, column: string): boolean {
  const message = String(error?.message || '');
  if (error?.code === '42703' || error?.code === 'PGRST204') return new RegExp(column, 'i').test(message) || !message;
  return new RegExp(column, 'i').test(message) && /(does not exist|schema cache|could not find)/i.test(message);
}
