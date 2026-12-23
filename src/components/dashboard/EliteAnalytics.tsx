import { AcceptanceScoreResult, FullStrategyResult } from '@/hooks/useProposalOptimization';

interface EliteAnalyticsProps {
  scoreResult?: AcceptanceScoreResult | null;
  strategyResult?: FullStrategyResult | null;
}

export const EliteAnalytics = ({ scoreResult, strategyResult }: EliteAnalyticsProps) => {
  const score = scoreResult?.score ?? strategyResult?.overallAssessment?.fitScore;

  if (typeof score !== 'number') {
    return (
      <p className="text-sm text-muted-foreground">
        No advisory fit estimate is loaded for this proposal. This panel does not invent match percentages, company recommendations, or a hiring probability.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Advisory fit estimate for your own proposal text. It is not a ranking against other applicants and not a hiring probability.
      </p>
      <p className="text-3xl font-bold text-amber-500">{score}%</p>
      <p className="text-xs text-muted-foreground">
        Company-type recommendations and strength charts are not shown, because this panel does not calculate them from verified data.
      </p>
    </div>
  );
};
