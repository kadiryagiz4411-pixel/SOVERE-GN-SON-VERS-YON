import { env, firstEnv } from './env.js';
import { isLapsedStatus, isPausedStatus, legacyLifetimeTier } from './subscriptionPolicy.js';
import { isAdminProfile, isOwnerEmail, isVerifiedOwner } from './ownerIdentity.js';

export { isOwnerEmail };

/**
 * Server-side credit enforcement for paid AI actions.
 *
 * Flow (see supabase/migration-drafts/20261220090000_ai_action_credit_ledger.sql):
 *   1. reserve  - one atomic database call that locks the caller's profile row,
 *                 rejects a repeated request id, and spends the free allowance
 *                 first, else the monthly credits, else a single-pass credit.
 *   2. run AI
 *   3. settle   - 'commit' when a genuine AI result was produced, 'refund' when
 *                 the provider failed or only fallback text was produced.
 *
 * The caller's id is always the verified Supabase user id. Every call uses the
 * service role, and the database functions are not executable by end users.
 * There is no second balance: the existing profile columns remain the single
 * source of truth.
 */
const RPC_TIMEOUT_MS = 8000;

function supabaseUrl(): string {
  return firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
}

function serviceKey(): string {
  return env('SUPABASE_SERVICE_ROLE_KEY');
}

async function serviceFetch(path: string, init: RequestInit): Promise<{ ok: boolean; status: number; json: unknown } | null> {
  const base = supabaseUrl();
  const key = serviceKey();
  if (!base || !key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...((init.headers as Record<string, string> | undefined) || {}),
      },
    });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Entitlements (read from the database, never from the client) ─────────────

export type ProfileRow = Record<string, unknown>;

export async function loadProfile(userId: string): Promise<{ ok: true; row: ProfileRow } | { ok: false; reason: 'unavailable' | 'no_profile' }> {
  const qs = new URLSearchParams({ select: '*', or: `(user_id.eq.${userId},id.eq.${userId})`, limit: '1' });
  const res = await serviceFetch(`/rest/v1/profiles?${qs.toString()}`, { method: 'GET' });
  if (!res || !res.ok) return { ok: false, reason: 'unavailable' };
  const row = Array.isArray(res.json) ? res.json[0] as ProfileRow | undefined : undefined;
  if (!row) return { ok: false, reason: 'no_profile' };
  return { ok: true, row };
}

function planBlob(row: ProfileRow): string {
  const blob = planBlobRaw(row);
  // A discontinued AppSumo label (appsumo_b2b, appsumo_tier3, ...) names no plan: it grants nothing on its own.
  // Verified legacy holders are recognised only through legacy_lifetime_tier (see legacyLifetimeTier).
  return blob.includes('appsumo') ? '' : blob;
}

function planBlobRaw(row: ProfileRow): string {
  return `${row.plan_type || ''} ${row.subscription_tier || ''} ${row.subscription_plan || ''} ${row.plan_tier || ''}`
    .toLowerCase().replace(/[\s-]/g, '_');
}

/**
 * True when the subscription is canceled, unpaid, expired or past_due beyond its 7-day grace (see subscriptionPolicy.ts).
 * The main status and the B2B status are both considered. Verified legacy lifetime holders are decided before this
 * check (legacy_lifetime_tier), so they are never lapsed by a subscription status.
 */
export function isSubscriptionLapsed(row: ProfileRow, now: number = Date.now()): boolean {
  // past_due keeps access for 7 days from past_due_since (subscriptionPolicy.ts); the same clock covers both statuses.
  return isLapsedStatus(row.subscription_status, row.past_due_since, now)
    || isLapsedStatus(row.b2b_subscription_status, row.past_due_since, now);
}

/**
 * Mirrors the client rule: Elite/Enterprise/agency plans, an explicit BYOK unlock, or B2B access.
 * A lapsed subscription no longer qualifies through its plan name; only an explicit unlock does.
 */
export function isByokEligible(row: ProfileRow): boolean {
  if (row.byok_unlocked === true) return true;
  if (legacyLifetimeTier(row.legacy_lifetime_tier) >= 3) return true; // legacy lifetime Elite level

  if (isSubscriptionLapsed(row)) return false;
  const blob = planBlob(row);
  return row.b2b_access === true
    || blob.includes('enterprise')
    || blob.includes('elite')
    || blob.includes('agency')
    || blob.includes('b2b_enterprise');
}

/**
 * Pro+ = Pro, Elite, Enterprise/Agency or active B2B access, with a subscription that is not lapsed or paused.
 * Standard and Free are not Pro+. Read from database rows only; the client never decides.
 */
export function isProPlusEntitled(row: ProfileRow, email: string, emailConfirmed = false): boolean {
  if (isVerifiedOwner(email, emailConfirmed)) return true;
  if (isAdminProfile(row)) return true;
  if (legacyLifetimeTier(row.legacy_lifetime_tier) >= 2) return true; // legacy lifetime Pro level and above
  if (isSubscriptionLapsed(row) || isPausedStatus(row.subscription_status)) return false;
  if (row.b2b_access === true) return true;
  return /(^|_)(pro|elite|enterprise|agency|b2b)(_|$)/.test(planBlob(row));
}

/**
 * Elite-level entitlement for the Multi-job proposal workspace (`/api/multi-job-proposal`), from database rows only.
 *
 * Allowed:  verified owner, admin profile, legacy lifetime tier >= 3, an Elite plan (also while the account is paused, so the
 *           gate answers `account_paused` and not `elite_required`), an active Enterprise / Agency subscription
 *           (`b2b_subscription_status = active`, an enterprise / agency plan, or `b2b_access = true` for a verified org
 *           owner / admin or an Agency fulfillment), none of them canceled, unpaid, expired, past_due beyond the 7-day grace, or paused.
 * Refused:  Free, Single Pass, Standard, Pro, a B2B trial (`is_trial_active` / `b2b_subscription_status = trialing`) and any lapsed
 *           subscription. The client must never be consulted; an unreadable profile is the caller's 503, never an allow.
 */
export function isEliteEntitled(row: ProfileRow, email: string, emailConfirmed = false): boolean {
  if (isVerifiedOwner(email, emailConfirmed)) return true;
  if (isAdminProfile(row)) return true;
  if (legacyLifetimeTier(row.legacy_lifetime_tier) >= 3) return true; // legacy lifetime Elite / Enterprise level
  if (isSubscriptionLapsed(row)) return false;
  const blob = planBlob(row);
  if (/(^|_)elite(_|$)/.test(blob)) return true; // a paused Elite account is refused later as account_paused
  if (isPausedStatus(row.subscription_status)) return false;
  if (String(row.b2b_subscription_status || '').toLowerCase() === 'active') return true;
  return row.b2b_access === true || /(^|_)(enterprise|agency)(_|$)/.test(blob) || blob.includes('b2b_enterprise');
}

/** Mirrors src/lib/b2bTrial.ts resolveB2BAccess, evaluated from database rows only. */
export function isB2BEntitled(row: ProfileRow, email: string, emailConfirmed = false): boolean {
  // An owner address only counts once the Auth user's email is confirmed.
  if (isVerifiedOwner(email, emailConfirmed)) return true;
  if (isAdminProfile(row)) return true;
  if (legacyLifetimeTier(row.legacy_lifetime_tier) >= 3) return true; // legacy lifetime Elite / Enterprise level
  // Canceled / past_due / unpaid / expired no longer entitle B2B actions even though the plan name
  // remains on the profile. A scheduled cancellation is still `active` until the period ends.
  // A paused account (app pause or Paddle pause) is refused by the AI gate; B2B actions follow.
  if (isSubscriptionLapsed(row) || isPausedStatus(row.subscription_status)) return false;
  if (String(row.b2b_subscription_status || '').toLowerCase() === 'active') return true;
  const trialEnds = row.trial_ends_at ? new Date(String(row.trial_ends_at)).getTime() : 0;
  if (row.is_trial_active === true && trialEnds > Date.now()) return true;
  const blob = planBlob(row);
  return row.b2b_access === true || blob.includes('enterprise') || blob.includes('agency') || blob.includes('b2b_enterprise');
}
// ─── Reservation ──────────────────────────────────────────────────────────────

export type ReserveOutcome =
  | {
    ok: true;
    source: 'free' | 'monthly' | 'pass';
    creditsCharged: number;
    usedFreeAllowance: boolean;
    remaining: number | null;
  }
  | { ok: false; code: 'insufficient'; remaining: number; lapsed: boolean }
  | { ok: false; code: 'replay' }
  | { ok: false; code: 'no_profile' | 'unavailable' };

export async function reserveAiAction(input: {
  userId: string;
  requestId: string;
  kind: 'proposal' | 'cv' | 'generic';
  credits: number;
}): Promise<ReserveOutcome> {
  const res = await serviceFetch('/rest/v1/rpc/ai_action_reserve', {
    method: 'POST',
    body: JSON.stringify({
      user_id_input: input.userId,
      request_id_input: input.requestId,
      kind_input: input.kind,
      amount_input: input.credits,
    }),
  });
  if (!res || !res.ok || !res.json || typeof res.json !== 'object') return { ok: false, code: 'unavailable' };
  const out = res.json as Record<string, unknown>;
  const status = String(out.status || '');
  if (status === 'reserved') {
    const source = String(out.source || '') as 'free' | 'monthly' | 'pass';
    if (source !== 'free' && source !== 'monthly' && source !== 'pass') return { ok: false, code: 'unavailable' };
    const remaining = Number(out.remaining);
    return {
      ok: true,
      source,
      creditsCharged: source === 'monthly' ? Number(out.charged) || input.credits : 0,
      usedFreeAllowance: source === 'free',
      remaining: Number.isFinite(remaining) ? remaining : null,
    };
  }
  if (status === 'insufficient') return { ok: false, code: 'insufficient', remaining: Math.max(0, Number(out.remaining) || 0), lapsed: out.lapsed === true };
  if (status === 'replay') return { ok: false, code: 'replay' };
  if (status === 'no_profile') return { ok: false, code: 'no_profile' };
  return { ok: false, code: 'unavailable' };
}

export async function settleAiAction(input: {
  userId: string;
  requestId: string;
  outcome: 'commit' | 'refund';
}): Promise<boolean> {
  const res = await serviceFetch('/rest/v1/rpc/ai_action_settle', {
    method: 'POST',
    body: JSON.stringify({
      user_id_input: input.userId,
      request_id_input: input.requestId,
      outcome_input: input.outcome,
    }),
  });
  return Boolean(res && res.ok);
}
