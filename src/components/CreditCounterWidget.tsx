/**
 * CreditCounterWidget
 * ──────────────────────────────────────────────────────────────────────────────
 * Displays the user's monthly credit status.
 * Used in the AppShell sidebar (desktop) and mobile header.
 *
 * Variants:
 *   'badge'   — tiny inline pill (mobile header)
 *   'sidebar' — compact progress-bar block (desktop sidebar)
 */
import { useEffect, useState, useCallback } from 'react';
import { Zap, RefreshCw } from 'lucide-react';
import { fetchCreditStatus, daysUntilReset, tierLabel, type CreditStatus } from '@/services/creditService';
import { cn } from '@/lib/utils';
import { useSession } from '@/contexts/SessionContext';
import { useLanguage } from '@/i18n/LanguageContext';
import { hasFullWorkspaceAccess } from '@/lib/superadmin';
import { LEGACY_UNLIMITED_MARKER } from '@/lib/dashboardEntitlements';

interface CreditCounterWidgetProps {
  userId: string | null;
  variant?: 'badge' | 'sidebar';
  className?: string;
}

export function CreditCounterWidget({
  userId,
  variant = 'sidebar',
  className,
}: CreditCounterWidgetProps) {
  const { language } = useLanguage();
  const {
    user: sessionUser,
    remainingCredits,
    creditsStatus,
    monthlyCreditLimit,
    refreshCredits,
    featureRank,
    subscriptionTier,
  } = useSession();
  const [status, setStatus] = useState<CreditStatus | null>(null);
  const [loading, setLoading] = useState(false);

  const shownRemaining = remainingCredits;
  const profileLimit = Number(monthlyCreditLimit);
  const statusLimit = Number(status?.monthlyLimit);
  const shownLimit = Number.isFinite(profileLimit) && profileLimit > 0
    ? profileLimit
    : (Number.isFinite(statusLimit) && statusLimit > 0 ? statusLimit : 0);
  const shownPct = shownLimit > 0 ? Math.min(100, Math.round((shownRemaining / shownLimit) * 100)) : 0;

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const s = await fetchCreditStatus(userId);
    setStatus(s);
    // Pull the same row back into SessionContext so the header badge
    // and this card cannot drift onto different columns.
    await refreshCredits();
    setLoading(false);
  }, [userId, refreshCredits]);

  useEffect(() => { load(); }, [load]);

  // "Unlimited" is shown only for the owner. A stored personal key does not change what the balance is,
  // and the key itself is never named here.
  const unlimited = hasFullWorkspaceAccess(sessionUser);
  // Until the profile was read (or when reading failed) no number is shown: never 0, never a default.
  const creditsKnown = creditsStatus === 'ready';
  // 999,999 is the old unlimited marker, not a count of credits.
  const legacyMarker = creditsKnown && shownRemaining >= LEGACY_UNLIMITED_MARKER;
  const labels = language === 'tr'
    ? { credits: 'Aylık kredi', unlimited: 'Yönetici yetkisi', legacy: 'Eski plan', unknown: '–', refresh: 'Yenile', resets: 'yenilenmesine' }
    : { credits: 'Monthly credits', unlimited: 'Owner entitlement', legacy: 'Legacy plan', unknown: '–', refresh: 'Refresh', resets: 'resets in' };

  const tierName = status?.subscriptionTier || subscriptionTier || 'free';
  const hasCreditPlan = featureRank >= 1 || (tierName !== 'free' && tierName !== '');
  // Don't render for plans with no credit balance
  if (!unlimited && creditsKnown && !hasCreditPlan && shownRemaining <= 0) {
    return null;
  }

  /* ── Badge variant (mobile header) ── */
  if (variant === 'badge') {
    if (unlimited) {
      return (
        <span className={cn('inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium border bg-emerald-500/10 border-emerald-500/30 text-emerald-400', className)}>
          <Zap className="w-3 h-3" />
          {labels.unlimited}
        </span>
      );
    }
    if (!creditsKnown || legacyMarker) {
      return (
        <span className={cn('inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium border bg-muted/40 border-border text-muted-foreground', className)}>
          <Zap className="w-3 h-3" />
          {legacyMarker ? labels.legacy : labels.unknown}
        </span>
      );
    }
    const badgeExhausted = shownRemaining <= 0;
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium border',
          badgeExhausted
            ? 'bg-red-500/10 border-red-500/30 text-red-400'
            : shownPct <= 20
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400',
          className,
        )}
      >
        <Zap className="w-3 h-3" />
        {shownLimit > 0 ? `${shownRemaining}/${shownLimit}` : shownRemaining}
      </span>
    );
  }

  if (unlimited) {
    return (
      <div className={cn('px-5 py-3 border-b border-border', className)}>
        <div className="flex items-center gap-1.5 mb-1">
          <Zap className="w-3.5 h-3.5 text-emerald-400" />
          <span className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
            {labels.credits}
          </span>
        </div>
        <span className="text-sm font-bold leading-none text-emerald-400">{labels.unlimited}</span>
      </div>
    );
  }

  /* ── Sidebar variant (desktop) ── */
  if (!creditsKnown || legacyMarker) {
    return (
      <div className={cn('px-5 py-3 border-b border-border', className)}>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs text-muted-foreground uppercase tracking-wider font-medium">{labels.credits}</span>
          <button onClick={load} disabled={loading} className="p-0.5 rounded text-muted-foreground hover:text-foreground transition-colors" title={labels.refresh}>
            <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
          </button>
        </div>
        <span className="text-sm font-bold leading-none text-muted-foreground">{legacyMarker ? labels.legacy : labels.unknown}</span>
      </div>
    );
  }
  const barWidth = `${shownPct}%`;
  const exhausted = !unlimited && shownRemaining <= 0;

  return (
    <div className={cn('px-5 py-3 border-b border-border', className)}>
      {/* Header row */}
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5">
          <Zap className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-xs text-muted-foreground uppercase tracking-wider font-medium">
            {labels.credits}
          </span>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="p-0.5 rounded text-muted-foreground hover:text-foreground transition-colors"
          title={labels.refresh}
        >
          <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
        </button>
      </div>

      {/* Count */}
      <div className="flex items-end gap-1 mb-1">
        {(
          <>
            <span className={cn('text-lg font-bold leading-none', exhausted ? 'text-red-400' : shownPct <= 20 ? 'text-amber-400' : 'text-emerald-400')}>
              {shownRemaining}
            </span>
            {shownLimit > 0 && (
              <span className="text-xs text-muted-foreground mb-0.5">
                / {shownLimit}
              </span>
            )}
          </>
        )}
      </div>

      {/* Progress bar */}
      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-700',
            exhausted ? 'bg-red-500'
            : shownPct <= 20 ? 'bg-amber-500'
            : 'bg-emerald-500',
          )}
          style={{ width: barWidth }}
        />
      </div>

      {/* Reset info */}
      <p className="text-[10px] text-muted-foreground mt-1">
        {exhausted
          ? `Resets in ${daysUntilReset(status?.resetDate ?? null)}`
          : `${tierLabel(tierName)} · resets in ${daysUntilReset(status?.resetDate ?? null)}`}
      </p>
    </div>
  );
}
