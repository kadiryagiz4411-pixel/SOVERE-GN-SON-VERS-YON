export const PRESET_AVATARS = [
  { id: 'a1', emoji: '👨‍💻', bg: '#3B82F6', animation: 'animate-bounce' },
  { id: 'a2', emoji: '👩‍💻', bg: '#8B5CF6', animation: 'animate-pulse' },
  { id: 'a3', emoji: '🧑‍🚀', bg: '#0EA5E9', animation: 'animate-spin-slow' },
  { id: 'a4', emoji: '👨‍🎨', bg: '#F59E0B', animation: 'animate-wiggle' },
  { id: 'a5', emoji: '👩‍🔬', bg: '#10B981', animation: 'animate-float' },
  { id: 'a6', emoji: '🧑‍💼', bg: '#6366F1', animation: 'animate-bounce' },
  { id: 'a7', emoji: '👨‍🏫', bg: '#EC4899', animation: 'animate-pulse' },
  { id: 'a8', emoji: '👩‍⚕️', bg: '#14B8A6', animation: 'animate-wiggle' },
  { id: 'a9', emoji: '🦊', bg: '#F97316', animation: 'animate-float' },
  { id: 'a10', emoji: '🐺', bg: '#64748B', animation: 'animate-spin-slow' },
  { id: 'a11', emoji: '🦁', bg: '#D97706', animation: 'animate-wiggle' },
  { id: 'a12', emoji: '🐧', bg: '#1E293B', animation: 'animate-bounce' },
  { id: 'a13', emoji: '🦅', bg: '#7C3AED', animation: 'animate-float' },
  { id: 'a14', emoji: '🐉', bg: '#DC2626', animation: 'animate-pulse' },
  { id: 'a15', emoji: '🦄', bg: '#A855F7', animation: 'animate-wiggle' },
] as const;

export type PresetAvatar = (typeof PRESET_AVATARS)[number];

export function getPresetAvatarData(url: string | null | undefined) {
  if (!url?.startsWith('preset:')) return null;
  const id = url.replace('preset:', '');
  return PRESET_AVATARS.find((p) => p.id === id) || null;
}
