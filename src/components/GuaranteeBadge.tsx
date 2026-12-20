import { Shield } from 'lucide-react';

interface GuaranteeBadgeProps {
  variant?: 'compact' | 'full';
  className?: string;
}

/**
 * The only guarantee Sovereign offers is the 14-day money-back guarantee on subscriptions (see the Refund Policy).
 * ATS and fit scores are estimates; no interview, offer or hiring outcome is promised.
 */
export const GuaranteeBadge = ({ variant = 'full', className = '' }: GuaranteeBadgeProps) => {
  if (variant === 'compact') {
    return (
      <div className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-green-500/30 bg-green-500/10 ${className}`}>
        <Shield className="w-3.5 h-3.5 text-green-400 shrink-0" />
        <span className="text-xs font-medium text-green-400">
          14-day money-back guarantee on subscriptions
        </span>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border border-green-500/20 bg-green-500/5 p-4 ${className}`}>
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-green-500/15 flex items-center justify-center shrink-0">
          <Shield className="w-5 h-5 text-green-400" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold text-foreground mb-1">14-day money-back guarantee</p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Subscription plans can be refunded within 14 days of the charge. See the Refund Policy for the details.
            ATS and fit scores are estimates that show where your CV can improve. Results vary, and no interview,
            offer or hiring outcome is guaranteed.
          </p>
        </div>
      </div>
    </div>
  );
};