import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { getPresetAvatarData } from '@/components/profile/avatarPresets';

export type UserAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE: Record<UserAvatarSize, string> = {
  xs: 'h-7 w-7 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-20 w-20 text-xl',
  xl: 'h-24 w-24 text-2xl',
};

export function getUserInitials(name?: string | null, email?: string | null): string {
  const trimmed = String(name ?? '').trim();
  if (trimmed) {
    const parts = trimmed.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
    }
    return (parts[0]?.[0] ?? 'U').toUpperCase();
  }
  const local = String(email ?? '').split('@')[0]?.trim();
  return (local?.[0] ?? 'U').toUpperCase();
}

/** Only real http(s)/data/blob URLs may load as images. */
export function resolveAvatarImageSrc(url?: string | null): string | undefined {
  const raw = String(url ?? '').trim();
  if (!raw) return undefined;
  if (raw.startsWith('preset:')) return undefined;
  if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
  if (raw.startsWith('/')) return raw;
  return undefined;
}

export interface UserAvatarProps {
  name?: string | null;
  email?: string | null;
  src?: string | null;
  size?: UserAvatarSize;
  className?: string;
  /** Extra classes for the circular container (border, ring, etc.). */
  frameClassName?: string;
  alt?: string;
}

/**
 * Profile / nav avatar with zero broken-image states.
 * Missing, empty, preset, or failed URLs fall back to initials on zinc-950.
 */
export function UserAvatar({
  name,
  email,
  src,
  size = 'md',
  className,
  frameClassName,
  alt,
}: UserAvatarProps) {
  const preset = useMemo(() => getPresetAvatarData(src ?? null), [src]);
  const imageSrc = useMemo(() => resolveAvatarImageSrc(src), [src]);
  const initials = useMemo(() => getUserInitials(name, email), [name, email]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imageSrc]);

  const frame = cn(
    'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-zinc-800',
    SIZE[size],
    frameClassName,
    className,
  );

  if (preset) {
    return (
      <span
        className={cn(frame, preset.animation)}
        style={{ backgroundColor: preset.bg }}
        aria-label={alt || name || email || 'Avatar'}
        title={name || email || undefined}
      >
        <span className="leading-none">{preset.emoji}</span>
      </span>
    );
  }

  if (imageSrc && !failed) {
    return (
      <span className={cn(frame, 'bg-zinc-950')} title={name || email || undefined}>
        <img
          src={imageSrc}
          alt={alt || name || email || 'Avatar'}
          className="h-full w-full object-cover"
          draggable={false}
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className={cn(frame, 'bg-zinc-950 text-zinc-100 font-semibold tracking-tight')}
      aria-label={alt || name || email || 'Avatar'}
      title={name || email || undefined}
    >
      {initials}
    </span>
  );
}

export default UserAvatar;
