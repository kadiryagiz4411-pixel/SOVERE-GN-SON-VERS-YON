import { useState } from "react";
import { PauseCircle, Briefcase, Building2, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { PauseAudience } from "@/hooks/useSubscription";

interface PauseAccountModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  audience: PauseAudience;
  busy?: boolean;
  onConfirm: (reason: string) => Promise<unknown> | unknown;
}

/**
 * Account pause, not a subscription pause. It stops credit-using generation (and, for Enterprise / Agency, document analysis),
 * keeps the credits, and never changes Paddle billing. To stop future charges the customer cancels in the billing portal.
 * There is no time limit and no automatic resume: the account stays paused until the customer resumes it.
 */
const OPTIONS: Record<PauseAudience, { id: string; label: string; detail: string }> = {
  b2c: {
    id: "found_job",
    label: "I found a job. Pause my account",
    detail: "Credit-using generation stops and your remaining credits stay in the account until you resume. Billing continues as normal.",
  },
  b2b: {
    id: "low_workload",
    label: "Low agency workload. Pause my account",
    detail: "Credit-using generation and document analysis stop, and your credits are kept. Billing continues as normal.",
  },
};

export function PauseAccountModal({
  open, onOpenChange, audience, busy, onConfirm,
}: PauseAccountModalProps) {
  const option = OPTIONS[audience];
  const [selected, setSelected] = useState(true);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md bg-card border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PauseCircle className="w-5 h-5 text-amber-400" />
            Pause account
          </DialogTitle>
          <DialogDescription>
            Pause your account without losing your unused credits. Credit-using generation
            {audience === "b2b" ? " and document analysis" : ""} will stop while your account is paused.
            Your subscription billing will continue as normal. You can resume your account at any time.
            To stop future charges, cancel your subscription in the billing portal.
          </DialogDescription>
        </DialogHeader>

        <button
          type="button"
          onClick={() => setSelected(true)}
          className={`w-full text-left rounded-xl border p-4 transition-colors ${
            selected
              ? "border-amber-500/40 bg-amber-500/10"
              : "border-border bg-muted/30"
          }`}
        >
          <div className="flex items-start gap-3">
            {audience === "b2b"
              ? <Building2 className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
              : <Briefcase className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />}
            <div>
              <p className="text-sm font-semibold text-foreground">{option.label}</p>
              <p className="text-xs text-muted-foreground mt-1">{option.detail}</p>
            </div>
          </div>
        </button>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Keep account active
          </Button>
          <Button
            variant="gold"
            disabled={!selected || busy}
            onClick={async () => {
              await onConfirm(option.label);
              onOpenChange(false);
            }}
          >
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Pause account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
