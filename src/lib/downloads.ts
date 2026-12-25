const STORAGE_KEY = 'sovereign_downloads';

interface DownloadState {
  count: number;
  date: string;
}

const getToday = () => new Date().toISOString().slice(0, 10);

export const getDownloadsUsedToday = (): number => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const state: DownloadState = JSON.parse(raw);
    if (state.date !== getToday()) return 0;
    return state.count;
  } catch {
    return 0;
  }
};

export const incrementDownloadsUsed = (): number => {
  const current = getDownloadsUsedToday();
  const next = current + 1;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ count: next, date: getToday() }));
  return next;
};

// Free users get 3 total watermark-free downloads (lifetime, not daily).
// The browser copy is display-only. The server is the authority.
export const FREE_WATERMARK_FREE_LIMIT = 3;

export type PremiumDownloadGrant = {
  watermarkFree: boolean;
  remaining: number | null;
};

async function accessToken(): Promise<string> {
  try {
    const { supabase } = await import('@/integrations/supabase/client');
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || '';
  } catch {
    return '';
  }
}

/** Ask the server whether this download may omit the watermark. Fail closed. */
export async function authorizePremiumDownload(): Promise<PremiumDownloadGrant> {
  try {
    const token = await accessToken();
    const response = await fetch('/api/downloads/authorize', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const json = await response.json().catch(() => null) as PremiumDownloadGrant | null;
    if (!response.ok || !json || json.watermarkFree !== true) {
      return { watermarkFree: false, remaining: typeof json?.remaining === 'number' ? json.remaining : 0 };
    }
    return { watermarkFree: true, remaining: typeof json.remaining === 'number' ? json.remaining : null };
  } catch {
    return { watermarkFree: false, remaining: null };
  }
}

export const getFreePremiumDownloadsUsed = (): number => 0;

export const getFreePremiumDownloadsRemaining = (): number => FREE_WATERMARK_FREE_LIMIT;

export const incrementFreePremiumDownloads = (): number => 0;

export const canDownloadWithoutWatermark = (_isPaid: boolean): boolean => false;
