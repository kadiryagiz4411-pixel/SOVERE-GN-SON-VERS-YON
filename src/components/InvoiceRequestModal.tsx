import { FileText, ExternalLink, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CUSTOMER_PORTAL_FALLBACK } from "@/hooks/useSubscription";

interface InvoiceRequestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenPortal: () => Promise<string | void> | string | void;
  busy?: boolean;
}

export function InvoiceRequestModal({
  open, onOpenChange, onOpenPortal, busy,
}: InvoiceRequestModalProps) {
  const handleContinue = async () => {
    const url = await onOpenPortal();
    if (!url) window.open(CUSTOMER_PORTAL_FALLBACK, "_blank", "noopener,noreferrer");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg bg-card border-border max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-violet-400" />
            Tax Invoice / Company Details
          </DialogTitle>
          <DialogDescription>
            Official PDF invoices are issued by the payment processor. Add your company name, VAT / Tax ID,
            and billing address in the customer portal, then download invoices from there.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="gold" onClick={handleContinue} disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <ExternalLink className="w-4 h-4 mr-2" />}
            Open billing portal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
