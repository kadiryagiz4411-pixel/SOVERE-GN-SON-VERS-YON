/**
 * GET /api/extension/me
 * Resolves the signed-in user's B2C / B2B / admin workspace from Supabase.
 */
import { preflight, jsonNoStore } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { firstEnv, missingNames } from '../_lib/env.js';
import { isLapsedStatus, legacyLifetimeTier } from '../_lib/subscriptionPolicy.js';
import { isAdminAppMetadata, isAdminProfile, isVerifiedOwner } from '../_lib/ownerIdentity.js';
import { canonicalMonthlyCredits } from '../_lib/creditBalance.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

function bearerToken(req: Request): string {
  const header = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  return header.replace(/^Bearer\s+/i, '').trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function saasPlanRank(profile: Record<string, unknown>): number {
  // A registry-verified legacy lifetime holder keeps the tier's feature level (never granted by a plan label).
  return Math.max(legacyLifetimeTier(profile.legacy_lifetime_tier), paidPlanRank(profile));
}

function paidPlanRank(profile: Record<string, unknown>): number {
  const raw = String(profile.plan_type || profile.subscription_tier || profile.subscription_plan || '')
    .toLowerCase()
    .replace(/[\s-]/g, '_');
  // Discontinued AppSumo labels (e.g. appsumo_b2b) grant nothing, even though they contain 'b2b'.
  if (raw.includes('appsumo')) return profile.b2b_access === true ? 3 : 0;
  if (raw.includes('enterprise') || raw.includes('agency') || raw === 'elite' || raw.includes('b2b')) return 3;
  if (raw === 'pro') return 2;
  if (raw === 'standard' || raw === 'starter' || raw === 'single_pass') return 1;

  if (profile.b2b_access === true) return 3;
  return 0;
}

async function fetchProfile(
  supabaseUrl: string,
  anon: string,
  token: string,
  userId: string,
): Promise<Record<string, unknown>> {
    const selects = [
    'role,is_admin,b2b_access,plan_type,org_id,org_role,b2b_subscription_status,remaining_credits,credits_remaining,monthly_credit_limit,single_pass_credits,subscription_status,past_due_since,legacy_lifetime_tier,subscription_tier,skills,hourly_rate,experience,profession,portfolio_projects',
    'role,is_admin,b2b_access,plan_type,org_id,org_role,b2b_subscription_status,remaining_credits,credits_remaining,monthly_credit_limit,single_pass_credits,subscription_status,subscription_tier,skills,hourly_rate,experience,profession,portfolio_projects',
    'role,is_admin,b2b_access,plan_type,org_id,org_role,b2b_subscription_status,remaining_credits,monthly_credit_limit,subscription_status',
    'role,b2b_access,plan_type,org_role,b2b_subscription_status,subscription_status',
    'b2b_access,plan_type,b2b_subscription_status',
    'plan_type',
  ];
  for (const select of selects) {
    const qs = new URLSearchParams({
      select,
      or: `(id.eq.${userId},user_id.eq.${userId})`,
      limit: '1',
    });
    const profileRes = await fetch(`${supabaseUrl}/rest/v1/profiles?${qs.toString()}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anon,
        Accept: 'application/json',
      },
    });
    if (!profileRes.ok) continue;
    const rows = await profileRes.json().catch(() => []);
    const profile = asRecord(Array.isArray(rows) ? rows[0] : rows);
    if (Object.keys(profile).length) return profile;
  }
  return {};
}

async function organizationContext(
  supabaseUrl: string,
  anon: string,
  token: string,
  profile: Record<string, unknown>,
  allowed: boolean,
): Promise<{ orgId: string; orgName: string; orgRole: string }> {
  const empty = { orgId: '', orgName: '', orgRole: '' };
  if (!allowed) return empty;
  try {
    const rpc = await fetch(`${supabaseUrl}/rest/v1/rpc/get_my_organization`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anon,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: '{}',
    });
    if (rpc.ok) {
      const org = asRecord(await rpc.json().catch(() => ({})));
      const orgId = String(org.id || '').trim();
      const orgName = String(org.name || '').trim();
      const orgRole = String(org.role || profile.org_role || '').trim();
      if (orgId || orgName) return { orgId, orgName, orgRole };
    }
  } catch {
    /* membership lookup is best-effort and still scoped to this user token */
  }
  const orgId = String(profile.org_id || '').trim();
  if (!orgId) return { ...empty, orgRole: String(profile.org_role || '').trim() };
  try {
    const qs = new URLSearchParams({ select: 'id,name', id: `eq.${orgId}`, limit: '1' });
    const res = await fetch(`${supabaseUrl}/rest/v1/organizations?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon, Accept: 'application/json' },
    });
    if (!res.ok) return { orgId: '', orgName: '', orgRole: String(profile.org_role || '').trim() };
    const rows = await res.json().catch(() => []);
    const row = asRecord(Array.isArray(rows) ? rows[0] : rows);
    if (String(row.id || '') !== orgId) return empty;
    return {
      orgId,
      orgName: String(row.name || '').trim(),
      orgRole: String(profile.org_role || '').trim(),
    };
  } catch {
    return empty;
  }
}

async function refreshCreditsIfDue(
  supabaseUrl: string,
  anon: string,
  token: string,
  userId: string,
): Promise<void> {
  try {
    await fetch(`${supabaseUrl}/rest/v1/rpc/reset_monthly_credits_if_due`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anon,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ user_id_input: userId }),
    });
  } catch {
    /* lazy reset is best-effort */
  }
}

async function handleRequest(req: Request): Promise<Response> {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS' || req.headers.get('access-control-request-method')) {
    return preflight();
  }
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
    return jsonNoStore({ error: 'Method not allowed' }, 405);
  }

  const token = bearerToken(req);
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !anon) {
    return jsonNoStore({ error: 'Auth service not configured on server', code: 'server_not_configured', missing: missingNames([['SUPABASE_URL', supabaseUrl], ['SUPABASE_ANON_KEY', anon]]) }, 503);
  }
  if (!token) {
    return jsonNoStore({
      success: true,
      signedIn: false,
      email: '',
      role: 'individual',
      is_admin: false,
      isAdmin: false,
      b2b_access: false,
      hasB2BAccess: false,
      remainingCredits: 0,
      monthlyCreditLimit: 0,
      workspace: 'b2c',
    });
  }

  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    });
    if (!userRes.ok) {
      return jsonNoStore({ success: false, signedIn: false, error: 'Sign in on Sovereign to unlock your plan.' }, 401);
    }
    const user = asRecord(await userRes.json());
    const userId = String(user.id || '');
    const email = String(user.email || '').trim().toLowerCase();
    if (!user.email_confirmed_at && !user.confirmed_at) {
      return jsonNoStore({ success: false, signedIn: false, error: 'Confirm your email before using this feature.' }, 403);
    }

    if (userId) {
      await refreshCreditsIfDue(supabaseUrl, anon, token, userId);
      try {
        await fetch(`${supabaseUrl}/rest/v1/rpc/claim_pending_pass_grants`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: anon,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ user_id_input: userId, email_input: email || null }),
        });
      } catch {
        /* guest-pass claim is best-effort */
      }
    }
    const profile = userId ? await fetchProfile(supabaseUrl, anon, token, userId) : {};

    const role = String(profile.role || '').toLowerCase();
    const appMeta = asRecord(user.app_metadata);
    // SECURITY: user_metadata is writable by the signed-in user through
    // supabase.auth.updateUser, so it must never grant roles, admin or plan
    // state. Only app_metadata (service-role only) and the profile row count.
    const emailConfirmed = Boolean(user.email_confirmed_at || user.confirmed_at);
    const flagTrue = (value: unknown) =>
      value === true || String(value || '').trim().toLowerCase() === 'true';
    const isAdmin = isVerifiedOwner(email, emailConfirmed)
      || isAdminProfile({ role, is_admin: flagTrue(profile.is_admin) })
      || isAdminAppMetadata(appMeta);
    const planType = String(profile.plan_type || profile.subscription_plan || appMeta.plan || '').toLowerCase();
    const b2bStatus = String(profile.b2b_subscription_status || '').toLowerCase();
    const planRank = saasPlanRank(profile);
    // Canonical rule (same as the browser, the Edge Functions and SQL): remaining_credits first, never the stale alias.
    const remainingCredits = canonicalMonthlyCredits(profile);
    const singlePassCredits = Number(profile.single_pass_credits ?? 0) || 0;
    const monthlyCreditLimit = Number(profile.monthly_credit_limit ?? 0);
    const subscriptionStatus = String(profile.subscription_status || 'active').toLowerCase();
    const saasExpired = subscriptionStatus === 'paused'
      || isLapsedStatus(subscriptionStatus, profile.past_due_since);
    const agencyPlan = planType.includes('enterprise')
      || planType.includes('agency')
      || planType.includes('b2b');
    const paidSaaS = !saasExpired && planRank >= 1;
    const hasB2BAccess = isAdmin || (
      !saasExpired && (
        planRank >= 3
        || agencyPlan
        || profile.b2b_access === true
        || b2bStatus === 'active'
      )
    );
    const workspace = isAdmin || hasB2BAccess ? 'dual' : 'b2c';
    const creditsDepleted = !isAdmin && remainingCredits <= 0 && singlePassCredits <= 0;
    const canGenerate = isAdmin
      || singlePassCredits > 0
      || ((paidSaaS || hasB2BAccess) && remainingCredits > 0)
      || (!saasExpired && remainingCredits > 0 && planRank >= 1);
    const profileSkills = Array.isArray(profile.skills)
      ? profile.skills.map((item) => String(item || '').trim()).filter((item) => item.length >= 2).slice(0, 24)
      : String(profile.skills || '').split(/[,|\n]+/).map((item) => item.trim()).filter((item) => item.length >= 2).slice(0, 24);
    const organization = await organizationContext(supabaseUrl, anon, token, profile, hasB2BAccess);
    const portfolio = Array.isArray(profile.portfolio_projects)
      ? profile.portfolio_projects.map((item) => {
        const rec = asRecord(item);
        return String(rec.title || rec.name || rec.url || '').trim();
      }).filter(Boolean).slice(0, 4).join('; ')
      : '';

    return jsonNoStore({
      success: true,
      signedIn: true,
      email,
      userId,
      role: isAdmin ? 'admin' : hasB2BAccess ? 'b2b' : 'individual',
      is_admin: isAdmin,
      isAdmin,
      b2b_access: hasB2BAccess,
      hasB2BAccess,
      b2bAccessState: hasB2BAccess ? 'granted' : 'locked',
      planType: planType || 'free',
      workspace,
      plan_rank: planRank,
      remainingCredits,
      singlePassCredits,
      monthlyCredits: monthlyCreditLimit,
      monthlyCreditLimit,
      subscriptionStatus,
      canGenerate,
      creditsDepleted,
      accountLocked: false,
      saasExpired,
      creditPrompt: null,
      profileSkills,
      hourlyRate: Number(profile.hourly_rate || 0) || 0,
      experienceSummary: String(profile.experience || '').trim().slice(0, 800),
      profession: String(profile.profession || '').trim().slice(0, 120),
      portfolio,
      orgId: organization.orgId,
      orgName: organization.orgName,
      orgRole: organization.orgRole,
    });
  } catch (error: unknown) {
    const err = error as { message?: string };
    console.error('extension/me failed:', safeErrorMessage(err?.message || error));
    return jsonNoStore({ success: false, error: 'Could not resolve your plan.' }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
