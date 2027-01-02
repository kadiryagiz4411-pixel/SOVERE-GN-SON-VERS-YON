/**
 * Career Profile built from existing profile columns plus structured
 * preferences stored in the existing `career_roadmap` JSON document.
 * Device storage is only a cache or a fallback when the profile write fails.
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
  career_roadmap?: unknown;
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
  education: string;
  languages: string[];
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
  education: '',
  languages: [],
};

export const CAREER_PREFERENCES_KEY = 'sovereignCareerPreferences';
export const OPPORTUNITY_ACTIVITY_KEY = 'sovereignOpportunityActivity';
export const ALERT_PREFERENCES_KEY = 'sovereignAlertPreferences';

export interface OpportunityActivityRecord {
  dismissed: string[];
  reported: string[];
  viewed: string[];
}

export interface AlertPreferences {
  followUpReminders: boolean;
  savedListingUpdates: boolean;
  relevantOpportunities: boolean;
}

export const DEFAULT_ALERT_PREFERENCES: AlertPreferences = {
  followUpReminders: true,
  savedListingUpdates: true,
  relevantOpportunities: false,
};

export function asRoadmapObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (raw == null) return {};
  return { roadmap: raw };
}

export function normalizeCareerPreferences(parsed: Partial<LocalCareerPreferences> | null | undefined): LocalCareerPreferences {
  const source = parsed || {};
  return {
    ...EMPTY_LOCAL_PREFERENCES,
    ...source,
    targetTitles: asList(source.targetTitles),
    preferredIndustries: asList(source.preferredIndustries),
    employmentTypes: asList(source.employmentTypes),
    freelanceSpecialties: asList(source.freelanceSpecialties),
    targetRoles: asList(source.targetRoles),
    skillsToDevelop: asList(source.skillsToDevelop),
    languages: asList(source.languages),
    locationPreference: String(source.locationPreference || ''),
    salaryExpectation: String(source.salaryExpectation || ''),
    projectPreferences: String(source.projectPreferences || ''),
    careerDirection: String(source.careerDirection || ''),
    education: String(source.education || ''),
  };
}

export function readCareerPreferencesFromRoadmap(raw: unknown): LocalCareerPreferences | null {
  const roadmap = asRoadmapObject(raw);
  const stored = roadmap[CAREER_PREFERENCES_KEY];
  if (!stored || typeof stored !== 'object') return null;
  return normalizeCareerPreferences(stored as Partial<LocalCareerPreferences>);
}

export function mergeCareerPreferencesIntoRoadmap(raw: unknown, prefs: LocalCareerPreferences): Record<string, unknown> {
  return {
    ...asRoadmapObject(raw),
    [CAREER_PREFERENCES_KEY]: normalizeCareerPreferences(prefs),
  };
}

export function mergeRoadmapPayload(raw: unknown, roadmapPayload: unknown): Record<string, unknown> {
  const current = asRoadmapObject(raw);
  const next = asRoadmapObject(roadmapPayload);
  return {
    ...current,
    ...next,
    [CAREER_PREFERENCES_KEY]: current[CAREER_PREFERENCES_KEY] ?? next[CAREER_PREFERENCES_KEY],
    [OPPORTUNITY_ACTIVITY_KEY]: current[OPPORTUNITY_ACTIVITY_KEY] ?? next[OPPORTUNITY_ACTIVITY_KEY],
    [ALERT_PREFERENCES_KEY]: current[ALERT_PREFERENCES_KEY] ?? next[ALERT_PREFERENCES_KEY],
  };
}

export function resolveCareerPreferences(
  source: { career_roadmap?: unknown } | null | undefined,
  userId: string | null | undefined,
): { preferences: LocalCareerPreferences; persistence: 'profile' | 'device' } {
  const fromProfile = readCareerPreferencesFromRoadmap(source?.career_roadmap);
  if (fromProfile) return { preferences: fromProfile, persistence: 'profile' };
  return { preferences: readLocalCareerPreferences(userId), persistence: 'device' };
}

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
    return normalizeCareerPreferences(parsed);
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
      'career_roadmap.sovereignCareerPreferences',
    ],
    localOnlyFields: [],
    futureDatabaseFields: [
      'structured_employment_history',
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

export function readOpportunityActivityFromRoadmap(raw: unknown): OpportunityActivityRecord | null {
  const stored = asRoadmapObject(raw)[OPPORTUNITY_ACTIVITY_KEY];
  if (!stored || typeof stored !== 'object') return null;
  const row = stored as Partial<OpportunityActivityRecord>;
  return {
    dismissed: asList(row.dismissed),
    reported: asList(row.reported),
    viewed: asList(row.viewed),
  };
}

export function mergeOpportunityActivityIntoRoadmap(raw: unknown, activity: OpportunityActivityRecord): Record<string, unknown> {
  return {
    ...asRoadmapObject(raw),
    [OPPORTUNITY_ACTIVITY_KEY]: {
      dismissed: asList(activity.dismissed).slice(0, 200),
      reported: asList(activity.reported).slice(0, 200),
      viewed: asList(activity.viewed).slice(0, 40),
    },
  };
}

export function readAlertPreferencesFromRoadmap(raw: unknown): AlertPreferences {
  const stored = asRoadmapObject(raw)[ALERT_PREFERENCES_KEY];
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_ALERT_PREFERENCES };
  const row = stored as Partial<AlertPreferences>;
  return {
    followUpReminders: row.followUpReminders !== false,
    savedListingUpdates: row.savedListingUpdates !== false,
    relevantOpportunities: row.relevantOpportunities === true,
  };
}

export function mergeAlertPreferencesIntoRoadmap(raw: unknown, prefs: AlertPreferences): Record<string, unknown> {
  return {
    ...asRoadmapObject(raw),
    [ALERT_PREFERENCES_KEY]: {
      followUpReminders: prefs.followUpReminders !== false,
      savedListingUpdates: prefs.savedListingUpdates !== false,
      relevantOpportunities: prefs.relevantOpportunities === true,
    },
  };
}

export function explicitPreferenceOverrides<T>(explicit: T | null | undefined, inferred: T): T {
  if (explicit === null || explicit === undefined) return inferred;
  if (typeof explicit === 'string' && !explicit.trim()) return inferred;
  if (Array.isArray(explicit) && explicit.length === 0) return inferred;
  return explicit;
}
