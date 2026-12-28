/**
 * Account-backed writing profile with a device fail-safe.
 * Writing samples stay under the signed-in user's control and are never sent to analytics.
 */

import { supabase } from '@/integrations/supabase/client';
import {
  defaultVoiceProfile,
  deriveVoiceDimensions,
  resolveVoiceMode,
  type VoiceProfile,
} from '@/lib/writingIntelligence';

export const LEGACY_VOICE_PROFILE_KEY = 'sovereign_voice_profile';
export const LEGACY_VOICE_PROFILE_CLAIM_KEY = 'sovereign_voice_profile_legacy_claimed_by';

export interface StoredVoiceProfile extends VoiceProfile {
  updatedAt: string;
}

export function deviceVoiceProfileKey(userId?: string | null): string {
  return userId ? `sovereign_voice_profile:${userId}` : 'sovereign_voice_profile:anon';
}

function readJson(key: string): StoredVoiceProfile | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVoiceProfile>;
    const mode = resolveVoiceMode(parsed.mode);
    return {
      enabled: parsed.enabled !== false,
      mode,
      sampleText: String(parsed.sampleText || ''),
      dimensions: parsed.dimensions || deriveVoiceDimensions(String(parsed.sampleText || ''), mode),
      updatedAt: String(parsed.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

export function readDeviceVoiceProfile(userId?: string | null): StoredVoiceProfile {
  const scoped = readJson(deviceVoiceProfileKey(userId));
  if (scoped) return scoped;
  if (userId) {
    try {
      const claimedBy = localStorage.getItem(LEGACY_VOICE_PROFILE_CLAIM_KEY);
      if (!claimedBy || claimedBy === userId) {
        const legacy = readJson(LEGACY_VOICE_PROFILE_KEY);
        if (legacy) return { ...legacy, updatedAt: legacy.updatedAt || new Date(0).toISOString() };
      }
    } catch {
      /* storage unavailable */
    }
  }
  return { ...defaultVoiceProfile(), updatedAt: new Date(0).toISOString() };
}

export function writeDeviceVoiceProfile(
  userId: string | null | undefined,
  profile: VoiceProfile,
  updatedAt = new Date().toISOString(),
): StoredVoiceProfile {
  const stored: StoredVoiceProfile = { ...profile, updatedAt };
  try {
    localStorage.setItem(deviceVoiceProfileKey(userId), JSON.stringify(stored));
    localStorage.setItem('sovereign_voice_mode', profile.enabled ? profile.mode : 'professional_concise');
    if (userId) {
      localStorage.setItem(LEGACY_VOICE_PROFILE_CLAIM_KEY, userId);
      localStorage.removeItem(LEGACY_VOICE_PROFILE_KEY);
    }
  } catch {
    /* storage unavailable */
  }
  return stored;
}

export function clearVoiceProfileForAccountSwitch(previousUserId?: string | null): void {
  try {
    localStorage.removeItem('sovereign_voice_mode');
    if (!previousUserId) localStorage.removeItem(deviceVoiceProfileKey(null));
  } catch {
    /* storage unavailable */
  }
}

function isMissingRelation(error: { message?: string; code?: string } | null | undefined): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || error?.code === 'PGRST205' || /writing_profiles/i.test(message) && /(does not exist|schema cache|could not find)/i.test(message);
}

export function mergeVoiceProfiles(device: StoredVoiceProfile, account: StoredVoiceProfile | null): {
  profile: StoredVoiceProfile;
  source: 'account' | 'device';
} {
  if (!account) return { profile: device, source: 'device' };
  const accountTime = Date.parse(account.updatedAt || '') || 0;
  const deviceTime = Date.parse(device.updatedAt || '') || 0;
  if (accountTime >= deviceTime) return { profile: account, source: 'account' };
  return { profile: device, source: 'device' };
}

export async function loadAccountVoiceProfile(userId: string): Promise<{
  profile: StoredVoiceProfile | null;
  tableAvailable: boolean;
  readFailed?: boolean;
}> {
  const { data, error } = await supabase
    .from('writing_profiles' as never)
    .select('voice_mode, notes, enabled, sample_text, dimensions, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    const missing = isMissingRelation(error);
    return { profile: null, tableAvailable: !missing, readFailed: !missing };
  }
  if (!data) return { profile: null, tableAvailable: true };
  const row = data as {
    voice_mode?: string;
    notes?: string;
    enabled?: boolean;
    sample_text?: string;
    dimensions?: VoiceProfile['dimensions'];
    updated_at?: string;
  };
  const mode = resolveVoiceMode(row.voice_mode);
  const sampleText = String(row.sample_text || row.notes || '');
  return {
    tableAvailable: true,
    profile: {
      enabled: row.enabled !== false,
      mode,
      sampleText,
      dimensions: row.dimensions && typeof row.dimensions === 'object' ? row.dimensions : deriveVoiceDimensions(sampleText, mode),
      updatedAt: String(row.updated_at || ''),
    },
  };
}

export async function saveAccountVoiceProfile(userId: string, profile: VoiceProfile): Promise<{ saved: boolean; tableAvailable: boolean }> {
  const { error } = await supabase.from('writing_profiles' as never).upsert({
    user_id: userId,
    voice_mode: profile.mode,
    notes: '',
    enabled: profile.enabled,
    sample_text: profile.sampleText,
    dimensions: profile.dimensions,
    updated_at: new Date().toISOString(),
  } as never, { onConflict: 'user_id' });
  if (error) return { saved: false, tableAvailable: !isMissingRelation(error) };
  return { saved: true, tableAvailable: true };
}

export async function hydrateVoiceProfile(userId: string | null | undefined): Promise<{
  profile: StoredVoiceProfile;
  persistence: 'account' | 'device';
}> {
  const device = readDeviceVoiceProfile(userId);
  if (!userId) return { profile: device, persistence: 'device' };
  const account = await loadAccountVoiceProfile(userId);
  if (!account.tableAvailable) {
    writeDeviceVoiceProfile(userId, device, device.updatedAt || new Date(0).toISOString());
    return { profile: device, persistence: 'device' };
  }
  if (account.readFailed) {
    return { profile: device, persistence: 'device' };
  }
  const merged = mergeVoiceProfiles(device, account.profile);
  writeDeviceVoiceProfile(userId, merged.profile, merged.profile.updatedAt || new Date().toISOString());
  if (merged.source === 'device') {
    await saveAccountVoiceProfile(userId, merged.profile);
  }
  return { profile: merged.profile, persistence: merged.source === 'account' ? 'account' : 'device' };
}
