/**
 * Opportunity Intelligence — shared, deterministic matching, compensation,
 * visibility, reliability and duplicate rules.
 *
 * Identical copy: server/_lib/opportunityIntel.ts
 * tests/product-intelligence.test.mjs fails if the copies differ.
 *
 * Never invents listings, salaries, or profile facts.
 */

export const COMPENSATION_NOT_DISCLOSED = 'Not disclosed by the employer.';
export const COMPENSATION_AMBIGUOUS = 'Compensation information is ambiguous and is not shown as an employer-provided amount.';
export const INSUFFICIENT_INFORMATION = 'Insufficient information';

export const NO_RESULTS_MESSAGE = "We couldn't find opportunities that meet your current criteria.";
export const SOURCE_UNAVAILABLE_MESSAGE = 'One of our opportunity sources is temporarily unavailable. Previously collected listings may still be shown. A source fetch does not verify that each listing is still open.';
export const SEARCH_FAILED_MESSAGE = "We couldn't complete your opportunity search. Please try again.";
export const PARTIAL_RESULTS_MESSAGE = 'Some opportunity sources did not respond. The results below come from sources that succeeded and may be incomplete.';
export const STALE_RESULTS_MESSAGE = 'These listings are stale. Their last source-check time is shown; their current status is unconfirmed.';

export type WorkArrangement = 'remote' | 'hybrid' | 'onsite' | 'unspecified';
export type EmploymentKind = 'freelance' | 'contract' | 'full_time' | 'part_time' | 'internship' | 'unspecified';
export type ListingStatus =
  | 'verified_open'
  | 'possibly_open'
  | 'active'
  | 'expired'
  | 'stale'
  | 'closed'
  | 'removed'
  | 'unknown'
  | 'source_error'
  | 'verification_failed';

export const LISTING_STATUS_MESSAGES: Record<ListingStatus, string> = {
  verified_open: 'Listing individually verified as open.',
  possibly_open: 'Listing may still be open, but it has not been individually verified.',
  active: 'Legacy listing status. This is not proof that the job is still open.',
  unknown: 'Listing status unconfirmed. A source feed fetch is not proof that this job is still open.',
  expired: 'Listing is stale or expired.',
  stale: 'Listing is stale. Its current status is unconfirmed.',
  closed: 'Listing is closed.',
  removed: 'Listing is no longer available.',
  source_error: 'The source could not be checked. This is not proof that the job expired.',
  verification_failed: 'Listing verification failed. This is not proof that the job expired.',
};
export type SearchOutcome = 'OK' | 'NO_RESULTS' | 'SOURCE_UNAVAILABLE' | 'SEARCH_FAILED' | 'PARTIAL_RESULTS' | 'STALE_RESULTS';
export type FitBand = 'strong' | 'partial' | 'low' | 'insufficient';
export type EvidenceKind = 'explicit' | 'extracted' | 'inferred' | 'unknown';

export type RoleFamily =
  | 'design'
  | 'software'
  | 'marketing'
  | 'copywriting'
  | 'video'
  | 'data'
  | 'assistant'
  | 'accounting'
  | 'sales'
  | 'support'
  | 'unknown';

export interface OpportunityProfile {
  primaryRole: string;
  secondaryRoles: string[];
  skills: string[];
  experienceLevel: string;
  experienceText: string;
  portfolioUrl: string;
  preferredIndustries: string[];
  workArrangement: WorkArrangement;
  locations: string[];
  employmentTypes: EmploymentKind[];
  compensationExpectation: string;
  languages: string[];
  excludedRoles: string[];
  cvText: string;
  fieldOrigin: Record<string, EvidenceKind>;
}

export interface CompensationDisclosure {
  disclosed: boolean;
  ambiguous: boolean;
  display: string;
  minimum: number | null;
  maximum: number | null;
  currency: string | null;
  unit: string | null;
  period: string | null;
  originalText: string;
}

export interface NormalizedOpportunity {
  id: string;
  provider: string;
  sourceListingId: string | null;
  sourceUrl: string;
  canonicalUrl: string | null;
  companyName: string;
  jobTitle: string;
  jobDescription: string;
  requiredSkills: string[];
  preferredSkills: string[];
  experienceRequirements: string;
  location: string;
  workArrangement: WorkArrangement;
  employmentType: EmploymentKind;
  compensation: CompensationDisclosure;
  publishedAt: string | null;
  firstDiscoveredAt: string;
  lastVerifiedAt: string | null;
  lastSuccessfulSourceCheck: string | null;
  listingStatus: ListingStatus;
  sourceConfidence: 'high' | 'medium' | 'low';
  missingFields: string[];
}

export interface RelevanceResult {
  eligible: boolean;
  exclusionReason: string | null;
  fitBand: FitBand;
  matchScore: number | null;
  matchedSkills: string[];
  missingRequirements: string[];
  blockers: string[];
  whyMatched: string[];
  gapExplanation: string;
  roleFamily: RoleFamily;
  listingFamily: RoleFamily;
  requirementEvidence: Array<{ requirement: string; status: 'supported' | 'partial' | 'not_found' }>;
}

export interface SourceHealth {
  ok?: boolean;
  count?: number;
  error?: string;
  note?: string;
}

const FAMILY_PATTERNS: Array<{ family: RoleFamily; re: RegExp }> = [
  { family: 'design', re: /\b(?:graphic\s+designer|brand(?:ing)?\s+designer|visual\s+designer|logo\s+designer|social\s+media\s+designer|ui\s*\/?\s*ux|product\s+designer|illustrator|figma|photoshop|indesign|motion\s+designer|web\s+designer)\b/i },
  { family: 'software', re: /\b(?:software\s+(?:engineer|developer)|full[-\s]?stack|front[-\s]?end|back[-\s]?end|web\s+developer|mobile\s+developer|devops|sre|programmer|react\s+developer|python\s+developer|java\s+developer)\b/i },
  { family: 'marketing', re: /\b(?:digital\s+marketer|growth\s+marketer|performance\s+marketer|seo\s+specialist|social\s+media\s+manager|content\s+marketer|marketing\s+manager)\b/i },
  { family: 'copywriting', re: /\b(?:copywriter|content\s+writer|technical\s+writer|ux\s+writer)\b/i },
  { family: 'video', re: /\b(?:video\s+editor|videographer|motion\s+graphics|premiere|after\s+effects)\b/i },
  { family: 'data', re: /\b(?:data\s+analyst|data\s+scientist|business\s+analyst|analytics\s+engineer|bi\s+analyst)\b/i },
  { family: 'assistant', re: /\b(?:virtual\s+assistant|executive\s+assistant|administrative\s+assistant|personal\s+assistant)\b/i },
  { family: 'accounting', re: /\b(?:accountant|bookkeeper|auditor|cpa|payroll\s+specialist|tax\s+preparer)\b/i },
  { family: 'sales', re: /\b(?:sales\s+(?:representative|manager|executive)|account\s+executive|business\s+development)\b/i },
  { family: 'support', re: /\b(?:customer\s+(?:support|success|service)|help\s*desk|support\s+specialist)\b/i },
];

const ADJACENT: Record<RoleFamily, RoleFamily[]> = {
  design: ['design', 'video'],
  software: ['software', 'data'],
  marketing: ['marketing', 'copywriting'],
  copywriting: ['copywriting', 'marketing'],
  video: ['video', 'design'],
  data: ['data', 'software'],
  assistant: ['assistant'],
  accounting: ['accounting'],
  sales: ['sales', 'marketing'],
  support: ['support', 'assistant'],
  unknown: [],
};

const SKILL_HINTS: Record<RoleFamily, string[]> = {
  design: ['figma', 'photoshop', 'illustrator', 'indesign', 'canva', 'branding', 'logo'],
  software: ['react', 'python', 'javascript', 'typescript', 'node', 'java', 'sql'],
  marketing: ['seo', 'google ads', 'meta ads', 'analytics', 'campaign'],
  copywriting: ['copywriting', 'content', 'editing', 'blog'],
  video: ['premiere', 'after effects', 'davinci', 'final cut'],
  data: ['excel', 'sql', 'tableau', 'power bi', 'python', 'pandas'],
  assistant: ['calendar', 'inbox', 'scheduling', 'crm'],
  accounting: ['quickbooks', 'xero', 'bookkeeping', 'gaap', 'payroll'],
  sales: ['crm', 'pipeline', 'outbound', 'hubspot'],
  support: ['zendesk', 'intercom', 'ticket', 'helpdesk'],
  unknown: [],
};

export function freeVisibleLimit(eligibleCount: number): number {
  const n = Math.max(0, Math.floor(Number(eligibleCount) || 0));
  if (n <= 0) return 0;
  const baseLimit = Math.min(3, Math.max(2, Math.ceil(n / 10) + 1));
  return Math.min(n, baseLimit);
}

export function detectRoleFamily(text: string): RoleFamily {
  const hay = String(text || '');
  for (const row of FAMILY_PATTERNS) {
    if (row.re.test(hay)) return row.family;
  }
  const lower = hay.toLowerCase();
  for (const [family, hints] of Object.entries(SKILL_HINTS) as Array<[RoleFamily, string[]]>) {
    if (hints.some((hint) => lower.includes(hint))) return family;
  }
  return 'unknown';
}

export function familiesCompatible(profileFamily: RoleFamily, listingFamily: RoleFamily): boolean {
  if (profileFamily === 'unknown' || listingFamily === 'unknown') return true;
  if (profileFamily === listingFamily) return true;
  return (ADJACENT[profileFamily] || []).includes(listingFamily);
}

function cleanList(values: unknown, max = 24): string[] {
  const raw = Array.isArray(values) ? values : String(values || '').split(/[,|/]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const item = String(value || '').replace(/\s+/g, ' ').trim();
    if (item.length < 2) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeOpportunityProfile(input: Partial<OpportunityProfile> & {
  skills?: string[] | string;
  profession?: string;
  onboardingRole?: string;
  experience?: string;
}): OpportunityProfile {
  const skills = cleanList(input.skills).filter((skill) => !/^(freelance|general)$/i.test(skill));
  const primaryRole = String(input.primaryRole || input.profession || input.onboardingRole || '').trim();
  const origin: Record<string, EvidenceKind> = { ...(input.fieldOrigin || {}) };
  if (primaryRole && !origin.primaryRole) origin.primaryRole = input.primaryRole ? 'explicit' : 'extracted';
  if (skills.length && !origin.skills) origin.skills = 'explicit';
  if (!primaryRole) origin.primaryRole = 'unknown';
  if (!skills.length) origin.skills = 'unknown';
  return {
    primaryRole,
    secondaryRoles: cleanList(input.secondaryRoles, 8),
    skills,
    experienceLevel: String(input.experienceLevel || '').trim(),
    experienceText: String(input.experienceText || input.experience || '').trim(),
    portfolioUrl: String(input.portfolioUrl || '').trim(),
    preferredIndustries: cleanList(input.preferredIndustries, 8),
    workArrangement: input.workArrangement || 'unspecified',
    locations: cleanList(input.locations, 8),
    employmentTypes: Array.isArray(input.employmentTypes) ? input.employmentTypes : [],
    compensationExpectation: String(input.compensationExpectation || '').trim(),
    languages: cleanList(input.languages, 8),
    excludedRoles: cleanList(input.excludedRoles, 12),
    cvText: String(input.cvText || '').trim(),
    fieldOrigin: origin,
  };
}

export function profileSearchKeywords(profile: OpportunityProfile): string[] {
  const family = detectRoleFamily(`${profile.primaryRole} ${profile.skills.join(' ')} ${profile.cvText.slice(0, 400)}`);
  const adjacentTitles: Record<RoleFamily, string[]> = {
    design: ['graphic designer', 'brand designer', 'visual designer'],
    software: ['software developer', 'full stack developer'],
    marketing: ['digital marketer', 'seo specialist'],
    copywriting: ['copywriter', 'content writer'],
    video: ['video editor'],
    data: ['data analyst'],
    assistant: ['virtual assistant'],
    accounting: ['accountant', 'bookkeeper'],
    sales: ['account executive'],
    support: ['customer support'],
    unknown: [],
  };
  return cleanList([
    profile.primaryRole,
    ...profile.secondaryRoles,
    ...profile.skills.slice(0, 8),
    ...adjacentTitles[family],
  ], 12);
}

function parseAmount(raw: string): number | null {
  const n = Number(String(raw || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function parseCompensation(text: string): CompensationDisclosure {
  const original = String(text || '').replace(/\s+/g, ' ').trim();
  const empty: CompensationDisclosure = {
    disclosed: false,
    ambiguous: false,
    display: COMPENSATION_NOT_DISCLOSED,
    minimum: null,
    maximum: null,
    currency: null,
    unit: null,
    period: null,
    originalText: original,
  };
  if (!original) return empty;

  const currencyMatch = original.match(/([$€£]|USD|EUR|GBP|TRY|TL)\s?/i);
  const currency = currencyMatch
    ? (currencyMatch[1] === 'TL' ? 'TRY' : currencyMatch[1].toUpperCase().replace('USD', '$').replace('EUR', '€').replace('GBP', '£'))
    : null;

  const hourly = original.match(/(?:[$€£]|USD|EUR|GBP|TRY|TL)?\s?(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*(?:[$€£]|USD|EUR|GBP|TRY|TL)?\s?(\d[\d,]*(?:\.\d+)?)\s*(?:\/\s*h(?:ou)?r|per hour|hourly)/i)
    || original.match(/(?:[$€£]|USD|EUR|GBP|TRY|TL)?\s?(\d[\d,]*(?:\.\d+)?)\s*(?:\/\s*h(?:ou)?r|per hour|hourly)/i);
  if (hourly) {
    const min = parseAmount(hourly[1]);
    const max = hourly[2] ? parseAmount(hourly[2]) : min;
    const symbol = currency || '$';
    return {
      disclosed: true,
      ambiguous: false,
      display: max && min && max !== min ? `${symbol}${hourly[1]}–${symbol}${hourly[2]}/hour` : `${symbol}${hourly[1]}/hour`,
      minimum: min,
      maximum: max,
      currency: symbol,
      unit: 'hour',
      period: 'hour',
      originalText: original,
    };
  }

  const periodMatch = original.match(/(?:[$€£]|USD|EUR|GBP|TRY|TL)\s?(\d[\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*(?:[$€£]|USD|EUR|GBP|TRY|TL)?\s?(\d[\d,]*(?:\.\d+)?)\s*(?:\/\s*)?(year|yr|annual|month|mo|week|wk|day|project|fixed)?/i)
    || original.match(/(?:[$€£]|USD|EUR|GBP|TRY|TL)\s?(\d[\d,]*(?:\.\d+)?)\s*(?:\/\s*)?(year|yr|annual|month|mo|week|wk|day|project)/i);
  if (periodMatch) {
    const min = parseAmount(periodMatch[1]);
    const max = periodMatch[2] && !/^(year|yr|annual|month|mo|week|wk|day|project|fixed)$/i.test(periodMatch[2])
      ? parseAmount(periodMatch[2])
      : min;
    const periodRaw = String(periodMatch[3] || periodMatch[2] || '').toLowerCase();
    const period = /year|yr|annual/.test(periodRaw) ? 'year'
      : /month|mo/.test(periodRaw) ? 'month'
        : /week|wk/.test(periodRaw) ? 'week'
          : /day/.test(periodRaw) ? 'day'
            : /project|fixed/.test(periodRaw) ? 'project'
              : null;
    if (!period && /commission/i.test(original)) {
      return {
        disclosed: true,
        ambiguous: false,
        display: original.slice(0, 80),
        minimum: min,
        maximum: max,
        currency,
        unit: 'commission',
        period: 'commission',
        originalText: original,
      };
    }
    if (!period) {
      return { ...empty, ambiguous: true, display: COMPENSATION_AMBIGUOUS, originalText: original };
    }
    const symbol = currency || '$';
    const suffix = period === 'project' ? '/project' : `/${period}`;
    return {
      disclosed: true,
      ambiguous: false,
      display: max && min && max !== min ? `${symbol}${periodMatch[1]}–${symbol}${periodMatch[2] || periodMatch[1]}${suffix}` : `${symbol}${periodMatch[1]}${suffix}`,
      minimum: min,
      maximum: max,
      currency: symbol,
      unit: period,
      period,
      originalText: original,
    };
  }

  if (/\b(?:competitive|doe|depending on experience|negotiable)\b/i.test(original) && !/\d/.test(original)) {
    return { ...empty, ambiguous: true, display: COMPENSATION_AMBIGUOUS, originalText: original };
  }
  if (/(?:[$€£]|USD|EUR|GBP|TRY|TL)\s?\d/i.test(original) || /\d[\d,]*(?:\.\d+)?\s*(?:USD|EUR|GBP|TRY)/i.test(original)) {
    return { ...empty, ambiguous: true, display: COMPENSATION_AMBIGUOUS, originalText: original };
  }
  return empty;
}

export function detectWorkArrangement(text: string): WorkArrangement {
  const hay = String(text || '');
  if (/\b(?:fully\s+remote|100%\s+remote|remote[- ]first|work from home|remote)\b/i.test(hay)) return 'remote';
  if (/\bhybrid\b/i.test(hay)) return 'hybrid';
  if (/\b(?:on[- ]?site|in[- ]office|in[- ]person)\b/i.test(hay)) return 'onsite';
  return 'unspecified';
}

export function detectEmploymentType(text: string): EmploymentKind {
  const hay = String(text || '');
  if (/\bfreelance\b/i.test(hay)) return 'freelance';
  if (/\bcontract(?:or)?\b/i.test(hay)) return 'contract';
  if (/\bpart[- ]time\b/i.test(hay)) return 'part_time';
  if (/\bintern(?:ship)?\b/i.test(hay)) return 'internship';
  if (/\bfull[- ]time\b/i.test(hay)) return 'full_time';
  return 'unspecified';
}

export function isValidOpportunityUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url || '').trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function canonicalOpportunityUrl(url: string): string | null {
  try {
    const parsed = new URL(String(url || '').trim());
    parsed.hash = '';
    parsed.search = '';
    return parsed.toString().replace(/\/$/, '').toLowerCase();
  } catch {
    return null;
  }
}

export function duplicateKey(item: { url?: string; title?: string; company?: string; location?: string; platform?: string }): string {
  const canonical = canonicalOpportunityUrl(String(item.url || ''));
  if (canonical) return `url:${canonical}`;
  return `meta:${String(item.platform || '').toLowerCase()}|${String(item.title || '').toLowerCase().trim()}|${String(item.company || '').toLowerCase().trim()}|${String(item.location || '').toLowerCase().trim()}`;
}

export function dedupeNormalized<T extends { url?: string; title?: string; company?: string; location?: string; platform?: string; description?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = duplicateKey(item);
    if (!key || seen.has(key)) continue;
    const titleCompany = `${String(item.title || '').toLowerCase().trim()}|${String(item.company || '').toLowerCase().trim()}|${String(item.location || '').toLowerCase().trim()}`;
    if (item.company && item.title && seen.has(`tc:${titleCompany}`)) continue;
    seen.add(key);
    if (item.company && item.title) seen.add(`tc:${titleCompany}`);
    out.push(item);
  }
  return out;
}

function skillMentioned(hay: string, skill: string): boolean {
  const token = skill.trim().toLowerCase();
  if (token.length < 2) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(hay);
}

export function evaluateOpportunityRelevance(
  profileInput: Partial<OpportunityProfile>,
  listing: {
    title?: string;
    description?: string;
    skills?: string[];
    location?: string;
    budget?: string;
    url?: string;
  },
): RelevanceResult {
  const profile = normalizeOpportunityProfile(profileInput);
  const title = String(listing.title || '');
  const description = String(listing.description || '');
  const hay = `${title}\n${description}`;
  const listingFamily = detectRoleFamily(`${title} ${description.slice(0, 500)}`);
  const profileFamily = detectRoleFamily(`${profile.primaryRole} ${profile.secondaryRoles.join(' ')} ${profile.skills.join(' ')} ${profile.cvText.slice(0, 600)}`);
  const listingSkills = cleanList([...(listing.skills || []), ...profile.skills.filter((skill) => skillMentioned(hay, skill))]);
  const matchedSkills = profile.skills.filter((skill) => skillMentioned(hay, skill));
  const missingRequirements = listingSkills.filter((skill) => !profile.skills.some((owned) => owned.toLowerCase() === skill.toLowerCase()) && skillMentioned(hay, skill)).slice(0, 8);
  const whyMatched: string[] = [];
  const blockers: string[] = [];

  if (!isValidOpportunityUrl(String(listing.url || 'https://example.invalid')) && listing.url) {
    return {
      eligible: false,
      exclusionReason: 'invalid_url',
      fitBand: 'low',
      matchScore: null,
      matchedSkills,
      missingRequirements,
      blockers: ['The listing URL is not a usable public link.'],
      whyMatched: [],
      gapExplanation: 'This listing cannot be opened at a valid source URL.',
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence: [],
    };
  }

  for (const excluded of profile.excludedRoles) {
    if (excluded && new RegExp(`\\b${excluded.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(title)) {
      return {
        eligible: false,
        exclusionReason: 'excluded_role',
        fitBand: 'low',
        matchScore: null,
        matchedSkills,
        missingRequirements,
        blockers: [`You excluded roles matching “${excluded}”.`],
        whyMatched: [],
        gapExplanation: 'This listing matches a role you asked Sovereign to exclude.',
        roleFamily: profileFamily,
        listingFamily,
        requirementEvidence: [],
      };
    }
  }

  const arrangement = detectWorkArrangement(hay);
  if (profile.workArrangement !== 'unspecified' && arrangement !== 'unspecified' && arrangement !== profile.workArrangement) {
    return {
      eligible: false,
      exclusionReason: 'work_arrangement',
      fitBand: 'low',
      matchScore: null,
      matchedSkills,
      missingRequirements,
      blockers: [`This listing is ${arrangement}; your preference is ${profile.workArrangement}.`],
      whyMatched: [],
      gapExplanation: 'The work arrangement does not match your explicit preference.',
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence: [],
    };
  }

  const employment = detectEmploymentType(hay);
  if (profile.employmentTypes.length && employment !== 'unspecified' && !profile.employmentTypes.includes(employment)) {
    return {
      eligible: false,
      exclusionReason: 'employment_type',
      fitBand: 'low',
      matchScore: null,
      matchedSkills,
      missingRequirements,
      blockers: [`This listing looks like ${employment.replace('_', ' ')}; that is outside your selected employment types.`],
      whyMatched: [],
      gapExplanation: 'The employment type does not match your explicit preference.',
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence: [],
    };
  }

  if (profile.locations.length && listing.location) {
    const loc = String(listing.location).toLowerCase();
    const remoteOk = arrangement === 'remote' || /remote|worldwide|anywhere/i.test(loc);
    const locationOk = remoteOk || profile.locations.some((item) => loc.includes(item.toLowerCase()));
    if (!locationOk) {
      return {
        eligible: false,
        exclusionReason: 'location',
        fitBand: 'low',
        matchScore: null,
        matchedSkills,
        missingRequirements,
        blockers: [`The listing location (${listing.location}) is outside your selected locations.`],
        whyMatched: [],
        gapExplanation: 'The location restriction does not match your explicit preference.',
        roleFamily: profileFamily,
        listingFamily,
        requirementEvidence: [],
      };
    }
  }

  if (profileFamily !== 'unknown' && listingFamily !== 'unknown' && !familiesCompatible(profileFamily, listingFamily)) {
    return {
      eligible: false,
      exclusionReason: 'unrelated_role',
      fitBand: 'low',
      matchScore: null,
      matchedSkills,
      missingRequirements,
      blockers: [`This listing is in a different role family (${listingFamily}) from your profile (${profileFamily}).`],
      whyMatched: [],
      gapExplanation: 'Unrelated roles are excluded even if a few generic words overlap.',
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence: [],
    };
  }

  if (!profile.primaryRole && profile.skills.length < 2 && !profile.cvText) {
    return {
      eligible: true,
      exclusionReason: null,
      fitBand: 'insufficient',
      matchScore: null,
      matchedSkills,
      missingRequirements,
      blockers: [],
      whyMatched: ['Add a role or at least two skills so Sovereign can explain fit from your actual profile.'],
      gapExplanation: INSUFFICIENT_INFORMATION,
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence: [],
    };
  }

  const requirementEvidence = [
    ...matchedSkills.slice(0, 6).map((requirement) => ({ requirement, status: 'supported' as const })),
    ...missingRequirements.slice(0, 6).map((requirement) => ({
      requirement,
      status: (profile.cvText && skillMentioned(profile.cvText, requirement) ? 'partial' : 'not_found') as 'partial' | 'not_found',
    })),
  ];
  if (matchedSkills.length) {
    whyMatched.push(`Supported by your profile: ${matchedSkills.slice(0, 4).join(', ')}.`);
  } else {
    whyMatched.push('No listed skill is explicitly documented in your current profile. Missing profile evidence is not proof that you lack the skill.');
  }
  const partial = requirementEvidence.filter((row) => row.status === 'partial').map((row) => row.requirement);
  if (partial.length) {
    whyMatched.push(`Partially supported from your CV text, but not listed as a profile skill: ${partial.slice(0, 3).join(', ')}.`);
  }
  const notFound = requirementEvidence.filter((row) => row.status === 'not_found').map((row) => row.requirement);
  if (notFound.length) {
    whyMatched.push(`Not found in the available profile evidence: ${notFound.slice(0, 3).join(', ')}.`);
  }
  if (profile.primaryRole && new RegExp(profile.primaryRole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(title)) {
    whyMatched.push(`The job title aligns with your documented role (${profile.primaryRole}).`);
  } else if (familiesCompatible(profileFamily, listingFamily) && listingFamily !== 'unknown') {
    whyMatched.push(`The listing is in a related role family (${listingFamily}) supported by your profile.`);
  }
  if (profile.workArrangement !== 'unspecified' && (arrangement === profile.workArrangement || arrangement === 'unspecified')) {
    whyMatched.push(`The work arrangement is compatible with your preference (${profile.workArrangement}).`);
  }
  if (profile.languages.length) {
    const mentioned = profile.languages.filter((language) => new RegExp(`\\b${language.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay));
    if (mentioned.length) {
      whyMatched.push(`The listing mentions a language already saved on your profile: ${mentioned.slice(0, 3).join(', ')}.`);
    }
  }
  if (profile.compensationExpectation) {
    const disclosed = parseCompensation(`${hay} ${listing.budget || ''}`);
    if (disclosed.disclosed) {
      whyMatched.push(`Compensation is disclosed as ${disclosed.display}. Your saved expectation is ${profile.compensationExpectation}. Sovereign does not treat this as a hiring guarantee.`);
    } else {
      whyMatched.push('You saved a compensation expectation, and this listing does not disclose pay. Missing pay is not treated as a mismatch.');
    }
  }
  if (missingRequirements.length) {
    whyMatched.push(`The listing also asks for ${missingRequirements.slice(0, 3).join(', ')}, which ${missingRequirements.length === 1 ? 'is' : 'are'} not documented in your current profile.`);
  }
  if (/portfolio/i.test(hay) && !profile.portfolioUrl) {
    blockers.push('The employer asks for portfolio evidence, and your profile has no portfolio URL.');
  }

  const skillRatio = profile.skills.length ? matchedSkills.length / Math.min(profile.skills.length, 8) : 0;
  const familyBoost = listingFamily !== 'unknown' && listingFamily === profileFamily ? 0.35 : listingFamily !== 'unknown' ? 0.15 : 0;
  const raw = Math.round(Math.min(100, (skillRatio * 65) + (familyBoost * 100) + (profile.primaryRole && title.toLowerCase().includes(profile.primaryRole.toLowerCase()) ? 15 : 0)));
  const fitBand: FitBand = raw >= 70 ? 'strong' : raw >= 40 ? 'partial' : 'low';

  if (fitBand === 'low' && matchedSkills.length === 0 && listingFamily !== profileFamily) {
    return {
      eligible: false,
      exclusionReason: 'low_relevance',
      fitBand,
      matchScore: raw,
      matchedSkills,
      missingRequirements,
      blockers,
      whyMatched,
      gapExplanation: 'This listing does not show enough overlap with your documented role or skills.',
      roleFamily: profileFamily,
      listingFamily,
      requirementEvidence,
    };
  }

  return {
    eligible: true,
    exclusionReason: null,
    fitBand,
    matchScore: raw,
    matchedSkills,
    missingRequirements,
    blockers,
    whyMatched,
    gapExplanation: missingRequirements.length || blockers.length
      ? `Gaps: ${[...missingRequirements.slice(0, 4), ...blockers].join(' ')}`
      : 'No major documented gap was found against the listing text that was available.',
    roleFamily: profileFamily,
    listingFamily,
    requirementEvidence,
  };
}

export function classifySearchOutcome(input: {
  searchFailed?: boolean;
  sources?: Record<string, SourceHealth>;
  eligibleCount: number;
  stale?: boolean;
}): SearchOutcome {
  if (input.searchFailed) return 'SEARCH_FAILED';
  const sources = Object.values(input.sources || {});
  const failed = sources.filter((row) => row && row.ok === false);
  const succeeded = sources.filter((row) => row && row.ok !== false);
  if (input.stale && input.eligibleCount > 0) return 'STALE_RESULTS';
  if (!sources.length && input.eligibleCount === 0) return 'NO_RESULTS';
  if (failed.length && !succeeded.length && input.eligibleCount === 0) return 'SOURCE_UNAVAILABLE';
  if (failed.length && succeeded.length) return input.eligibleCount ? 'PARTIAL_RESULTS' : 'PARTIAL_RESULTS';
  if (input.eligibleCount === 0) return 'NO_RESULTS';
  return 'OK';
}

export function searchOutcomeMessage(outcome: SearchOutcome): string {
  if (outcome === 'NO_RESULTS') return NO_RESULTS_MESSAGE;
  if (outcome === 'SOURCE_UNAVAILABLE') return SOURCE_UNAVAILABLE_MESSAGE;
  if (outcome === 'SEARCH_FAILED') return SEARCH_FAILED_MESSAGE;
  if (outcome === 'PARTIAL_RESULTS') return PARTIAL_RESULTS_MESSAGE;
  if (outcome === 'STALE_RESULTS') return STALE_RESULTS_MESSAGE;
  return '';
}

export function applyFreeVisibility<T>(items: T[], fullAccess: boolean): { visible: T[]; eligibleCount: number; visibleLimit: number } {
  const eligibleCount = items.length;
  const visibleLimit = fullAccess ? eligibleCount : freeVisibleLimit(eligibleCount);
  return { visible: items.slice(0, visibleLimit), eligibleCount, visibleLimit };
}

export function nextVerificationDelayMs(priority: 'high' | 'normal' | 'low'): number {
  if (priority === 'high') return 6 * 60 * 60 * 1000;
  if (priority === 'low') return 72 * 60 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

export function listingStatusFromVerification(input: {
  httpStatus?: number | null;
  failed?: boolean;
  closedHint?: boolean;
  openHint?: boolean;
}): ListingStatus {
  if (input.failed) return 'source_error';
  if (input.httpStatus === 404 || input.httpStatus === 410) return 'unknown';
  if (input.closedHint) return 'closed';
  if (input.openHint && input.httpStatus && input.httpStatus >= 200 && input.httpStatus < 300) return 'verified_open';
  if (input.httpStatus && input.httpStatus >= 200 && input.httpStatus < 300) return 'possibly_open';
  return 'unknown';
}

/** A successful feed or search fetch does not verify that each listing is still active. */
export function listingStatusFromFeedFetch(): ListingStatus {
  return 'unknown';
}

export function displayListingStatus(status: ListingStatus | string | null | undefined): ListingStatus {
  const key = String(status || 'unknown');
  if (key === 'active') return 'possibly_open';
  if (key === 'verification_failed') return 'source_error';
  if (key === 'expired') return 'stale';
  if ((LISTING_STATUS_MESSAGES as Record<string, string>)[key]) return key as ListingStatus;
  return 'unknown';
}

export function listingStatusMessage(status: ListingStatus | string | null | undefined): string {
  const key = String(status || 'unknown') as ListingStatus;
  return LISTING_STATUS_MESSAGES[key] || LISTING_STATUS_MESSAGES.unknown;
}

export function visibilitySummary(input: {
  eligibleCount: number;
  visibleLimit: number;
  fullAccess: boolean;
}): string {
  const found = Math.max(0, Math.floor(Number(input.eligibleCount) || 0));
  const visible = Math.max(0, Math.floor(Number(input.visibleLimit) || 0));
  if (found === 0) return "We couldn't find opportunities that meet your current criteria.";
  if (input.fullAccess || visible >= found) {
    return `We found ${found} matching opportunit${found === 1 ? 'y' : 'ies'}. All of them are shown.`;
  }
  return `We found ${found} matching opportunit${found === 1 ? 'y' : 'ies'}. Your current plan shows ${visible}. Additional matching results stay hidden until you use a plan with full Apply Queue access. This is a visibility limit, not a claim that the hidden listings were verified as still open.`;
}
