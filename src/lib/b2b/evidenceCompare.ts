/**
 * Side-by-side comparison of two document evidence reports.
 * The comparison lists what each document states for the same requirement.
 * It does not score, rank, or decide anything about a person.
 */
import type { EvidenceReport, RequirementStatus } from './evidenceReport.ts';

export interface RequirementComparisonRow {
  requirement: string;
  leftStatus: RequirementStatus | 'not_in_report';
  rightStatus: RequirementStatus | 'not_in_report';
  leftExcerpt: string;
  rightExcerpt: string;
}

function statusOf(report: EvidenceReport, requirement: string): { status: RequirementStatus | 'not_in_report'; excerpt: string } {
  const row = report.requirements.find((item) => item.requirement === requirement);
  if (!row) return { status: 'not_in_report', excerpt: '' };
  return { status: row.status, excerpt: row.evidence[0]?.excerpt ?? '' };
}

export function compareEvidenceReports(left: EvidenceReport, right: EvidenceReport): RequirementComparisonRow[] {
  const requirements: string[] = [];
  for (const item of [...left.requirements, ...right.requirements]) {
    if (!requirements.includes(item.requirement)) requirements.push(item.requirement);
  }
  return requirements.map((requirement) => {
    const leftRow = statusOf(left, requirement);
    const rightRow = statusOf(right, requirement);
    return {
      requirement,
      leftStatus: leftRow.status,
      rightStatus: rightRow.status,
      leftExcerpt: leftRow.excerpt,
      rightExcerpt: rightRow.excerpt,
    };
  });
}

export function reportHasRequirementStatus(report: EvidenceReport, status: RequirementStatus): boolean {
  return report.requirements.some((item) => item.status === status);
}
