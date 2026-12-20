import { firstEnv, env } from './env.js';

export const DEFAULT_AFFILIATE_PCT = 30;

export function supabaseAdminConfig() {
  const base = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  return { base, key };
}

export function adminHeaders(key: string) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
}

export function normalizeAffiliateCode(value: unknown): string {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

async function rest<T>(base: string, key: string, path: string, init?: RequestInit): Promise<T | null> {
  const res = await fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: { ...adminHeaders(key), ...(init?.headers || {}) },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Supabase ${res.status}`);
  }
  if (res.status === 204) return null;
  return (await res.json().catch(() => null)) as T;
}

export async function findPartnerByCode(base: string, key: string, code: string) {
  const safe = normalizeAffiliateCode(code);
  if (!safe) return null;
  const rows = await rest<Array<Record<string, unknown>>>(
    base,
    key,
    `affiliate_partners?code=eq.${encodeURIComponent(safe)}&status=eq.active&limit=1`,
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function recordAffiliateClick(code: string, landingPath = '/', utmSource = '') {
  const { base, key } = supabaseAdminConfig();
  const safe = normalizeAffiliateCode(code);
  if (!base || !key || !safe) return false;
  const partner = await findPartnerByCode(base, key, safe);
  await rest(base, key, 'affiliate_clicks', {
    method: 'POST',
    body: JSON.stringify({
      code: safe,
      landing_path: String(landingPath || '/').slice(0, 240),
      utm_source: String(utmSource || '').slice(0, 80),
    }),
  });
  if (partner?.id) {
    await rest(base, key, `affiliate_partners?id=eq.${partner.id}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        total_clicks: Number(partner.total_clicks || 0) + 1,
        updated_at: new Date().toISOString(),
      }),
    });
  }
  return true;
}
