/**
 * Aggregate B2B batch insights computed only from processed document reports.
 * Counts describe documents, never people, and never rank candidates.
 */

import type { EvidenceReport } from '@/lib/b2b/evidenceReport';

export interface BatchInsightInput {
  processingStatus: string;
  report: EvidenceReport | null;
}

export interface BatchInsights {
  uploaded: number;
  processed: number;
  failed: number;
  pending: number;
  coverage: string;
  manualReview: number;
  commonSkills: Array<{ name: string; count: number }>;
  missingRequirements: Array<{ name: string; count: number }>;
  commonTools: Array<{ name: string; count: number }>;
  portfolioFound: number;
  portfolioMissing: number;
  incomplete: number;
  summary: string;
}

function topCounts(values: string[], limit = 5): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value.trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function computeBatchInsights(rows: BatchInsightInput[]): BatchInsights {
  const uploaded = rows.length;
  const processedRows = rows.filter((row) => row.processingStatus === 'completed' && row.report);
  const failed = rows.filter((row) => row.processingStatus === 'failed' || row.processingStatus === 'error').length;
  const pending = rows.filter((row) => row.processingStatus === 'pending' || row.processingStatus === 'processing').length;
  const skills = processedRows.flatMap((row) => (row.report?.skills || []).map((item) => item.name));
  const missing = processedRows.flatMap((row) =>
    (row.report?.requirements || [])
      .filter((item) => item.status === 'no_evidence_found')
      .map((item) => item.requirement),
  );
  const tools = skills.filter((name) => /figma|illustrator|photoshop|excel|react|python|sql|premiere/i.test(name));
  const portfolioFound = processedRows.filter((row) => {
    const text = JSON.stringify(row.report);
    return /https?:\/\/|portfolio|behance|dribbble/i.test(text);
  }).length;
  const portfolioMissing = processedRows.length - portfolioFound;
  const incomplete = processedRows.filter((row) => (row.report?.ambiguities || []).length > 0).length;
  const manualReview = processedRows.filter((row) =>
    (row.report?.requirements || []).some((item) => item.status !== 'evidence_found') || (row.report?.ambiguities || []).length > 0,
  ).length;
  const commonSkills = topCounts(skills);
  const missingRequirements = topCounts(missing);
  const commonTools = topCounts(tools);
  const processed = processedRows.length;
  const skillText = commonSkills.length
    ? commonSkills.map((item) => item.name).join(', ')
    : 'no repeated documented skills';
  const coverage = uploaded
    ? `${processed} of ${uploaded} uploaded document${uploaded === 1 ? '' : 's'} produced a successful report`
    : 'No documents uploaded';
  const summary = processed
    ? `Across the ${processed} successfully processed document${processed === 1 ? '' : 's'} (${coverage}; ${failed} failed; ${pending} still waiting), the most frequently documented skills were ${skillText}. Portfolio links were found in ${portfolioFound} document${portfolioFound === 1 ? '' : 's'} and not detected in ${portfolioMissing}. “Not found” means the submitted document did not establish the item; it does not mean the person lacks it.`
    : `No successfully processed CV reports are available yet, so no batch statistics are shown. Uploaded: ${uploaded}. Failed: ${failed}. Waiting: ${pending}.`;
  return {
    uploaded,
    processed,
    failed,
    pending,
    coverage,
    manualReview,
    commonSkills,
    missingRequirements,
    commonTools,
    portfolioFound,
    portfolioMissing,
    incomplete,
    summary,
  };
}
