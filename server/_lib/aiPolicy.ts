import type { RateLimitRule } from './rateLimit.js';
import type { GuestKind } from './guestQuota.js';

/**
 * Server-owned policy for every AI route. The client never chooses whether an
 * operation is free: the operation is resolved on the server from the route and
 * body, and the cost, free-allowance rule, guest rule and limits come from this
 * table only.
 *
 * Prices are the existing product rules and are not changed here:
 *  - one proposal or CV generation costs 20 credits (Terms section 5: writing a
 *    proposal or cover letter, generating a CV and optimizing a CV each use 20
 *    credits), after the account's one free proposal / one free CV;
 *  - smart-match, ATS document-gap narrative, proposal optimisation,
 *    follow-up/interview prep and the extension page parser are not charged
 *    today. They stay uncharged, but they now need a verified identity
 *    (follow-up, ATS narrative) or the guest quota, and are rate limited.
 *    To start charging one of them, change its `credits` below.
 *  - ATS bullet rewrite is a CV optimisation and stays on the paid `cv` route.
 *  - Agency / batch document analysis (`batch_evaluate`) is not metered:
 *    `credits: 0`, it does not touch the personal credit balance, and nothing
 *    deducts from the organisation's B2B credit ledger either (that ledger is
 *    read-only). It is bounded by technical limits only (src/config/b2bLimits.ts
 *    and the rate limit below), not by credits.
 */
export const SERVER_COST_PER_ACTION = 20;

export type AiOperation =
  | 'proposal'
  | 'cv'
  | 'optimize_proposal'
  | 'smart_match'
  | 'ats_narrative'
  | 'followup'
  | 'parse_dom'
  | 'batch_evaluate';

export type AiPolicy = {
  operation: AiOperation;
  /** Personal credits charged for one successful, genuinely AI-generated result. */
  credits: number;
  /** The free per-account allowance that is spent before credits, if any. */
  freeAllowanceKind: 'proposal' | 'cv' | null;
  /** Anonymous callers may use it, within the signed guest quota. */
  guestAllowed: boolean;
  /**
   * The independent guest allowance (one CV, one proposal) that a success
   * spends, or null when the operation creates neither a CV nor a proposal.
   */
  guestKind: GuestKind | null;
  /** Needs a verified B2B / enterprise entitlement. */
  requiresB2B: boolean;
  maxBodyBytes: number;
  userRate: RateLimitRule;
  /** Daily per-address ceiling for anonymous callers on operations that do not use the guest quota but still cost model calls. */
  guestFreeDaily?: RateLimitRule;
  /**
   * Feature sold as Pro+ (Pro, Elite, Enterprise/B2B). Verified users WITHOUT such an entitlement may still try it, but only
   * up to this per-account daily ceiling (the free trial the UI promises). Owners and Pro+ accounts are unlimited here.
   * An entitlement that cannot be read from the database counts as not entitled (fails to the stricter side).
   */
  nonProPlusDaily?: RateLimitRule;
};

const MINUTE = 60_000;

export const AI_POLICIES: Record<AiOperation, AiPolicy> = {
  proposal: {
    operation: 'proposal', credits: SERVER_COST_PER_ACTION, freeAllowanceKind: 'proposal',
    guestAllowed: true, guestKind: 'proposal', requiresB2B: false,
    maxBodyBytes: 96 * 1024, userRate: { limit: 20, windowMs: MINUTE },
  },
  cv: {
    operation: 'cv', credits: SERVER_COST_PER_ACTION, freeAllowanceKind: 'cv',
    guestAllowed: true, guestKind: 'cv', requiresB2B: false,
    maxBodyBytes: 128 * 1024, userRate: { limit: 20, windowMs: MINUTE },
  },
  optimize_proposal: {
    operation: 'optimize_proposal', credits: 0, freeAllowanceKind: null,
    guestAllowed: true, guestKind: null, requiresB2B: false,
    maxBodyBytes: 64 * 1024, userRate: { limit: 20, windowMs: MINUTE },
    // Refining an existing proposal creates neither a CV nor a proposal, so it
    // does not spend a guest allowance. It is bounded per address instead.
    guestFreeDaily: { limit: 3, windowMs: 24 * 60 * MINUTE },
  },
  smart_match: {
    operation: 'smart_match', credits: 0, freeAllowanceKind: null,
    guestAllowed: true, guestKind: null, requiresB2B: false,
    maxBodyBytes: 64 * 1024, userRate: { limit: 30, windowMs: MINUTE },
    guestFreeDaily: { limit: 3, windowMs: 24 * 60 * MINUTE },
    nonProPlusDaily: { limit: 3, windowMs: 24 * 60 * MINUTE },
  },
  ats_narrative: {
    operation: 'ats_narrative', credits: 0, freeAllowanceKind: null,
    guestAllowed: false, guestKind: null, requiresB2B: false,
    maxBodyBytes: 64 * 1024, userRate: { limit: 20, windowMs: MINUTE },
  },
  followup: {
    operation: 'followup', credits: 0, freeAllowanceKind: null,
    guestAllowed: false, guestKind: null, requiresB2B: false,
    maxBodyBytes: 64 * 1024, userRate: { limit: 20, windowMs: MINUTE },
  },
  parse_dom: {
    operation: 'parse_dom', credits: 0, freeAllowanceKind: null,
    guestAllowed: true, guestKind: 'proposal', requiresB2B: false,
    maxBodyBytes: 512 * 1024, userRate: { limit: 30, windowMs: MINUTE },
  },
  batch_evaluate: {
    operation: 'batch_evaluate', credits: 0, freeAllowanceKind: null,
    guestAllowed: false, guestKind: null, requiresB2B: true,
    maxBodyBytes: 768 * 1024, userRate: { limit: 6, windowMs: 10 * MINUTE },
  },
};

/** Any caller, any route: protects the identity provider and the AI budget from address floods. */
export const IP_RATE: RateLimitRule = { limit: 90, windowMs: MINUTE };
/** Anonymous callers: a daily ceiling per address on top of the signed per-browser quota. */
export const GUEST_IP_DAILY: RateLimitRule = { limit: 12, windowMs: 24 * 60 * MINUTE };

/** Batch evaluation bounds. */
export const MAX_BATCH_CANDIDATES = 50;
export const MAX_BATCH_JOB_CONTEXT = 2000;

export function policyFor(operation: AiOperation): AiPolicy {
  return AI_POLICIES[operation];
}
