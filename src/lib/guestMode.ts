/**
 * Guest allowance, display side only. Every guest gets one CV and one proposal,
 * counted independently. The server is the only authority: it enforces these
 * limits with a signed token (see server/_lib/guestQuota.ts). Nothing here can
 * grant an allowance; the counters below only decide what the UI shows and when
 * to open the sign-in prompt early. A server refusal always wins.
 */
export type GuestActionKind = 'proposal' | 'cv';
export const GUEST_LIMITS: Readonly<Record<GuestActionKind, number>> = { cv: 1, proposal: 1 };
export const GUEST_ACTION_LIMIT = GUEST_LIMITS.cv + GUEST_LIMITS.proposal;
export const GUEST_STORAGE_KEY = 'sovereign.guest.actions.v2';
const LEGACY_GUEST_STORAGE_KEY = 'sovereign.guest.actions.v1';
export const GUEST_DRAFT_KEY = 'sovereign.guest.draft.v1';
export const GUEST_GATE_EVENT = 'sovereign:guest-gate';

export interface GuestState {
  id: string;
  used: Record<GuestActionKind, number>;
}

export interface GuestDraft {
  kind: GuestActionKind | 'mixed';
  path: string;
  jobDescription?: string;
  generatedProposal?: string;
  cvText?: string;
  at: number;
}

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

const zeroUsed = (): Record<GuestActionKind, number> => ({ cv: 0, proposal: 0 });

function clampUsed(value: Partial<Record<GuestActionKind, unknown>> | undefined): Record<GuestActionKind, number> {
  const num = (v: unknown, max: number) => Math.max(0, Math.min(max, Number(v) || 0));
  return { cv: num(value?.cv, GUEST_LIMITS.cv), proposal: num(value?.proposal, GUEST_LIMITS.proposal) };
}

function readRaw(): GuestState {
  try {
    const parsed = JSON.parse(localStorage.getItem(GUEST_STORAGE_KEY) || '{}') as { id?: string; used?: Partial<Record<GuestActionKind, unknown>> };
    const id = String(parsed.id || '').trim() || randomId();
    const used = clampUsed(parsed.used);
    if (!parsed.id) writeRaw({ id, used });
    return { id, used };
  } catch {
    const fresh = { id: randomId(), used: zeroUsed() };
    writeRaw(fresh);
    return fresh;
  }
}

function writeRaw(state: GuestState): void {
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(state));
    localStorage.removeItem(LEGACY_GUEST_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

const GUEST_TOKEN_KEY = `${GUEST_STORAGE_KEY}.token`;
let lastTokenPersist: { at: number; kind: GuestActionKind | null } = { at: 0, kind: null };

/**
 * Read the counters out of a server-issued token (`id.c<cv>p<proposal>.sig`).
 * The signature is not checked here (the browser has no key); the server
 * re-verifies every token it receives, so this only feeds the display.
 */
function usedFromToken(body: string): Record<GuestActionKind, number> | null {
  const match = /^c(\d{1,3})p(\d{1,3})$/.exec(body);
  return match ? clampUsed({ cv: Number(match[1]), proposal: Number(match[2]) }) : null;
}

export function persistGuestToken(token?: string | null): void {
  const value = String(token || '').trim();
  if (!value || value.split('.').length < 3) return;
  const [id, body] = value.split('.');
  const fromToken = usedFromToken(body);
  if (!fromToken) return;
  const current = readRaw();
  // Only ever raise a displayed counter; the server is the one that decides.
  const kind: GuestActionKind | null = fromToken.cv > current.used.cv
    ? 'cv'
    : fromToken.proposal > current.used.proposal ? 'proposal' : null;
  writeRaw({
    id: id || current.id,
    used: {
      cv: Math.max(current.used.cv, fromToken.cv),
      proposal: Math.max(current.used.proposal, fromToken.proposal),
    },
  });
  lastTokenPersist = { at: Date.now(), kind };
  try {
    localStorage.setItem(GUEST_TOKEN_KEY, value);
  } catch {
    /* ignore */
  }
}

export function guestHeaderValue(): string {
  try {
    return localStorage.getItem(GUEST_TOKEN_KEY) || getGuestState().id;
  } catch {
    return getGuestState().id;
  }
}

export function getGuestState(): GuestState {
  return readRaw();
}

/** Remaining allowance for one kind, or in total when no kind is given. */
export function guestActionsRemaining(kind?: GuestActionKind): number {
  const used = readRaw().used;
  if (kind) return Math.max(0, GUEST_LIMITS[kind] - used[kind]);
  return Math.max(0, GUEST_LIMITS.cv - used.cv) + Math.max(0, GUEST_LIMITS.proposal - used.proposal);
}

export function guestRemainingLabel(kind?: GuestActionKind): string {
  if (kind) {
    const label = kind === 'cv' ? 'CV' : 'proposal';
    return guestActionsRemaining(kind) > 0 ? `1 free ${label} available` : `Free ${label} used`;
  }
  const cv = guestActionsRemaining('cv');
  const proposal = guestActionsRemaining('proposal');
  if (cv === 0 && proposal === 0) return 'Free CV and proposal used';
  return `Free CV: ${cv ? 'available' : 'used'} · Free proposal: ${proposal ? 'available' : 'used'}`;
}

export function guestCanAct(kind: GuestActionKind): boolean {
  return readRaw().used[kind] < GUEST_LIMITS[kind];
}

export function recordGuestAction(kind: GuestActionKind): GuestState {
  const current = readRaw();
  // The server token that just arrived already counted this action.
  if (Date.now() - lastTokenPersist.at < 4000 && lastTokenPersist.kind === kind) return current;
  const next = { ...current, used: { ...current.used, [kind]: Math.min(GUEST_LIMITS[kind], current.used[kind] + 1) } };
  writeRaw(next);
  return next;
}

export function stashGuestDraft(draft: Omit<GuestDraft, 'at'>): void {
  try {
    sessionStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() }));
  } catch {
    /* ignore */
  }
}

export function hasFreshGuestDraft(): boolean {
  const draft = readGuestDraft();
  if (!draft) return false;
  return Date.now() - (draft.at || 0) < 6 * 60 * 60 * 1000;
}

export function readGuestDraft(): GuestDraft | null {
  try {
    const raw = sessionStorage.getItem(GUEST_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GuestDraft;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearGuestDraft(): void {
  try {
    sessionStorage.removeItem(GUEST_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export function openGuestGate(detail?: { kind?: GuestActionKind }): void {
  window.dispatchEvent(new CustomEvent(GUEST_GATE_EVENT, { detail: detail || {} }));
}

const OAUTH_NEXT_KEY = 'sovereign_oauth_next';

/**
 * One stable callback on the origin the visitor is already on. Extra paths and query strings fail
 * Supabase's allow list, so none are added. Staying on the same origin keeps the stored session and
 * the remembered post-login path (both are per origin) usable after the redirect, so a visitor on the
 * apex domain is not bounced to www (or the reverse) with an empty session.
 * Every origin that signs in (apex, www, each Preview) must be in Supabase Auth -> URL Configuration.
 */
export function oauthRedirectUrl(): string {
  return `${window.location.origin}/auth`;
}

export function rememberOauthNext(path: string) {
  const safe = path.startsWith('/') && !path.startsWith('//') && !path.includes('://') && !path.includes('\\')
    ? path
    : '/dashboard';
  try { sessionStorage.setItem(OAUTH_NEXT_KEY, safe); } catch { /* private mode */ }
}

export function consumeOauthNext(): string | null {
  try {
    const value = sessionStorage.getItem(OAUTH_NEXT_KEY);
    sessionStorage.removeItem(OAUTH_NEXT_KEY);
    if (value && value.startsWith('/') && !value.startsWith('//') && !value.includes('://') && !value.includes('\\')) return value;
  } catch { /* ignore */ }
  return null;
}
