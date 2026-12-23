import { PauseCircle, Play } from "lucide-react";
import { Button } from "@/components/ui/button";

interface SubscriptionPausedBannerProps {
  remainingCredits?: number;
  busy?: boolean;
  onUnpause: () => void;
  /** Enterprise / Agency: document analysis is paused as well. */
  includesDocumentAnalysis?: boolean;
}

/**
 * Shown while the account is paused in the app. An account pause stops credit-using generation (and, for Enterprise / Agency,
 * document analysis), keeps the credits and does not change billing. There is no end date: it lasts until the customer resumes.
 */
export function SubscriptionPausedBanner({
  remainingCredits, busy, onUnpause, includesDocumentAnalysis,
}: SubscriptionPausedBannerProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
      <PauseCircle className="w-5 h-5 text-amber-400 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-amber-200">Account paused</p>
        <p className="text-xs text-amber-200/80">
          Credit-using generation{includesDocumentAnalysis ? " and document analysis are" : " is"} paused.
          Your remaining credits ({remainingCredits ?? 0}) are kept. Billing continues as normal;
          to stop future charges, cancel your subscription in the billing portal.
        </p>
      </div>
      <Button
        size="sm"
        variant="gold"
        className="shrink-0 gap-1.5"
        disabled={busy}
        onClick={onUnpause}
      >
        <Play className="w-3.5 h-3.5" />
        Resume account
      </Button>
    </div>
  );
}
