/**
 * Career insights computed only from the user's actual listings and profile.
 * Never generalizes a limited search into a global labor-market claim.
 */

export interface CareerListing {
  title?: string;
  description?: string;
  skills?: string[];
  budget?: string;
  platform?: string;
  location?: string;
}

export interface CareerInsights {
  listingCount: number;
  commonSkills: Array<{ name: string; count: number }>;
  commonTitles: Array<{ name: string; count: number }>;
  employmentMix: Record<string, number>;
  arrangementMix: Record<string, number>;
  disclosedCompensation: number;
  portfolioRequired: number;
  skillGaps: Array<{ skill: string; status: 'not_documented' | 'documented' }>;
  scopeNote: string;
}

function topCounts(values: string[], limit = 6): Array<{ name: string; count: number }> {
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

export function computeCareerInsights(listings: CareerListing[], profileSkills: string[]): CareerInsights {
  const listingCount = listings.length;
  const skills = listings.flatMap((item) => item.skills || []);
  const titles = listings.map((item) => String(item.title || '').trim()).filter(Boolean);
  const employmentMix: Record<string, number> = {};
  const arrangementMix: Record<string, number> = {};
  let disclosedCompensation = 0;
  let portfolioRequired = 0;
  for (const item of listings) {
    const hay = `${item.title || ''} ${item.description || ''} ${item.location || ''}`;
    const employment = /\bfreelance\b/i.test(hay) ? 'freelance'
      : /\bcontract/i.test(hay) ? 'contract'
        : /\bfull[- ]time\b/i.test(hay) ? 'full_time'
          : 'unspecified';
    const arrangement = /\bremote\b/i.test(hay) ? 'remote'
      : /\bhybrid\b/i.test(hay) ? 'hybrid'
        : /\bon[- ]?site\b/i.test(hay) ? 'onsite'
          : 'unspecified';
    employmentMix[employment] = (employmentMix[employment] || 0) + 1;
    arrangementMix[arrangement] = (arrangementMix[arrangement] || 0) + 1;
    const budget = String(item.budget || '').trim();
    if (budget && !/not disclosed/i.test(budget)) disclosedCompensation += 1;
    if (/portfolio/i.test(hay)) portfolioRequired += 1;
  }
  const owned = new Set(profileSkills.map((skill) => skill.toLowerCase()));
  const skillGaps = topCounts(skills, 8).map((row) => ({
    skill: row.name,
    status: owned.has(row.name.toLowerCase()) ? 'documented' as const : 'not_documented' as const,
  }));
  return {
    listingCount,
    commonSkills: topCounts(skills),
    commonTitles: topCounts(titles),
    employmentMix,
    arrangementMix,
    disclosedCompensation,
    portfolioRequired,
    skillGaps,
    scopeNote: listingCount
      ? `Among the ${listingCount} listing${listingCount === 1 ? '' : 's'} currently in this search, these patterns come only from those listings. They are not a global labor-market claim. Listing status stays unconfirmed until each original page is rechecked.`
      : 'No listings are available, so no market pattern is shown.',
  };
}

export function portfolioGapNote(input: { portfolioRequired: number; portfolioUrl?: string }): string | null {
  if (!input.portfolioRequired) return null;
  if (String(input.portfolioUrl || '').trim()) {
    return `${input.portfolioRequired} listing${input.portfolioRequired === 1 ? '' : 's'} in this search mention a portfolio. Your profile includes a portfolio URL.`;
  }
  return `${input.portfolioRequired} listing${input.portfolioRequired === 1 ? '' : 's'} in this search mention a portfolio. Your profile currently has no portfolio URL. This is missing documented evidence, not proof that you have no work samples.`;
}
