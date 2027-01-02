const PREFIX = 'sovereign_opportunity_activity_';

export interface OpportunityActivity {
  dismissed: string[];
  reported: string[];
  viewed: string[];
}

function key(userId: string) {
  return `${PREFIX}${userId}`;
}

function empty(): OpportunityActivity {
  return { dismissed: [], reported: [], viewed: [] };
}

function normalize(parsed: Partial<OpportunityActivity> | null | undefined): OpportunityActivity {
  return {
    dismissed: Array.isArray(parsed?.dismissed) ? parsed.dismissed.map(String) : [],
    reported: Array.isArray(parsed?.reported) ? parsed.reported.map(String) : [],
    viewed: Array.isArray(parsed?.viewed) ? parsed.viewed.map(String) : [],
  };
}

export function readOpportunityActivity(userId: string | null | undefined): OpportunityActivity {
  if (!userId) return empty();
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return empty();
    return normalize(JSON.parse(raw) as Partial<OpportunityActivity>);
  } catch {
    return empty();
  }
}

export function hydrateOpportunityActivity(
  userId: string | null | undefined,
  profileActivity: OpportunityActivity | null,
): OpportunityActivity {
  if (profileActivity) {
    if (userId) write(userId, profileActivity);
    return normalize(profileActivity);
  }
  return readOpportunityActivity(userId);
}

function write(userId: string, activity: OpportunityActivity) {
  localStorage.setItem(key(userId), JSON.stringify(activity));
}

export function markOpportunityViewed(userId: string, opportunityId: string) {
  const current = readOpportunityActivity(userId);
  current.viewed = [opportunityId, ...current.viewed.filter((id) => id !== opportunityId)].slice(0, 40);
  write(userId, current);
  return current;
}

export function dismissOpportunity(userId: string, opportunityId: string) {
  const current = readOpportunityActivity(userId);
  if (!current.dismissed.includes(opportunityId)) current.dismissed.push(opportunityId);
  write(userId, current);
  return current;
}

export function reportOpportunity(userId: string, opportunityId: string) {
  const current = readOpportunityActivity(userId);
  if (!current.reported.includes(opportunityId)) current.reported.push(opportunityId);
  if (!current.dismissed.includes(opportunityId)) current.dismissed.push(opportunityId);
  write(userId, current);
  return current;
}
