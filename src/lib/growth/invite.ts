/**
 * Invite attribution helpers. This is not the retired affiliate commission program.
 * Codes are opaque identifiers. A click never qualifies a reward.
 */

export const INVITE_STORAGE_KEY = 'sovereign_invite_code';

export function normalizeInviteCode(value: unknown): string | null {
  const code = String(value ?? '').trim();
  if (!/^[A-HJ-NP-Z2-9]{12}$/.test(code)) return null;
  return code;
}

export function invitePath(code: string): string {
  return `/invite/${encodeURIComponent(code)}`;
}

export function rememberInviteCode(code: string): void {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return;
  try {
    sessionStorage.setItem(INVITE_STORAGE_KEY, normalized);
  } catch {
    /* storage unavailable */
  }
}

export function readRememberedInviteCode(): string | null {
  try {
    return normalizeInviteCode(sessionStorage.getItem(INVITE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function clearRememberedInviteCode(): void {
  try {
    sessionStorage.removeItem(INVITE_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export type AttributionDecision =
  | { ok: true }
  | { ok: false; reason: 'invalid_code' | 'self_invite' | 'already_attributed' | 'same_email' | 'click_only' };

export function decideAttribution(input: {
  code: string | null;
  referrerUserId: string | null;
  referredUserId: string;
  referrerEmail: string | null;
  referredEmail: string | null;
  alreadyAttributed: boolean;
  qualifyingEvent: string | null;
}): AttributionDecision {
  if (!normalizeInviteCode(input.code) || !input.referrerUserId) return { ok: false, reason: 'invalid_code' };
  if (input.qualifyingEvent !== 'registration_completed') return { ok: false, reason: 'click_only' };
  if (input.alreadyAttributed) return { ok: false, reason: 'already_attributed' };
  if (input.referrerUserId === input.referredUserId) return { ok: false, reason: 'self_invite' };
  const a = String(input.referrerEmail || '').trim().toLowerCase();
  const b = String(input.referredEmail || '').trim().toLowerCase();
  if (a && b && a === b) return { ok: false, reason: 'same_email' };
  return { ok: true };
}

/** Rewards never change remaining_credits. Eligibility can be recorded; granting stays blocked. */
export function rewardGrantDecision(input: {
  rewardsFlag: boolean;
  qualifyingEvent: string | null;
  alreadyRewarded: boolean;
}): { eligible: boolean; granted: false; reason: string } {
  if (!input.rewardsFlag) return { eligible: false, granted: false, reason: 'rewards_disabled' };
  if (input.qualifyingEvent !== 'registration_completed') return { eligible: false, granted: false, reason: 'event_not_qualified' };
  if (input.alreadyRewarded) return { eligible: false, granted: false, reason: 'already_recorded' };
  return { eligible: true, granted: false, reason: 'ledger_boundary' };
}
