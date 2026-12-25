import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { env, firstEnv } from './env.js';
import { guestSecretStatus } from './guestQuota.js';
import { isSubscriptionLapsed, loadProfile, type ProfileRow } from './aiCredits.js';
import { isPausedStatus } from './subscriptionPolicy.js';
import { legacyLifetimeTier } from './subscriptionPolicy.js';

export const FREE_PREMIUM_DOWNLOAD_LIMIT = 3;
const COOKIE = 'sovereign_dl';

function secret(): string {
  return guestSecretStatus() === 'ok' ? env('GUEST_QUOTA_SECRET') : '';
}

function sign(payload: string): string {
  return createHmac('sha256', secret()).update(payload).digest('hex').slice(0, 32);
}

function safeEqual(a: string, b: string): boolean {
  try {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  } catch {
    return false;
  }
}

function readCookie(req: Request): string {
  const header = req.headers.get('cookie') || '';
  const match = header.match(/(?:^|;\s*)sovereign_dl=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

type GuestDownloads = { id: string; used: number };

function parseGuest(token: string): GuestDownloads | null {
  if (!secret() || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  const [, id, usedRaw, sig] = parts;
  const used = Number(usedRaw);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(id) || !Number.isInteger(used) || used < 0 || used > FREE_PREMIUM_DOWNLOAD_LIMIT) return null;
  const payload = `v1.${id}.${used}`;
  if (!safeEqual(sig, sign(payload))) return null;
  return { id, used };
}

function mintGuest(state: GuestDownloads): string {
  const payload = `v1.${state.id}.${state.used}`;
  return `${payload}.${sign(payload)}`;
}

function guestCookie(token: string): string {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;
}

export function guestDownloadState(req: Request): GuestDownloads | null {
  return parseGuest(readCookie(req));
}

function planBlob(row: ProfileRow): string {
  return `${row.plan_type || ''} ${row.subscription_tier || ''} ${row.subscription_plan || ''} ${row.plan_tier || ''}`
    .toLowerCase();
}

export function hasUnlimitedWatermarkFree(row: ProfileRow): boolean {
  if (legacyLifetimeTier(row.legacy_lifetime_tier) >= 1) return true;
  if (isSubscriptionLapsed(row) || isPausedStatus(row.subscription_status)) return false;
  const blob = planBlob(row);
  if (!blob.trim() || blob.includes('appsumo')) return false;
  return /(^|[^a-z])(standard|pro|elite|enterprise|agency|b2b)([^a-z]|$)/.test(blob) || row.b2b_access === true;
}

function supabaseUrl(): string {
  return firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
}

async function consumeUserDownload(userId: string): Promise<number | null> {
  const base = supabaseUrl();
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return null;
  const res = await fetch(`${base}/rest/v1/rpc/consume_free_premium_download`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_user_id: userId }),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const json = await res.json().catch(() => null);
  const used = typeof json === 'number' ? json : Number(json);
  return Number.isFinite(used) ? used : null;
}

export type DownloadDecision = {
  watermarkFree: boolean;
  remaining: number | null;
  setCookie?: string;
};

export async function authorizePremiumDownload(req: Request, userId: string | null): Promise<DownloadDecision> {
  if (userId) {
    const loaded = await loadProfile(userId);
    if (loaded.ok !== true) return { watermarkFree: false, remaining: null };
    if (hasUnlimitedWatermarkFree(loaded.row)) return { watermarkFree: true, remaining: null };
    const used = await consumeUserDownload(userId);
    if (used === null) return { watermarkFree: false, remaining: null };
    if (used < 0) return { watermarkFree: false, remaining: 0 };
    return { watermarkFree: true, remaining: Math.max(0, FREE_PREMIUM_DOWNLOAD_LIMIT - used) };
  }

  if (!secret()) return { watermarkFree: false, remaining: null };
  const current = parseGuest(readCookie(req)) || { id: randomUUID().replace(/-/g, '').slice(0, 24), used: 0 };
  if (current.used >= FREE_PREMIUM_DOWNLOAD_LIMIT) {
    const token = mintGuest(current);
    return { watermarkFree: false, remaining: 0, setCookie: guestCookie(token) };
  }
  const next = { id: current.id, used: current.used + 1 };
  return {
    watermarkFree: true,
    remaining: FREE_PREMIUM_DOWNLOAD_LIMIT - next.used,
    setCookie: guestCookie(mintGuest(next)),
  };
}
