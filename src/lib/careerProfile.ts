/**
 * Career Profile MVP built from existing profile columns plus optional
 * device-only preferences. Fields that cannot be persisted without a
 * migration stay local and are labeled as such.
 */

export interface CareerProfileSource {
  full_name?: string | null;
  profession?: string | null;
  bio?: string | null;
  skills?: string[] | null;
  experience?: string | null;
  hourly_rate?: number | null;
  hourly_rate_target?: number | null;
  portfolio_projects?: unknown;
  work_mode?: string | null;
  primary_goal?: string | null;
  onboarding_role?: string | null;
  onboarding_goal?: string | null;
  user_segment?: string | null;
  profession_cluster?: string | null;
  tech_stack?: string[] | string | null;
  availability?: string | null;
}

export interface LocalCareerPreferences {
  targetTitles: string[];
  preferredIndustries: string[];
  employmentTypes: string[];
  locationPreference: string;
  salaryExpectation: string;
  freelanceSpecialties: string[];
  projectPreferences: string;
  targetRoles: string[];
  skillsToDevelop: string[];
  careerDirection: string;
}

export interface CareerProfileView {
  fullName: string;
  headline: string;
  bio: string;
  skills: string[];
  experience: string;
  hourlyRate: number | null;
  workMode: string;
  goal: string;
  portfolioCount: number;
  localPreferences: LocalCareerPreferences;
  persistedFields: string[];
  localOnlyFields: string[];
  futureDatabaseFields: string[];
  completeness: {
    filled: number;
    total: number;
    label: string;
  };
}

const LOCAL_PREFIX = 'sovereign_career_prefs_';

export const EMPTY_LOCAL_PREFERENCES: LocalCareerPreferences = {
  targetTitles: [],
  preferredIndustries: [],
  employmentTypes: [],
  locationPreference: '',
  salaryExpectation: '',
  freelanceSpecialties: [],
  projectPreferences: '',
  targetRoles: [],
  skillsToDevelop: [],
  careerDirection: '',
};

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  return String(value || '')
    .split(/[,|\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function careerPreferenceKey(userId: string | null | undefined): string {
  return `${LOCAL_PREFIX}${String(userId || 'guest')}`;
}

export function readLocalCareerPreferences(userId: string | null | undefined): LocalCareerPreferences {
  try {
    const raw = localStorage.getItem(careerPreferenceKey(userId));
    if (!raw) return { ...EMPTY_LOCAL_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<LocalCareerPreferences>;
    return {
      ...EMPTY_LOCAL_PREFERENCES,
      ...parsed,
      targetTitles: asList(parsed.targetTitles),
      preferredIndustries: asList(parsed.preferredIndustries),
      employmentTypes: asList(parsed.employmentTypes),
      freelanceSpecialties: asList(parsed.freelanceSpecialties),
      targetRoles: asList(parsed.targetRoles),
      skillsToDevelop: asList(parsed.skillsToDevelop),
    };
  } catch {
    return { ...EMPTY_LOCAL_PREFERENCES };
  }
}

export function writeLocalCareerPreferences(userId: string | null | undefined, prefs: LocalCareerPreferences): boolean {
  try {
    localStorage.setItem(careerPreferenceKey(userId), JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export function buildCareerProfile(
  source: CareerProfileSource | null | undefined,
  localPreferences: LocalCareerPreferences = EMPTY_LOCAL_PREFERENCES,
): CareerProfileView {
  const skills = asList(source?.skills);
  const headline = String(source?.profession || source?.onboarding_role || source?.profession_cluster || '').trim();
  const goal = String(source?.primary_goal || source?.onboarding_goal || '').trim();
  const portfolio = Array.isArray(source?.portfolio_projects) ? source.portfolio_projects : [];
  const fields = [
    String(source?.full_name || '').trim(),
    headline,
    String(source?.bio || '').trim(),
    skills.join(','),
    String(source?.experience || '').trim(),
    String(source?.work_mode || '').trim(),
    goal,
  ];
  const filled = fields.filter(Boolean).length;
  return {
    fullName: String(source?.full_name || '').trim(),
    headline,
    bio: String(source?.bio || '').trim(),
    skills,
    experience: String(source?.experience || '').trim(),
    hourlyRate: Number.isFinite(Number(source?.hourly_rate)) ? Number(source?.hourly_rate) : null,
    workMode: String(source?.work_mode || '').trim(),
    goal,
    portfolioCount: portfolio.length,
    localPreferences,
    persistedFields: [
      'full_name',
      'profession',
      'bio',
      'skills',
      'experience',
      'hourly_rate',
      'hourly_rate_target',
      'portfolio_projects',
      'work_mode',
      'primary_goal',
      'onboarding_role',
      'onboarding_goal',
      'tech_stack',
      'availability',
    ],
    localOnlyFields: [
      'targetTitles',
      'preferredIndustries',
      'employmentTypes',
      'locationPreference',
      'salaryExpectation',
      'freelanceSpecialties',
      'projectPreferences',
      'targetRoles',
      'skillsToDevelop',
      'careerDirection',
    ],
    futureDatabaseFields: [
      'structured_employment_history',
      'education',
      'languages',
      'certifications',
      'excluded_roles',
      'career_change_timeline',
    ],
    completeness: {
      filled,
      total: fields.length,
      label: filled === 0
        ? 'Profile is empty. You can still use CV, matching, and opportunity tools.'
        : filled < fields.length
          ? `Profile is partial (${filled}/${fields.length}). Incomplete profiles remain usable.`
          : 'Core profile fields are filled.',
    },
  };
}

export function explicitPreferenceOverrides<T>(explicit: T | null | undefined, inferred: T): T {
  if (explicit === null || explicit === undefined) return inferred;
  if (typeof explicit === 'string' && !explicit.trim()) return inferred;
  if (Array.isArray(explicit) && explicit.length === 0) return inferred;
  return explicit;
}
