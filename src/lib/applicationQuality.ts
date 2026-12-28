/**
 * Application Quality Gate — separate from Fit Score.
 * Fit Score estimates documented experience vs a listing.
 * Application Readiness checks whether materials are complete, relevant and reviewable.
 */

import { evaluateWritingQuality, type EvidenceContext, buildEvidenceContext } from '@/lib/writingIntelligence';

export type CoverageStatus = 'supported' | 'partial' | 'not_found' | 'needs_confirmation';

export interface RequirementCoverage {
  requirement: string;
  status: CoverageStatus;
  evidence: string;
}

export interface ApplicationReadiness {
  fitScoreNote: string;
  readinessNote: string;
  coverage: RequirementCoverage[];
  writingIssues: string[];
  missingItems: string[];
  readyForReview: boolean;
  warnings: string[];
}

export const FIT_SCORE_EXPLANATION =
  'Fit Score is an estimate of how well your documented experience aligns with this opportunity. It is not a hiring probability, interview probability, or ATS pass score.';

export const READINESS_EXPLANATION =
  'Application Readiness checks whether the materials are complete, relevant and ready for your review. A ready application does not mean you will be hired.';

function mentioned(hay: string, requirement: string): boolean {
  const token = requirement.trim().toLowerCase();
  if (token.length < 2) return false;
  return hay.toLowerCase().includes(token);
}

export function classifyRequirementCoverage(requirements: string[], evidenceText: string): RequirementCoverage[] {
  const hay = String(evidenceText || '');
  return requirements.filter(Boolean).slice(0, 20).map((requirement) => {
    if (mentioned(hay, requirement)) {
      return { requirement, status: 'supported' as const, evidence: `Documented mention of “${requirement}” in the available profile or CV.` };
    }
    const parts = requirement.split(/\s+/).filter((part) => part.length >= 4);
    const partial = parts.some((part) => mentioned(hay, part));
    if (partial) {
      return { requirement, status: 'partial' as const, evidence: `Only part of “${requirement}” appears in the available evidence.` };
    }
    return {
      requirement,
      status: 'not_found' as const,
      evidence: `No mention of “${requirement}” was found in the available documents. This does not mean you lack it.`,
    };
  });
}

export function evaluateApplicationReadiness(input: {
  jobText: string;
  documentText: string;
  evidenceText: string;
  requirements?: string[];
  portfolioUrl?: string;
  hasCv?: boolean;
  hasProposal?: boolean;
  voiceMode?: string;
}): ApplicationReadiness {
  const requirements = (input.requirements && input.requirements.length)
    ? input.requirements
    : String(input.jobText || '').split(/[,.\n]/).map((item) => item.trim()).filter((item) => item.length >= 4 && item.length <= 40).slice(0, 8);
  const coverage = classifyRequirementCoverage(requirements, input.evidenceText);
  const evidence: EvidenceContext = buildEvidenceContext({ cvText: input.evidenceText });
  const writing = evaluateWritingQuality({
    text: input.documentText,
    jobText: input.jobText,
    evidence,
    voiceMode: input.voiceMode,
  });
  const missingItems: string[] = [];
  if (!input.hasCv) missingItems.push('CV');
  if (!input.hasProposal) missingItems.push('Proposal or cover letter');
  if (/portfolio/i.test(input.jobText) && !String(input.portfolioUrl || '').trim()) missingItems.push('Portfolio URL');
  const warnings: string[] = [];
  if (writing.generic) warnings.push('The draft still uses generic wording and should be edited before you apply.');
  if (writing.unsupportedClaims.length) warnings.push('Some claims are not supported by the available evidence and should be removed or confirmed.');
  if (coverage.some((row) => row.status === 'not_found')) warnings.push('Some listing requirements are not documented in the current evidence.');
  const readyForReview = Boolean(input.documentText.trim()) && !writing.unsupportedClaims.length && missingItems.length === 0;
  return {
    fitScoreNote: FIT_SCORE_EXPLANATION,
    readinessNote: READINESS_EXPLANATION,
    coverage,
    writingIssues: writing.issues,
    missingItems,
    readyForReview,
    warnings,
  };
}
