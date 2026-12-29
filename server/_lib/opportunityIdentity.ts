/**
 * Server entry for the shared opportunity identity rules.
 * The URL function lives in src/lib/opportunityIdentity.ts so the website and
 * the extension API cannot drift apart.
 */

import { normalizeOpportunityIdentityUrl } from '../../src/lib/opportunityIdentity.js';

export { normalizeOpportunityIdentityUrl };

export const OPPORTUNITY_DESCRIPTION_LIMIT = 8000;

const CHROME_LINE = /^(sign in|log in|login|register|create account|cookie settings|accept all|accept cookies|privacy policy|terms of use|advertisement|sponsored|skip to content|menu|home|about us|contact us)$/i;

const STOP_SECTION = /^(people also viewed|similar jobs|recommended jobs|jobs you may like|related jobs|more jobs like this|customers also bought)$/i;

const CV_SECTION = /^(curriculum vitae|resume|professional summary|work experience|employment history)$/i;

export function sanitizeOpportunityDescription(text?: string | null): string {
  const lines = String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const kept: string[] = [];
  let sawJobSection = false;
  for (const line of lines) {
    if (!line) {
      if (kept.length && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }
    if (STOP_SECTION.test(line)) break;
    if (sawJobSection && CV_SECTION.test(line)) break;
    if (CHROME_LINE.test(line)) continue;
    if (/^(advertisement|sponsored)\b/i.test(line)) continue;
    if (/^(email|phone|mobile|home address)\s*:\s*\S+/i.test(line) && !/apply|application/i.test(line)) continue;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(line)) continue;
    if (/responsibilities|requirements|qualifications|job description|about the role|project description|scope of work/i.test(line)) {
      sawJobSection = true;
    }
    kept.push(line);
  }

  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, OPPORTUNITY_DESCRIPTION_LIMIT);
}

export function findRowByIdentityUrl<T extends { job_url?: string | null }>(
  rows: T[],
  pageUrl: string,
): T | null {
  const wanted = normalizeOpportunityIdentityUrl(pageUrl);
  if (!wanted) return null;
  return rows.find((row) => normalizeOpportunityIdentityUrl(row.job_url) === wanted) || null;
}
