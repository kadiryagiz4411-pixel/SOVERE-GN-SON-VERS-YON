export interface MatchProfile {
  skills: string[];
  experience?: string;
  profession?: string;
  hourlyRate?: number | null;
}

/** Accept 45, 45.5 and 45,5. Other punctuation is ignored. */
export function parseHourlyRate(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const parsed = Number(String(value ?? '').trim().replace(',', '.').replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export type MatchDepth = 'basic' | 'deep';

export interface MatchResult {
  complete: boolean;
  matchScore: number;
  acceptanceScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  requiredSkills: string[];
  message?: string;
  narrative?: string;
  domainFit?: number;
  clientFit?: number;
}

export const DEFAULT_PROFILE_TAGS = ['Freelance', 'General'];

export const ONBOARDING_REQUIRED_MESSAGE =
  'Complete onboarding with at least two skills before Sovereign can calculate a match estimate.';

const SKILL_CATALOG = [
  'react', 'next.js', 'nextjs', 'vue', 'nuxt', 'angular', 'svelte',
  'node', 'nodejs', 'express', 'nest', 'python', 'django', 'flask', 'fastapi',
  'typescript', 'javascript', 'html', 'css', 'tailwind', 'sass',
  'supabase', 'firebase', 'postgresql', 'postgres', 'mysql', 'mongodb', 'redis',
  'aws', 'gcp', 'azure', 'vercel', 'docker', 'kubernetes',
  'graphql', 'rest', 'api', 'openai', 'ai', 'llm', 'langchain',
  'react native', 'flutter', 'swift', 'kotlin', 'android', 'ios',
  'figma', 'ui', 'ux', 'wordpress', 'shopify', 'webflow',
  'php', 'laravel', 'ruby', 'rails', 'go', 'rust', 'java', 'spring',
  'seo', 'copywriting', 'content', 'marketing', 'sales',
  'full-stack', 'fullstack', 'frontend', 'backend', 'devops',
];

export function normalizeSkillList(values: Array<string | null | undefined> | string | null | undefined): string[] {
  const raw = Array.isArray(values)
    ? values
    : String(values || '').split(/[,|/]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    const skill = String(value || '').trim().replace(/\s+/g, ' ');
    if (skill.length < 2) continue;
    const key = skill.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(skill);
  }
  return out.slice(0, 24);
}

/** Skills the person actually listed. Default tags are never treated as profile skills. */
export function listedProfileSkills(profile?: MatchProfile | null): string[] {
  return normalizeSkillList([
    ...(profile?.skills || []),
    profile?.profession || '',
  ]);
}

/** Use saved skills when there are at least two. Otherwise keep a search fallback for job queries only. */
export function skillsForMatching(profile?: MatchProfile | null): string[] {
  const listed = listedProfileSkills(profile);
  if (listed.length >= 2) return listed;
  return normalizeSkillList([...listed, ...DEFAULT_PROFILE_TAGS]);
}

export function isOnboardingComplete(profile?: MatchProfile | null): boolean {
  return listedProfileSkills(profile).length >= 2;
}

export function matchBand(score: number): string {
  if (score >= 80) return 'Very Strong Fit';
  if (score >= 60) return 'Strong Fit';
  if (score >= 40) return 'Partial Fit';
  return 'Low Fit';
}

const AMBIGUOUS_CATALOG: Record<string, RegExp> = {
  go: /\b(?:golang|go\s+(?:developer|engineer|programmer|lang)|(?:developer|engineer|programmer)\s+in\s+go)\b/i,
  rest: /\brest(?:ful\s+api|\s+api)\b/i,
  content: /\bcontent\s+(?:writing|writer|marketing|strategist|strategy|creator)\b/i,
};

export function extractRequiredSkills(jobText: string, listedSkills: string[] = []): string[] {
  const hay = `${jobText} ${listedSkills.join(' ')}`.toLowerCase();
  const found = SKILL_CATALOG.filter((skill) => {
    if (AMBIGUOUS_CATALOG[skill]) return AMBIGUOUS_CATALOG[skill].test(hay);
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(hay);
  });
  return [...new Set([...normalizeSkillList(listedSkills).map((s) => s.toLowerCase()), ...found])];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DOCUMENT_STOP = new Set([
  'about', 'able', 'also', 'and', 'are', 'been', 'based', 'being', 'both', 'but',
  'can', 'could', 'does', 'doing', 'done', 'each', 'from', 'have', 'having',
  'here', 'into', 'just', 'like', 'looking', 'made', 'make', 'more', 'most',
  'must', 'need', 'needs', 'only', 'other', 'our', 'over', 'please', 'plus',
  'required', 'requirement', 'requirements', 'role', 'seek', 'seeking', 'should',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'these',
  'they', 'this', 'those', 'using', 'very', 'want', 'well', 'were', 'what',
  'when', 'where', 'which', 'while', 'will', 'with', 'work', 'working', 'would',
  'years', 'year', 'your', 'you', 'for', 'the',
  'experience', 'experienced', 'skill', 'skills', 'including', 'ability',
  'knowledge', 'strong', 'team', 'teams',
]);

function termPresent(hay: string, term: string): boolean {
  if (textContainsSkill(hay, term)) return true;
  if (term.includes('-')) {
    const head = term.split('-')[0];
    if (head.length >= 4 && textContainsSkill(hay, head)) return true;
  }
  if (term.endsWith('s') && term.length >= 5 && textContainsSkill(hay, term.slice(0, -1))) return true;
  if (!term.endsWith('s') && term.length >= 4 && textContainsSkill(hay, `${term}s`)) return true;
  return false;
}

/** Content terms from a brief or draft. Filler words are ignored so overlap is about the work, not glue text. */
export function distinctiveDocumentTerms(text: string): string[] {
  const catalog = extractRequiredSkills(text);
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#.\s-]/gu, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^-+|-+$/g, '').replace(/\.+$/g, ''))
    .filter((token) => token.length >= 4 && !DOCUMENT_STOP.has(token) && !/^\d+$/.test(token));
  return [...new Set([...catalog, ...tokens])].slice(0, 36);
}

/** Compare a draft with a brief by shared content terms. Advisory document overlap only. */
export function compareDocumentTerms(jobText: string, documentText: string): {
  score: number;
  matched: string[];
  missing: string[];
  required: string[];
} {
  const required = distinctiveDocumentTerms(jobText);
  const document = String(documentText || '').trim();
  if (!required.length || document.length < 20) {
    return { score: 0, matched: [], missing: required, required };
  }
  const matched = required.filter((term) => termPresent(document, term));
  const missing = required.filter((term) => !matched.includes(term));
  const score = Math.max(0, Math.min(99, Math.round((matched.length / required.length) * 100)));
  return { score, matched, missing, required };
}

/** Whole-skill match. Short names such as "ui", "go" and "ai" must not hit unrelated words. */
export function textContainsSkill(hay: string, skill: string): boolean {
  const needle = String(skill || '').toLowerCase().trim();
  if (needle.length < 2) return false;
  const text = String(hay || '').toLowerCase();
  const boundary = `(?:^|[^a-z0-9+#.])${escapeRegExp(needle)}(?:$|[^a-z0-9+#])`;
  if (new RegExp(boundary, 'i').test(text)) return true;
  const compact = needle.replace(/[\s.]+/g, '');
  if (compact.length >= 4 && compact !== needle) {
    const compactHay = text.replace(/[\s.]+/g, '');
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(compact)}(?:$|[^a-z0-9])`, 'i').test(compactHay);
  }
  return false;
}

function skillHitsJob(skill: string, hay: string): boolean {
  return textContainsSkill(hay, skill);
}

function skillsOverlap(left: string, right: string): boolean {
  const a = left.toLowerCase().trim();
  const b = right.toLowerCase().trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const compactA = a.replace(/[\s.]+/g, '');
  const compactB = b.replace(/[\s.]+/g, '');
  return compactA.length >= 4 && compactA === compactB;
}

export function buildMatchNarrative(result: MatchResult, jobTitle = ''): string {
  if (!result.complete) return result.message || ONBOARDING_REQUIRED_MESSAGE;
  const matched = result.matchedSkills.slice(0, 3);
  const missing = result.missingSkills[0];
  const role = String(jobTitle || 'this brief').replace(/\s+/g, ' ').trim().slice(0, 72);
  const overlap = matched.length ? matched.join(' & ') : 'the skills you listed';
  const fit = result.matchScore >= 80
    ? 'high overlap'
    : result.matchScore >= 60
      ? 'solid overlap'
      : result.matchScore >= 40
        ? 'partial overlap'
        : 'thin overlap';
  let line = `${result.matchScore}% fit — ${fit} on ${overlap}`;
  if (missing) line += `; the brief also asks for ${missing}`;
  line += `. Advisory fit estimate ${result.acceptanceScore}%. This is not a probability of acceptance`;
  if (missing) line += `. Cover ${missing} only with a real example from your background`;
  if (role) line += ` for ${role}`;
  return `${line}.`;
}

export function scoreOpportunity(
  profile: MatchProfile | null | undefined,
  jobTitle: string,
  jobText: string,
  budget = '',
  listedSkills: string[] = [],
  options?: { depth?: MatchDepth; clientHistory?: string; documentComparison?: boolean; documentText?: string },
): MatchResult {
  if (options?.documentComparison && String(options.documentText || '').trim()) {
    const overlap = compareDocumentTerms(`${jobTitle}\n${jobText}`, String(options.documentText));
    const result: MatchResult = {
      complete: true,
      matchScore: overlap.score,
      acceptanceScore: overlap.score,
      matchedSkills: overlap.matched.slice(0, 8),
      missingSkills: overlap.missing.slice(0, 8),
      requiredSkills: overlap.required.slice(0, 12),
    };
    result.narrative = buildMatchNarrative(result, jobTitle);
    return result;
  }

  const userSkills = listedProfileSkills(profile);
  if (!options?.documentComparison && userSkills.length < 2) {
    return {
      complete: false,
      matchScore: 0,
      acceptanceScore: 0,
      matchedSkills: [],
      missingSkills: [],
      requiredSkills: [],
      message: ONBOARDING_REQUIRED_MESSAGE,
      narrative: ONBOARDING_REQUIRED_MESSAGE,
    };
  }

  const hay = `${jobTitle}\n${jobText}\n${budget}`.toLowerCase();
  const clientHay = String(options?.clientHistory || '').toLowerCase();
  const requiredSkills = extractRequiredSkills(hay, listedSkills);
  const matchedSkills = userSkills.filter((skill) => skillHitsJob(skill, hay));
  const requiredSet = new Set(requiredSkills);
  const missingSkills = requiredSkills.filter((skill) =>
    !matchedSkills.some((user) => skillsOverlap(user, skill)),
  );
  const denominator = Math.max(requiredSet.size || userSkills.length, 1);
  const skillScore = Math.max(0, Math.min(99, Math.round((matchedSkills.length / denominator) * 100)));

  const domainWords = ['frontend', 'backend', 'full-stack', 'fullstack', 'mobile', 'devops', 'data', 'design', 'marketing'];
  const domainHits = domainWords.filter((word) => textContainsSkill(hay, word) && userSkills.some((skill) => skillsOverlap(skill, word) || textContainsSkill(skill, word)));
  const domainAsked = domainWords.filter((word) => textContainsSkill(hay, word));
  const domainFit = domainAsked.length
    ? Math.round((domainHits.length / domainAsked.length) * 100)
    : skillScore;

  const exp = String(profile?.experience || '').toLowerCase();
  let expFit = skillScore;
  if (exp) {
    if (/senior|lead|staff|principal/.test(exp) && /junior|intern|entry/.test(hay)) expFit = 42;
    else if (/junior|entry/.test(exp) && /senior|lead|architect/.test(hay)) expFit = 48;
    else if (/senior|lead|staff|principal/.test(exp) && /senior|lead|architect/.test(hay)) expFit = 88;
    else if (/mid/.test(exp)) expFit = 72;
  }

  let clientFit = skillScore;
  if (clientHay) {
    if (/payment verified|verified payment|100% hire|hire rate/.test(clientHay)) clientFit = 78;
    if (/no hires|payment method not verified|low hire/.test(clientHay)) clientFit = 40;
  }

  const depth = options?.depth === 'deep' ? 'deep' : 'basic';
  let matchScore = skillScore;
  if (depth === 'deep') {
    matchScore = Math.max(0, Math.min(99, Math.round(
      skillScore * 0.55 + domainFit * 0.2 + expFit * 0.15 + clientFit * 0.1,
    )));
  }
  matchScore = Math.max(0, Math.min(99, matchScore));

  let acceptanceScore = matchScore;
  const userRate = parseHourlyRate(profile?.hourlyRate);
  const jobPay = Number((budget.match(/(\d+(?:\.\d+)?)/) || [])[1] || 0);
  if (Number.isFinite(userRate) && userRate > 0 && jobPay > 0 && jobPay < userRate * 0.7) {
    acceptanceScore -= 12;
  }
  if (/senior|lead|staff|principal/.test(exp) && /junior|intern|entry/.test(hay)) acceptanceScore -= 10;
  if (/junior|entry/.test(exp) && /senior|lead|architect/.test(hay)) acceptanceScore -= 8;
  acceptanceScore = Math.max(0, Math.min(99, acceptanceScore));

  const result: MatchResult = {
    complete: true,
    matchScore,
    acceptanceScore,
    matchedSkills,
    missingSkills: missingSkills.slice(0, 8),
    requiredSkills: requiredSkills.slice(0, 12),
    domainFit,
    clientFit,
  };
  result.narrative = buildMatchNarrative(result, jobTitle);
  return result;
}
