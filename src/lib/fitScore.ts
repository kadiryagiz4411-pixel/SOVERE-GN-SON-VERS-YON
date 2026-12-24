import { computeMonsterScore } from '@/lib/monsterScore';
import { extractRequiredSkills, scoreOpportunity } from '@/lib/matchScore';

export const FIT_PANIC_THRESHOLD = 50;

export interface FitScoreResult {
  score: number;
  keyword: number;
  hooks: number;
  format: number;
  matched: string[];
  missing: string[];
  panic: boolean;
  warning: string;
  summary: string;
}

export function evaluateFitScore(jobText: string, proposalText: string): FitScoreResult {
  const job = String(jobText || '').trim();
  const proposal = String(proposalText || '').trim();
  const listed = extractRequiredSkills(proposal, []);
  const match = scoreOpportunity(
    { skills: listed },
    '',
    job,
    '',
    listed,
    { depth: 'deep', documentComparison: true, documentText: proposal },
  );
  const monster = computeMonsterScore({
    jobText: job,
    proposalText: proposal,
    listedSkills: listed,
    profile: { skills: listed },
  });
  const score = Math.max(0, Math.min(100, Math.round(monster.score * 0.7 + match.matchScore * 0.3)));
  const panic = score < FIT_PANIC_THRESHOLD;
  return {
    score,
    keyword: monster.keyword,
    hooks: monster.hooks,
    format: monster.format,
    matched: match.matchedSkills.slice(0, 6),
    missing: match.missingSkills.slice(0, 6),
    panic,
    warning: panic
      ? `Advisory fit estimate: ${score}%. The draft and the brief have little overlap.`
      : `Advisory fit estimate: ${score}%. This draft can still be tightened before you send it.`,
    summary: panic
      ? 'The brief and this draft share few of the same terms. This is a document comparison, not a prediction that a client will reject you.'
      : 'There is usable overlap. You can still rewrite the opener yourself before you send it.',
  };
}
