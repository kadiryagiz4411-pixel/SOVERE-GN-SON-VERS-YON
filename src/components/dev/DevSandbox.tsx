/**
 * Floating developer panel for local tier / BYOK simulation.
 * Visible only when import.meta.env.DEV is true.
 * AppSumo redemption and lifetime-tier writes were removed.
 */

import { useState, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import {
  Bug, X, ChevronDown, ChevronUp, Key, RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';

const LS_TIER_KEY = 'dev_tier_override';
const LS_BYOK_KEY = 'dev_byok_simulate';

const TIERS = [
  { value: 'free', label: 'Free' },
  { value: 'standard', label: 'Standard' },
  { value: 'pro', label: 'Pro' },
  { value: 'elite', label: 'Elite' },
  { value: 'enterprise', label: 'Enterprise' },
] as const;

function isSandboxVisible(): boolean {
  return import.meta.env.DEV === true;
}

export function DevSandbox() {
  const [visible] = useState(isSandboxVisible);
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [currentTier, setCurrentTier] = useState<string>(
    () => localStorage.getItem(LS_TIER_KEY) ?? 'free',
  );
  const [byokActive, setByokActive] = useState<boolean>(
    () => localStorage.getItem(LS_BYOK_KEY) === 'true',
  );

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUserId(data.session?.user?.id ?? null);
    });
  }, []);

  const applyTier = useCallback((tier: string) => {
    setCurrentTier(tier);
    localStorage.setItem(LS_TIER_KEY, tier);
    toast.success(`Dev plan override → ${tier}`);
  }, []);

  const toggleByok = useCallback(() => {
    const next = !byokActive;
    setByokActive(next);
    localStorage.setItem(LS_BYOK_KEY, String(next));
    toast.info(`BYOK simulation ${next ? 'ON' : 'OFF'}`);
  }, [byokActive]);

  const resetAll = useCallback(() => {
    localStorage.removeItem(LS_TIER_KEY);
    localStorage.removeItem(LS_BYOK_KEY);
    setCurrentTier('free');
    setByokActive(false);
    toast.info('Dev overrides cleared. Reload to restore real session values.');
  }, []);

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label="Developer Sandbox"
      className="fixed bottom-4 right-4 z-[9999] flex flex-col items-end gap-2"
    >
      {open && (
        <div className="w-72 rounded-2xl border border-dashed border-amber-500/40 bg-card/95 backdrop-blur-md shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20">
            <div className="flex items-center gap-2">
              <Bug className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-bold text-amber-400 uppercase tracking-wide">Dev Sandbox</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={resetAll} title="Reset all overrides" className="text-muted-foreground hover:text-foreground">
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="p-4 space-y-4">
            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Subscription Tier</p>
              <div className="grid grid-cols-2 gap-1">
                {TIERS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => applyTier(t.value)}
                    className={cn(
                      'text-[10px] font-medium rounded-md px-2 py-1.5 text-left border transition-colors truncate',
                      currentTier === t.value
                        ? 'border-primary bg-primary/20 text-primary'
                        : 'border-border hover:border-primary/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">BYOK Simulation</p>
              <button
                type="button"
                onClick={toggleByok}
                className={cn(
                  'flex items-center justify-between w-full rounded-lg border px-3 py-2 text-xs font-medium transition-colors',
                  byokActive
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                    : 'border-border hover:border-muted text-muted-foreground',
                )}
              >
                <span className="flex items-center gap-1.5">
                  <Key className="w-3.5 h-3.5" />
                  Custom OpenAI Key
                </span>
                <span className={cn(
                  'text-[10px] font-bold px-1.5 py-0.5 rounded',
                  byokActive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-muted text-muted-foreground',
                )}>
                  {byokActive ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            <div className="pt-1 border-t border-border space-y-1">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Session</p>
              <p className="text-[9px] font-mono text-muted-foreground/60 truncate">
                uid: {userId ?? 'not logged in'}
              </p>
              <p className="text-[9px] text-muted-foreground/60">
                Active override: <span className="text-amber-400 font-mono">{currentTier}</span>
              </p>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold shadow-lg transition-all',
          'border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20',
        )}
        aria-label={open ? 'Close Dev Sandbox' : 'Open Dev Sandbox'}
        title="Developer Sandbox (dev only)"
      >
        <Bug className="w-3.5 h-3.5" />
        <span>Dev</span>
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
      </button>
    </div>
  );
}
