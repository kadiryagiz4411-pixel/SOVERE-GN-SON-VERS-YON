import { jsonNoStore, preflightNoStore, readJsonBody } from './_lib/cors.js';
import { exposeApi } from './_lib/http.js';
import { firstEnv } from './_lib/env.js';
import { isVerifiedOwner } from './_lib/ownerIdentity.js';
import { isLapsedStatus, isPausedStatus } from './_lib/subscriptionPolicy.js';
import { checkRateLimit, clientAddressKey } from './_lib/rateLimit.js';
import { scoreOpportunity, type MatchProfile } from './_lib/matchScore.js';
import {
  collectLiveOpportunities,
  dedupeOpportunities,
  fromExtensionPayload,
  isIndiePlatform,
  parseKeywords,
  sortByMatchDesc,
  withValidUrl,
  type OpportunityItem,
  type OpportunityPlatform,
} from './_lib/opportunitySources.js';
import {
  applyFreeVisibility,
  classifySearchOutcome,
  COMPENSATION_NOT_DISCLOSED,
  dedupeNormalized,
  evaluateOpportunityRelevance,
  listingStatusFromFeedFetch,
  normalizeOpportunityProfile,
  parseCompensation,
  profileSearchKeywords,
  searchOutcomeMessage,
  visibilitySummary,
  type OpportunityProfile,
} from './_lib/opportunityIntel.js';
import {
  findRowByIdentityUrl,
  normalizeOpportunityIdentityUrl,
  sanitizeOpportunityDescription,
} from './_lib/opportunityIdentity.js';

export type { OpportunityItem, OpportunityPlatform };

// Vite/Vercel handler: always live-fetch. jsonNoStore + outbound cache:no-store
// are the equivalent of force-dynamic, revalidate 0, and fetchCache no-store.
export const config = { runtime: 'nodejs', maxDuration: 25 };

function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  return header.replace(/^Bearer\s+/i, '').trim();
}

async function callerEntitlement(req: Request): Promise<{ userId: string; entitled: boolean }> {
  const token = bearerToken(req);
  if (!token) return { userId: '', entitled: false };
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) return { userId: '', entitled: false };
  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (!userRes.ok) return { userId: '', entitled: false };
    const user = await userRes.json().catch(() => ({})) as { id?: string; email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
    const userId = String(user.id || '');
    if (!userId) return { userId: '', entitled: false };
    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?select=apply_queue_access,plan_type,subscription_plan,subscription_tier,b2b_access,subscription_status,b2b_subscription_status,past_due_since&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
      { headers: { Authorization: `Bearer ${token}`, apikey: anon, Accept: 'application/json' } },
    );
    const profiles = profileRes.ok ? await profileRes.json().catch(() => []) as Array<Record<string, unknown>> : [];
    const row = profiles[0] || {};
    const plan = `${row.plan_type || ''} ${row.subscription_plan || ''} ${row.subscription_tier || ''}`.toLowerCase();
    const personalBlocked = isPausedStatus(row.subscription_status)
      || isLapsedStatus(row.subscription_status, row.past_due_since);
    const b2bPlan = row.b2b_access === true || /(^|[^a-z])(enterprise|agency|b2b)/.test(plan);
    const b2bBlocked = b2bPlan
      && String(row.b2b_subscription_status || '').trim() !== ''
      && isLapsedStatus(row.b2b_subscription_status, row.past_due_since);
    const owner = isVerifiedOwner(user.email, Boolean(user.email_confirmed_at || user.confirmed_at));
    const entitled = owner || (!personalBlocked && !b2bBlocked && (
      row.apply_queue_access === true
      || row.b2b_access === true
      || /(^|[^a-z])(pro|elite|enterprise|agency|b2b)/.test(plan)
    ));
    return { userId, entitled };
  } catch {
    return { userId: '', entitled: false };
  }
}

function normalizeQueueUrl(url: string): string {
  return normalizeOpportunityIdentityUrl(url);
}

async function persistIngestedJobs(
  req: Request,
  items: OpportunityItem[],
  profile: MatchProfile,
): Promise<number> {
  if (!items.length) return 0;
  const token = bearerToken(req);
  if (!token) return 0;
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) return 0;

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (!userRes.ok) return 0;
    const user = await userRes.json().catch(() => ({})) as { id?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
    const userId = String(user.id || '');
    if (!userId) return 0;
    if (!user.email_confirmed_at && !user.confirmed_at) return 0;

    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/profiles?select=apply_queue_access,plan_type,subscription_plan,subscription_tier,b2b_access&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
      { headers: { Authorization: `Bearer ${token}`, apikey: anon, Accept: 'application/json' } },
    );
    const profiles = profileRes.ok ? await profileRes.json().catch(() => []) as Array<Record<string, unknown>> : [];
    if (!profiles.length) return 0;

    const existing = new Set<string>();
    const pageSize = 500;
    for (let offset = 0; offset < 20000; offset += pageSize) {
      const existingRes = await fetch(
        `${supabaseUrl}/rest/v1/apply_queue?select=job_url&user_id=eq.${encodeURIComponent(userId)}&order=created_at.asc&limit=${pageSize}&offset=${offset}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: anon,
            Accept: 'application/json',
          },
        },
      );
      if (!existingRes.ok) break;
      const existingRows = await existingRes.json().catch(() => []);
      const page = Array.isArray(existingRows) ? existingRows as Array<{ job_url?: string }> : [];
      for (const row of page) {
        const identity = normalizeQueueUrl(String(row.job_url || ''));
        if (identity) existing.add(identity);
      }
      if (page.length < pageSize) break;
    }

    const batchId = crypto.randomUUID();
    const rows = sortByMatchDesc(items)
      .filter((item) => {
        const url = normalizeQueueUrl(item.url);
        return url && !existing.has(url);
      })
      .slice(0, 60)
      .map((item) => {
        const scored = scoreOpportunity(
          profile,
          item.title,
          item.description,
          item.budget,
          item.skills,
        );
        const relevance = evaluateOpportunityRelevance(
          normalizeOpportunityProfile({
            skills: profile.skills,
            profession: profile.profession,
            experienceText: profile.experience,
          }),
          item,
        );
        const score = relevance.matchScore ?? (scored.complete ? scored.matchScore : 0);
        return {
          user_id: userId,
          batch_id: batchId,
          job_title: String(item.title || 'Job').slice(0, 200),
          company: item.clientCountry ? `${item.platform} · ${item.clientCountry}` : item.platform,
          platform: item.platform,
          budget: item.budget || '',
          job_url: item.url,
          job_description: String(item.description || '').slice(0, 8000),
          match_score: score,
          acceptance_probability: scored.complete ? scored.acceptanceScore : 0,
          match_reasoning: (item as OpportunityItem & { whyMatched?: string[] }).whyMatched?.length
            ? (item as OpportunityItem & { whyMatched?: string[] }).whyMatched
            : scored.complete
            ? [
                scored.matchedSkills.length
                  ? `Matched skills: ${scored.matchedSkills.slice(0, 4).join(', ')}`
                  : 'Limited overlap with your onboarding skills',
              ]
            : [scored.message || 'Complete onboarding to calculate match scores'],
          generated_proposal: '',
          skills_matched: scored.matchedSkills,
          competition_level: score >= 80 ? 'low' : score >= 45 ? 'medium' : 'high',
          client_quality_score: score,
          urgency: 'medium',
          status: 'pending',
        };
      });

    if (!rows.length) return 0;
    const persistHeaders = {
      Authorization: `Bearer ${token}`,
      apikey: anon,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    };
    const persistRes = await fetch(`${supabaseUrl}/rest/v1/apply_queue`, {
      method: 'POST',
      headers: persistHeaders,
      body: JSON.stringify(rows),
    });
    if (persistRes.ok) return rows.length;
    const detail = await persistRes.text().catch(() => '');
    if (!/duplicate key|unique constraint|23505/i.test(detail)) return 0;
    let inserted = 0;
    for (const row of rows) {
      const one = await fetch(`${supabaseUrl}/rest/v1/apply_queue`, {
        method: 'POST',
        headers: persistHeaders,
        body: JSON.stringify([row]),
      });
      if (one.ok) inserted += 1;
    }
    return inserted;
  } catch {
    return 0;
  }
}

async function confirmedUser(req: Request): Promise<{ userId: string; token: string; supabaseUrl: string; anon: string } | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) return null;
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!userRes.ok) return null;
  const user = await userRes.json().catch(() => ({})) as { id?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
  const userId = String(user.id || '');
  if (!userId || (!user.email_confirmed_at && !user.confirmed_at)) return null;
  return { userId, token, supabaseUrl, anon };
}

function authHeaders(caller: { token: string; anon: string }): Record<string, string> {
  return {
    Authorization: `Bearer ${caller.token}`,
    apikey: caller.anon,
    Accept: 'application/json',
  };
}

type StoredOpportunityRow = {
  id?: string;
  job_url?: string | null;
  job_title?: string | null;
  company?: string | null;
  platform?: string | null;
  budget?: string | null;
  status?: string | null;
  created_at?: string | null;
};

const opportunityWriteLocks = new Map<string, Promise<unknown>>();

async function withOpportunityWriteLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = opportunityWriteLocks.get(key) || Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const chained = previous.catch(() => undefined).then(() => current);
  opportunityWriteLocks.set(key, chained);
  await previous.catch(() => undefined);
  try {
    return await work();
  } finally {
    release();
    if (opportunityWriteLocks.get(key) === chained) opportunityWriteLocks.delete(key);
  }
}

async function listUserRows(
  caller: { userId: string; token: string; supabaseUrl: string; anon: string },
  table: 'apply_queue' | 'applications',
  select: string,
): Promise<StoredOpportunityRow[]> {
  const rows: StoredOpportunityRow[] = [];
  const pageSize = 500;
  for (let offset = 0; offset < 20000; offset += pageSize) {
    let res = await fetch(
      `${caller.supabaseUrl}/rest/v1/${table}?select=${select}&user_id=eq.${encodeURIComponent(caller.userId)}&order=created_at.asc&limit=${pageSize}&offset=${offset}`,
      { headers: authHeaders(caller) },
    );
    if (!res.ok && offset === 0) {
      res = await fetch(
        `${caller.supabaseUrl}/rest/v1/${table}?select=${select}&user_id=eq.${encodeURIComponent(caller.userId)}&limit=${pageSize}&offset=${offset}`,
        { headers: authHeaders(caller) },
      );
    }
    if (!res.ok) break;
    const batch = await res.json().catch(() => []);
    const page = Array.isArray(batch) ? batch as StoredOpportunityRow[] : [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function rowCreatedAt(row: StoredOpportunityRow): number {
  const parsed = Date.parse(String(row.created_at || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

async function reconcileInsertedDuplicate(
  caller: { userId: string; token: string; supabaseUrl: string; anon: string },
  table: 'apply_queue' | 'applications',
  pageUrl: string,
  insertedId: string,
): Promise<StoredOpportunityRow | null> {
  const rows = await listUserRows(caller, table, 'id,job_url,status,created_at');
  const matches = rows.filter((row) => normalizeOpportunityIdentityUrl(row.job_url) === normalizeOpportunityIdentityUrl(pageUrl));
  if (matches.length <= 1) return findRowByIdentityUrl(matches, pageUrl);
  const keeper = [...matches].sort((left, right) => {
    const delta = rowCreatedAt(left) - rowCreatedAt(right);
    if (delta !== 0) return delta;
    return String(left.id || '').localeCompare(String(right.id || ''));
  })[0];
  if (insertedId && keeper?.id && keeper.id !== insertedId) {
    await fetch(
      `${caller.supabaseUrl}/rest/v1/${table}?id=eq.${encodeURIComponent(insertedId)}&user_id=eq.${encodeURIComponent(caller.userId)}`,
      { method: 'DELETE', headers: authHeaders(caller) },
    ).catch(() => undefined);
  }
  return keeper || null;
}

async function listSavedOpportunities(req: Request): Promise<Response> {
  const caller = await confirmedUser(req);
  if (!caller) {
    return jsonNoStore({ success: false, error: 'auth_required', message: 'Sign in on Sovereign to see saved opportunities.' }, 401);
  }
  const rows = await listUserRows(caller, 'applications', 'id,job_title,company,job_url,status,created_at');
  const items = rows
    .filter((row) => String(row.status || '').toLowerCase() === 'saved')
    .map((row) => ({
      id: String(row.id || ''),
      title: String(row.job_title || ''),
      company: String(row.company || ''),
      url: String(row.job_url || ''),
      platform: '',
      budget: '',
      status: String(row.status || 'saved'),
      reopenPath: '/pipeline',
    }))
    .filter((row) => row.url)
    .slice(-40);
  return jsonNoStore({ success: true, items, saved: items.length, page: '/pipeline' });
}

async function handleExtensionOpportunityWrite(
  req: Request,
  body: {
    intent?: string;
    pageUrl?: string;
    pageTitle?: string;
    pageText?: string;
    jobDescription?: string;
    company?: string;
    budget?: string;
    platform?: string;
    skills?: string[];
  },
): Promise<Response> {
  const intent = body.intent === 'queue' ? 'queue' : 'save';
  const caller = await confirmedUser(req);
  if (!caller) {
    return jsonNoStore({ success: false, error: 'auth_required', message: 'Sign in on Sovereign before saving.', persisted: 0 }, 401);
  }
  const pageUrl = String(body.pageUrl || '').trim();
  const pageTitle = String(body.pageTitle || '').trim().slice(0, 200);
  if (!normalizeOpportunityIdentityUrl(pageUrl) || pageTitle.length < 2) {
    return jsonNoStore({ success: false, error: 'invalid_opportunity', message: 'This page does not have a stable opportunity URL and title.', persisted: 0 }, 400);
  }
  const description = sanitizeOpportunityDescription(body.jobDescription || body.pageText || '');
  const company = String(body.company || '').trim().slice(0, 200);
  const budget = String(body.budget || '').trim().slice(0, 160);
  const skills = Array.isArray(body.skills) ? body.skills.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 16) : [];
  let platform = 'Web';
  try { platform = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { platform = 'Web'; }
  const lockKey = `${caller.userId}:${intent}:${normalizeOpportunityIdentityUrl(pageUrl)}`;

  return withOpportunityWriteLock(lockKey, async () => {
    const queuedRows = await listUserRows(caller, 'apply_queue', 'id,job_url,status,created_at');
    const savedRows = await listUserRows(caller, 'applications', 'id,job_url,status,created_at');
    const existingQueue = findRowByIdentityUrl(queuedRows, pageUrl);
    const existingSaved = findRowByIdentityUrl(savedRows, pageUrl);

    if (intent === 'save') {
      if (existingSaved) {
        const alsoQueued = Boolean(existingQueue);
        return jsonNoStore({
          success: true,
          intent: 'save',
          saved: true,
          duplicate: true,
          queued: alsoQueued,
          persisted: 0,
          url: pageUrl,
          status: String(existingSaved.status || 'saved'),
          reopenPath: '/pipeline',
          message: alsoQueued
            ? 'This opportunity is already saved in your application pipeline. It is also already in your Apply Queue.'
            : 'This opportunity is already saved in your application pipeline.',
        });
      }
      const row: Record<string, unknown> = {
        user_id: caller.userId,
        job_title: pageTitle,
        company: company || platform,
        job_url: pageUrl,
        job_description: description,
        status: 'saved',
        notes: '',
      };
      if (existingQueue?.id) row.opportunity_id = String(existingQueue.id);
      let insertRes = await fetch(`${caller.supabaseUrl}/rest/v1/applications`, {
        method: 'POST',
        headers: { ...authHeaders(caller), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify([row]),
      });
      let insertDetail = '';
      if (!insertRes.ok && row.opportunity_id) {
        insertDetail = await insertRes.text().catch(() => '');
        if (/opportunity_id/i.test(insertDetail)) {
          const { opportunity_id: _opportunityId, ...withoutRef } = row;
          insertRes = await fetch(`${caller.supabaseUrl}/rest/v1/applications`, {
            method: 'POST',
            headers: { ...authHeaders(caller), 'Content-Type': 'application/json', Prefer: 'return=representation' },
            body: JSON.stringify([withoutRef]),
          });
          insertDetail = '';
        }
      }
      if (!insertRes.ok) {
        const detail = insertDetail || await insertRes.text().catch(() => '');
        if (/duplicate key|unique constraint|23505/i.test(detail)) {
          const raced = findRowByIdentityUrl(await listUserRows(caller, 'applications', 'id,job_url,status,created_at'), pageUrl);
          if (raced) {
            return jsonNoStore({
              success: true,
              intent: 'save',
              saved: true,
              duplicate: true,
              queued: Boolean(existingQueue),
              persisted: 0,
              url: pageUrl,
              status: String(raced.status || 'saved'),
              reopenPath: '/pipeline',
              message: 'This opportunity is already saved in your application pipeline.',
            });
          }
        }
        return jsonNoStore({ success: false, error: 'save_failed', message: 'Sovereign did not save this opportunity.', persisted: 0, saved: false }, 502);
      }
      const inserted = await insertRes.json().catch(() => []);
      const insertedId = String((Array.isArray(inserted) ? inserted[0]?.id : '') || '');
      const keeper = await reconcileInsertedDuplicate(caller, 'applications', pageUrl, insertedId);
      const duplicate = Boolean(keeper?.id && insertedId && keeper.id !== insertedId);
      const alsoQueued = Boolean(existingQueue);
      return jsonNoStore({
        success: true,
        intent: 'save',
        saved: true,
        duplicate,
        queued: alsoQueued,
        persisted: duplicate ? 0 : 1,
        url: pageUrl,
        status: 'saved',
        reopenPath: '/pipeline',
        message: alsoQueued
          ? 'Saved to your application pipeline. This listing is also already in your Apply Queue. No application was submitted.'
          : 'Saved to your application pipeline. This was not added to the Apply Queue. No application was submitted.',
      });
    }

    if (existingQueue) {
      return jsonNoStore({
        success: true,
        intent: 'queue',
        saved: Boolean(existingSaved),
        queued: true,
        duplicate: true,
        persisted: 0,
        url: pageUrl,
        status: String(existingQueue.status || 'pending'),
        reopenPath: '/apply-queue',
        message: `This opportunity is already in the Apply Queue with status ${String(existingQueue.status || 'pending')}. No application was submitted.`,
      });
    }
    const insertRes = await fetch(`${caller.supabaseUrl}/rest/v1/apply_queue`, {
      method: 'POST',
      headers: { ...authHeaders(caller), 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify([{
        user_id: caller.userId,
        job_title: pageTitle,
        company: company || platform,
        platform,
        budget,
        job_url: pageUrl,
        job_description: description,
        status: 'pending',
        generated_proposal: '',
        skills_matched: skills,
      }]),
    });
    if (!insertRes.ok) {
      const detail = await insertRes.text().catch(() => '');
      if (/duplicate key|unique constraint|23505/i.test(detail)) {
        const raced = findRowByIdentityUrl(await listUserRows(caller, 'apply_queue', 'id,job_url,status,created_at'), pageUrl);
        if (raced) {
          return jsonNoStore({
            success: true,
            intent: 'queue',
            saved: Boolean(existingSaved),
            queued: true,
            duplicate: true,
            persisted: 0,
            url: pageUrl,
            status: String(raced.status || 'pending'),
            reopenPath: '/apply-queue',
            message: 'This opportunity is already in the Apply Queue. No application was submitted.',
          });
        }
      }
      return jsonNoStore({ success: false, error: 'queue_failed', message: 'Sovereign did not add this opportunity to the Apply Queue.', queued: false }, 502);
    }
    const inserted = await insertRes.json().catch(() => []);
    const insertedId = String((Array.isArray(inserted) ? inserted[0]?.id : '') || '');
    const keeper = await reconcileInsertedDuplicate(caller, 'apply_queue', pageUrl, insertedId);
    const duplicate = Boolean(keeper?.id && insertedId && keeper.id !== insertedId);
    return jsonNoStore({
      success: true,
      intent: 'queue',
      saved: Boolean(existingSaved),
      queued: true,
      duplicate,
      persisted: duplicate ? 0 : 1,
      url: pageUrl,
      status: 'pending',
      reopenPath: '/apply-queue',
      message: existingSaved
        ? 'Added to the Apply Queue with status pending. This listing is also saved in your application pipeline. No application was submitted.'
        : 'Added to the Apply Queue with status pending. No application was submitted.',
    });
  });
}

function platformParam(raw: string | null): OpportunityPlatform | 'All' | 'Remote' {
  const value = String(raw || '').trim();
  if (!value || value.toLowerCase() === 'all') return 'All';
  if (value === 'Remote' || value.toLowerCase() === 'remote') return 'Remote';
  if (
    value === 'Fiverr' || value === 'Upwork' || value === 'Freelancer' || value === 'LinkedIn'
    || value === 'We Work Remotely' || value === 'Remote.co' || value === 'Remotive'
    || value === 'Remote OK' || value === 'Indie Hackers'
  ) return value;
  const titled = value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
  if (titled === 'Fiverr' || titled === 'Upwork' || titled === 'Freelancer' || titled === 'LinkedIn') return titled;
  if (isIndiePlatform(value)) return value as OpportunityPlatform;
  return 'All';
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflightNoStore();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonNoStore({ error: 'Method not allowed' }, 405);
  }

  try {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.searchParams.get('intent') === 'saved') {
      return listSavedOpportunities(req);
    }
    const keywords = parseKeywords(url.searchParams.get('q') || url.searchParams.get('query') || '');
    let platform = platformParam(url.searchParams.get('platform'));
    const ingested: OpportunityItem[] = [];
    let profile: MatchProfile = { skills: keywords };
    let opportunityProfile: OpportunityProfile = normalizeOpportunityProfile({ skills: keywords });
    let refillRequested = req.method === 'GET';
    let searchFailed = false;

    if (req.method === 'POST') {
      const body = await readJsonBody<{
        items?: OpportunityItem[];
        pageText?: string;
        pageTitle?: string;
        pageUrl?: string;
        platform?: string;
        q?: string;
        query?: string;
        skills?: string[];
        profile?: MatchProfile & Partial<OpportunityProfile>;
        refill?: boolean;
        intent?: string;
        company?: string;
        budget?: string;
        jobDescription?: string;
      }>(req);
      if (body.intent === 'save' || body.intent === 'queue') {
        return handleExtensionOpportunityWrite(req, body);
      }
      const extra = parseKeywords(body.q || body.query || '');
      const skillList = Array.isArray(body.skills) ? body.skills : extra;
      if (body.platform) platform = platformParam(body.platform);
      refillRequested = body.refill === true;
      profile = {
        skills: [...(body.profile?.skills || skillList || keywords)],
        experience: body.profile?.experience,
        profession: body.profile?.profession,
        hourlyRate: body.profile?.hourlyRate,
      };
      opportunityProfile = normalizeOpportunityProfile({
        ...body.profile,
        skills: profile.skills,
        profession: profile.profession,
        experience: profile.experience,
      });
      ingested.push(...fromExtensionPayload(body, profile.skills.length ? profile.skills : extra));
    }

    const searchTerms = profileSearchKeywords(opportunityProfile);
    const liveKeywords = searchTerms.length ? searchTerms : (profile.skills.length ? profile.skills : keywords);

    let live: { items: OpportunityItem[]; sources: Record<string, { ok?: boolean; count?: number; note?: string; error?: string }> } = {
      items: [],
      sources: {},
    };
    if (refillRequested || req.method === 'GET') {
      try {
        live = await collectLiveOpportunities(
          liveKeywords,
          req.method === 'POST' && refillRequested ? 'All' : platform,
        );
      } catch (err) {
        searchFailed = true;
        console.warn('[opportunities] live collect skipped', err);
      }
    }
    const items = dedupeNormalized(dedupeOpportunities([...ingested, ...live.items]));
    const matchesPlatform = (item: OpportunityItem) => {
      if (platform === 'All') return true;
      if (platform === 'Remote') return isIndiePlatform(item.platform);
      return item.platform === platform;
    };
    let filtered: Array<OpportunityItem & {
      onboardingRequired?: boolean;
      matchMessage?: string;
      acceptanceScore?: number;
      whyMatched?: string[];
      missingRequirements?: string[];
      fitBand?: string;
      compensationDisplay?: string;
      lastVerifiedAt?: string;
      listingStatus?: string;
    }> = [];
    try {
      filtered = sortByMatchDesc(
        items.filter(matchesPlatform).map(withValidUrl).flatMap((item) => {
          try {
            const relevance = evaluateOpportunityRelevance(opportunityProfile, item);
            if (!relevance.eligible) return [];
            const scored = scoreOpportunity(profile, item.title, item.description, item.budget, item.skills);
            const compensation = parseCompensation(`${item.budget || ''} ${item.description || ''}`);
            const score = relevance.matchScore ?? (scored.complete ? scored.matchScore : 0);
            return [{
              ...item,
              budget: compensation.disclosed ? compensation.display : COMPENSATION_NOT_DISCLOSED,
              compatibilityScore: score ?? 0,
              matchScore: score ?? 0,
              matchPercentage: score ?? 0,
              acceptanceScore: scored.complete ? scored.acceptanceScore : 0,
              skills: relevance.matchedSkills.length ? relevance.matchedSkills : (scored.matchedSkills.length ? scored.matchedSkills : item.skills),
              onboardingRequired: relevance.fitBand === 'insufficient' || !scored.complete,
              matchMessage: relevance.fitBand === 'insufficient' ? relevance.gapExplanation : scored.message,
              whyMatched: relevance.whyMatched,
              missingRequirements: relevance.missingRequirements,
              fitBand: relevance.fitBand,
              compensationDisplay: compensation.display,
              lastVerifiedAt: new Date().toISOString(),
              listingStatus: listingStatusFromFeedFetch(),
            }];
          } catch {
            return [withValidUrl(item)];
          }
        }),
      );
    } catch (err) {
      console.warn('[opportunities] score skipped', err);
      filtered = items.filter(matchesPlatform).map(withValidUrl);
    }

    const access = await callerEntitlement(req);
    const rate = checkRateLimit(
      `opportunities:${access.userId || clientAddressKey(req)}`,
      access.entitled ? { limit: 20, windowMs: 10 * 60 * 1000 } : { limit: 8, windowMs: 10 * 60 * 1000 },
    );
    if (!rate.allowed) {
      return jsonNoStore({
        success: false,
        generatedAt: new Date().toISOString(),
        count: 0,
        items: [],
        opportunities: [],
        sources: {},
        persisted: 0,
        searchOutcome: 'SEARCH_FAILED',
        searchMessage: 'Opportunity search is temporarily limited. Please try again shortly. This is not a finding that no jobs exist.',
      }, 429);
    }

    const visibility = applyFreeVisibility(filtered, access.entitled);
    const visible = visibility.visible;
    let persisted = 0;
    try {
      if (req.method === 'POST' && bearerToken(req) && access.userId) {
        const toPersist = refillRequested
          ? visible
          : visible.filter((item) => ingested.some((row) => normalizeQueueUrl(row.url) === normalizeQueueUrl(item.url)));
        persisted = await persistIngestedJobs(req, toPersist, profile);
      }
    } catch (err) {
      console.warn('[opportunities] persist skipped', err);
    }

    const outcome = classifySearchOutcome({
      searchFailed,
      sources: live.sources,
      eligibleCount: filtered.length,
    });
    const upgradeHint = access.userId && !access.entitled
      ? visibilitySummary({ eligibleCount: filtered.length, visibleLimit: visibility.visibleLimit, fullAccess: false })
      : '';

    return jsonNoStore({
      success: !searchFailed,
      generatedAt: new Date().toISOString(),
      count: visible.length,
      items: visible,
      opportunities: visible,
      sources: live.sources,
      persisted,
      onboardingRequired: visible.some((item) => item.onboardingRequired),
      searchOutcome: outcome,
      searchMessage: searchOutcomeMessage(outcome),
      eligibleCount: visibility.eligibleCount,
      visibleLimit: visibility.visibleLimit,
      upgradeHint,
    });
  } catch (err: unknown) {
    console.warn('[opportunities] handler skipped', err);
    return jsonNoStore({
      success: false,
      generatedAt: new Date().toISOString(),
      count: 0,
      items: [],
      opportunities: [],
      sources: {},
      persisted: 0,
      searchOutcome: 'SEARCH_FAILED',
      searchMessage: searchOutcomeMessage('SEARCH_FAILED'),
    });
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
