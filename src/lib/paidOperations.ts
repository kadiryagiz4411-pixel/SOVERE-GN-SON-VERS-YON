/**
 * Fail-closed client rules for paid AI operations (Phase 1.1).
 *
 * A paid operation is a proposal, a CV generation or a CV optimisation. The
 * only path allowed to run one is the verified Vercel API, which enforces
 * identity, entitlement and the atomic credit reservation on the server:
 *
 *   /api/proposal      -> proposal
 *   /api/generate-cv   -> CV generation and CV optimisation (mode "optimize")
 *
 * If that endpoint fails for ANY reason (401, 402, 409, 429, 5xx, timeout,
 * network) the operation stops and the user sees an error. The client never:
 *   - calls a legacy Supabase Edge Function for a paid operation,
 *   - calls OpenAI from the browser as a substitute,
 *   - retries through a different endpoint, or with a new request id,
 *   - decides from a client-side balance or plan that an operation is allowed.
 */
import { postLiveCv, postLiveProposal, readGeneratedText, type PostLiveOptions } from '@/lib/liveGenerate';

/**
 * Legacy Edge Functions that run paid AI work with the older, non-atomic
 * credit logic. They must never be reached from the client.
 */
export const LEGACY_PAID_EDGE_FUNCTIONS: readonly string[] = [
  'generate-proposal',
  'generate-cv',
  'sovereign',
  'optimize-cv',
  'scan-jobs',
];

export function isLegacyPaidEdgeFunction(name: unknown): boolean {
  const slug = String(name ?? '').trim().toLowerCase();
  return LEGACY_PAID_EDGE_FUNCTIONS.includes(slug);
}

export type PaidOperationCode =
  | 'auth'
  | 'elite_required'
  | 'credits'
  | 'in_flight'
  | 'rate_limited'
  | 'unavailable'
  | 'network'
  | 'timeout'
  | 'empty'
  | 'disabled';

export class PaidOperationError extends Error {
  status: number;
  code: PaidOperationCode;
  /** True when the server asked an anonymous caller to sign in (guest quota). */
  gate: boolean;
  serverError: string | null;

  constructor(message: string, init: { status: number; code: PaidOperationCode; gate?: boolean; serverError?: string | null }) {
    super(message);
    this.name = 'PaidOperationError';
    this.status = init.status;
    this.code = init.code;
    this.gate = Boolean(init.gate);
    this.serverError = init.serverError ?? null;
  }
}

export const PAID_OPERATION_MESSAGES = {
  auth: 'Please sign in again to continue.',
  elite_required: 'The Multi-job proposal workspace is part of the Elite plan. You can still write single proposals on the Proposal screen.',
  credits: 'You do not have enough credits for this action.',
  in_flight: 'This request is already being processed. Please wait a moment before trying again.',
  rate_limited: 'Too many requests. Please wait a moment and try again.',
  unavailable: 'This service is temporarily unavailable. Please try again in a few minutes.',
  network: 'We could not reach the service. Check your connection and try again.',
  timeout: 'The request timed out. Please try again.',
  empty: 'No result was generated. Please try again.',
  disabled: 'This feature is temporarily unavailable.',
} as const satisfies Record<PaidOperationCode, string>;

type ServerBody = { error?: unknown; message?: unknown; gate?: unknown } | null | undefined;

function codeFor(status: number, serverError: string | null): PaidOperationCode {
  if (status === 0) return /timed out|timeout/i.test(serverError || '') && !/connection/i.test(serverError || '') ? 'timeout' : 'network';
  if (status === 403 && serverError === 'elite_required') return 'elite_required';
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'credits';
  if (status === 409) return 'in_flight';
  if (status === 429) return 'rate_limited';
  return 'unavailable';
}

/** Build the single error every paid failure is reported with. */
export function paidOperationError(status: number, serverError: string | null, body?: ServerBody): PaidOperationError {
  const code = codeFor(status, serverError);
  const gate = status === 401 && (body?.gate === true || serverError === 'guest_limit');
  const serverMessage = typeof body?.message === 'string' && body.message.trim() ? body.message.trim() : '';
  // Prefer the server's own sentence for credit/limit/duplicate cases: it is the
  // one that knows the exact requirement. Never show raw error codes.
  const message = serverMessage && code !== 'network' && code !== 'timeout'
    ? serverMessage
    : PAID_OPERATION_MESSAGES[code];
  return new PaidOperationError(message, { status, code, gate, serverError });
}

type LiveResult = { ok: boolean; status: number; data: unknown; error: string | null };

function settle(live: LiveResult, textKeys: string[]): { text: string; data: Record<string, unknown> } {
  if (!live.ok) throw paidOperationError(live.status, live.error, live.data as ServerBody);
  const text = readGeneratedText(live.data, textKeys);
  if (!text) throw new PaidOperationError(PAID_OPERATION_MESSAGES.empty, { status: live.status, code: 'empty' });
  return { text, data: (live.data && typeof live.data === 'object' ? live.data : {}) as Record<string, unknown> };
}

/** Run one paid proposal through /api/proposal. Exactly one request, no fallback. */
export async function runPaidProposal(body: Record<string, unknown>, options?: PostLiveOptions) {
  return settle(await postLiveProposal(body, options), ['proposal', 'proposalText', 'text']);
}

/** Run one paid CV generation or optimisation through /api/generate-cv. Exactly one request, no fallback. */
export async function runPaidCv(body: Record<string, unknown>, options?: PostLiveOptions) {
  return settle(await postLiveCv(body, options), ['cv', 'proposal', 'proposalText', 'optimizedCV']);
}

// ── Operations with no verified server endpoint yet ──────────────────────────

export const BATCH_PROPOSALS_UNAVAILABLE_MESSAGE =
  'Batch proposal generation is temporarily unavailable while it moves to our secure server-side credit system. ' +
  'Your job list and agency profile are kept. Single proposals still work from the dashboard.';

export const INTERVIEW_AI_UNAVAILABLE_NOTICE =
  'AI-generated interview questions are temporarily unavailable. These questions come from built-in templates based on your CV and job description.';

export const APPLY_QUEUE_PAID_SCAN_UNAVAILABLE_MESSAGE =
  'Credit-based scans are temporarily unavailable while they move to our secure server-side credit system.';

export const APPLY_QUEUE_SIGN_IN_MESSAGE = 'Please sign in to search for opportunities.';

/**
 * Apply-queue discovery. Opportunity search uses 0 credits. Signed-in accounts
 * may run a live lookup; unpaid accounts receive a limited visibility slice.
 * The old browser credit charge remains disabled: the client never deducts credits.
 */
export function decideApplyQueueScan(input: { entitled: boolean; signedIn?: boolean }): {
  allowed: boolean;
  message: string | null;
  discoveryOnly: boolean;
} {
  if (input.entitled) return { allowed: true, message: null, discoveryOnly: false };
  if (input.signedIn) return { allowed: true, message: null, discoveryOnly: true };
  return { allowed: false, message: APPLY_QUEUE_SIGN_IN_MESSAGE, discoveryOnly: false };
}

/** Organization invitations are not sent by email: no delivery service is connected. */
export const BULK_INVITE_UNAVAILABLE_MESSAGE =
  'Email invitations are not available yet. Share your organization license key with your team directly so they can join.';
