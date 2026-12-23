import { useEffect, useState } from "react";
import { Info, Loader2 } from "lucide-react";
import { useHardLoadingTimeout } from "@/hooks/useHardLoadingTimeout";
import { fetchCreditBalance, formatCredits, type CreditLedger } from "@/services/b2b/creditSystem";

/**
 * Read-only view of the organization credit ledger. It is informational: no screen, endpoint or function deducts from
 * this balance, so it shows no price per CV, no "analyses remaining" estimate and no low / depleted status.
 * Subscription credits (20 per generation elsewhere in the product) are separate and are shown in the main dashboard.
 */
interface Props {
  orgId: string;
}

export default function CreditMeter({ orgId }: Props) {
  const [ledger, setLedger] = useState<CreditLedger | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  useHardLoadingTimeout(setIsLoading);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    fetchCreditBalance(orgId)
      .then((l) => { if (!cancelled) setLedger(l); })
      .catch((err) => console.error("Credit ledger load error:", err instanceof Error ? err.message : "error"))
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [orgId]);

  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/60 p-4 space-y-2">
      <p className="text-sm font-semibold text-slate-300">Organization credit ledger</p>
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-label="Loading" />
      ) : (
        <p className="text-2xl font-mono font-bold text-slate-200">{formatCredits(ledger?.credits_balance ?? 0)}</p>
      )}
      <p className="flex items-start gap-1.5 text-xs text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
        Informational balance. Document analysis in the Agency workspace does not deduct from it and does not use your
        subscription credits.
      </p>
    </div>
  );
}
