import { env, firstEnv } from './env.js';
import type { BillingPeriod, PlanTier } from './billingTypes.js';
import { subscriptionGrantKey } from './planCredits.js';

/**
 * Supabase writes for billing webhooks. Every call throws BillingWriteError on
 * failure so the webhook answers 5xx and the provider retries. All operations
 * are safe to repeat for the same event.
 */
export class BillingWriteError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
    this.name = 'BillingWriteError';
  }
}

function supabaseUrl(): string {
  return firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
}

function serviceKey(): string {
  return env('SUPABASE_SERVICE_ROLE_KEY');
}

function headers(prefer?: string): Record<string, string> {
  const h: Record<string, string> = {
    apikey: serviceKey(),
    Authorization: `Bearer ${serviceKey()}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (prefer) h.Prefer = prefer;
  return h;
}

async function rest(path: string, init: RequestInit): Promise<{ ok: boolean; status: number; json: unknown }> {
  if (!supabaseUrl() || !serviceKey()) {
    throw new BillingWriteError('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured');
  }
  const res = await fetch(`${supabaseUrl()}${path}`, init);
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

function rows(json: unknown): Array<Record<string, unknown>> {
  return Array.isArray(json) ? json as Array<Record<string, unknown>> : [];
}

function profileFilter(userId: string): string {
  return `or=(id.eq.${userId},user_id.eq.${userId})`;
}

function uuidOrNull(value: string | null | undefined): string | null {
  const v = String(value || '').trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
}

function cleanEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

// ─── Event log ────────────────────────────────────────────────────────────────

export async function billingEventExists(provider: string, eventId: string): Promise<boolean> {
  const qs = new URLSearchParams({ select: 'id', provider: `eq.${provider}`, event_id: `eq.${eventId}`, limit: '1' });
  const res = await rest(`/rest/v1/billing_events?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!res.ok) throw new BillingWriteError('billing_events lookup failed', res.status);
  return rows(res.json).length > 0;
}

/** Written only after the event was fully applied, so a failed attempt is retried. */
export async function recordBillingEvent(opts: {
  provider: string;
  eventId: string;
  eventType: string;
  userId?: string | null;
  email?: string | null;
}): Promise<void> {
  const res = await rest('/rest/v1/billing_events', {
    method: 'POST',
    headers: headers('return=minimal'),
    body: JSON.stringify({
      provider: opts.provider,
      event_id: opts.eventId,
      event_type: opts.eventType,
      user_id: uuidOrNull(opts.userId),
      email: opts.email ? cleanEmail(opts.email) : null,
    }),
  });
  if (res.ok || res.status === 409) return;
  throw new BillingWriteError('billing_events insert failed', res.status);
}

// ─── Account resolution ───────────────────────────────────────────────────────

export async function adminUser(userId: string): Promise<{ id: string; email: string } | null> {
  const id = uuidOrNull(userId);
  if (!id) return null;
  const res = await rest(`/auth/v1/admin/users/${id}`, {
    method: 'GET',
    headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` },
  });
  if (res.ok) {
    const user = (res.json || {}) as { id?: string; email?: string };
    return user.id ? { id: user.id, email: cleanEmail(user.email) } : null;
  }
  if (res.status >= 400 && res.status < 500 && res.status !== 429) return null;
  throw new BillingWriteError('auth user lookup failed', res.status);
}

function authUsers(json: unknown): Array<{ id?: string; email?: string }> {
  return ((json || {}) as { users?: Array<{ id?: string; email?: string }> }).users || [];
}

function exactAuthUserIds(users: Array<{ id?: string; email?: string }>, needle: string): string[] {
  const ids = new Set<string>();
  for (const user of users) {
    if (cleanEmail(user.email) === needle && user.id) ids.add(user.id);
  }
  return [...ids];
}

function uniqueAuthUserId(ids: string[]): string | null {
  if (ids.length > 1) throw new BillingWriteError('ambiguous auth email lookup');
  return ids[0] || null;
}

async function listAuthUsers(query: URLSearchParams): Promise<{ ok: boolean; status: number; users: Array<{ id?: string; email?: string }> }> {
  const auth = await rest(`/auth/v1/admin/users?${query.toString()}`, {
    method: 'GET',
    headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` },
  });
  return { ok: auth.ok, status: auth.status, users: authUsers(auth.json) };
}

/**
 * Resolve a buyer from Supabase Auth. public.profiles has no email column,
 * so this must never query profiles by email.
 * Auth `filter` is a substring match; the result is accepted only on exact email equality.
 */
export async function findUserIdByEmail(email: string): Promise<string | null> {
  const needle = cleanEmail(email);
  if (!needle) return null;

  const matched = new Set<string>();
  const filtered = await listAuthUsers(new URLSearchParams({ page: '1', per_page: '200', filter: needle }));
  if (filtered.ok) {
    for (const id of exactAuthUserIds(filtered.users, needle)) matched.add(id);
    if (filtered.users.length < 200) return uniqueAuthUserId([...matched]);
  } else if (filtered.status !== 400 && filtered.status !== 404) {
    throw new BillingWriteError('auth email lookup failed', filtered.status);
  }

  for (let page = 1; page <= 25; page += 1) {
    const listed = await listAuthUsers(new URLSearchParams({ page: String(page), per_page: '200' }));
    if (!listed.ok) throw new BillingWriteError('auth email lookup failed', listed.status);
    for (const id of exactAuthUserIds(listed.users, needle)) matched.add(id);
    if (listed.users.length < 200) return uniqueAuthUserId([...matched]);
  }
  return uniqueAuthUserId([...matched]);
}

/** Load the billing profile for an Auth user. Never query profiles by email. */
export async function findProfileByUserId(userId: string): Promise<{ id: string; userId: string } | null> {
  const id = uuidOrNull(userId);
  if (!id) return null;
  const qs = new URLSearchParams({ select: 'id,user_id', user_id: `eq.${id}`, limit: '1' });
  const res = await rest(`/rest/v1/profiles?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!res.ok) throw new BillingWriteError('profile user_id lookup failed', res.status);
  const row = rows(res.json)[0];
  if (!row?.user_id && !row?.id) return null;
  return { id: String(row.id || row.user_id), userId: String(row.user_id || row.id) };
}

export async function readLocalPause(userId: string): Promise<boolean> {
  const id = uuidOrNull(userId);
  if (!id) return false;
  const qs = new URLSearchParams({
    select: 'subscription_status,is_account_paused',
    user_id: `eq.${id}`,
    limit: '1',
  });
  const res = await rest(`/rest/v1/profiles?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!res.ok) throw new BillingWriteError('profile pause lookup failed', res.status);
  const row = rows(res.json)[0];
  return String(row?.subscription_status || '') === 'paused' || row?.is_account_paused === true;
}

/** Renewals may arrive without custom_data; fall back to the IDs stored at activation. */
export async function findUserIdByPaddleIds(subscriptionId?: string | null, customerId?: string | null): Promise<string | null> {
  const lookups: Array<[string, string]> = [];
  if (subscriptionId) lookups.push(['paddle_subscription_id', subscriptionId]);
  if (customerId) lookups.push(['paddle_customer_id', customerId]);
  for (const [column, value] of lookups) {
    const qs = new URLSearchParams({ select: 'id,user_id', [column]: `eq.${value}`, limit: '1' });
    const res = await rest(`/rest/v1/profiles?${qs.toString()}`, { method: 'GET', headers: headers() });
    if (!res.ok) throw new BillingWriteError(`profile ${column} lookup failed`, res.status);
    const row = rows(res.json)[0];
    if (row?.user_id || row?.id) return String(row.user_id || row.id);
  }
  return null;
}

// ─── Profile writes ───────────────────────────────────────────────────────────

async function patchProfile(userId: string, body: Record<string, unknown>): Promise<void> {
  const res = await rest(`/rest/v1/profiles?${profileFilter(userId)}&select=id`, {
    method: 'PATCH',
    headers: headers('return=representation'),
    body: JSON.stringify({ ...body, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new BillingWriteError('profile update failed', res.status);
  if (rows(res.json).length === 0) throw new BillingWriteError('profile not found for billing update', 404);
}

async function isAppSumoLifetime(userId: string): Promise<boolean> {
  const res = await rest(
    `/rest/v1/profiles?select=appsumo_tier,appsumo_plan,appsumo_codes_count,plan_type,subscription_tier&${profileFilter(userId)}&limit=1`,
    { method: 'GET', headers: headers() },
  );
  if (!res.ok) throw new BillingWriteError('profile lookup failed', res.status);
  const row = rows(res.json)[0];
  if (!row) throw new BillingWriteError('profile not found for billing update', 404);
  if (Number(row.appsumo_tier || 0) >= 1 || Number(row.appsumo_codes_count || 0) >= 1) return true;
  return `${row.appsumo_plan || ''} ${row.plan_type || ''} ${row.subscription_tier || ''}`.toLowerCase().includes('appsumo');
}

/** Active or trialing subscription: plan fields plus the configured credit quota. */
export async function applySubscriptionPlan(opts: {
  userId: string;
  plan: PlanTier;
  period: BillingPeriod;
  status: 'active' | 'trialing';
  customerId?: string | null;
  subscriptionId?: string | null;
  periodStart?: string | null;
}): Promise<void> {
  const period = opts.period === 'once' ? 'monthly' : opts.period;
  const grantKey = opts.subscriptionId
    ? subscriptionGrantKey({
      subscriptionId: opts.subscriptionId,
      periodStart: opts.periodStart,
      plan: opts.plan,
      period,
    })
    : null;
  const res = await rest('/rest/v1/rpc/apply_subscription_entitlements', {
    method: 'POST',
    headers: headers('return=representation'),
    body: JSON.stringify({
      user_id_input: opts.userId,
      plan_input: opts.plan,
      period_input: period,
      status_input: opts.status,
      customer_id_input: opts.customerId || null,
      subscription_id_input: opts.subscriptionId || null,
      grant_key_input: grantKey,
    }),
  });
  if (!res.ok) throw new BillingWriteError('apply_subscription_entitlements failed', res.status);
}

/** Restore an app-level pause after a Paddle active/trialing sync. Does not call Paddle. */
export async function preserveLocalPause(userId: string): Promise<void> {
  await patchProfile(userId, { subscription_status: 'paused', is_account_paused: true });
}

/** past_due / paused / canceled. Plan is kept; AppSumo lifetime accounts are never touched. */
export async function setSubscriptionStatus(opts: {
  userId: string;
  status: 'past_due' | 'paused' | 'canceled';
  agency?: boolean;
}): Promise<'updated' | 'appsumo_skipped'> {
  if (await isAppSumoLifetime(opts.userId)) return 'appsumo_skipped';
  await patchProfile(opts.userId, {
    subscription_status: opts.status,
    ...(opts.agency ? { b2b_access: false, b2b_subscription_status: opts.status } : {}),
  });
  return 'updated';
}

/** Purchase by an email with no account yet; check_pending_upgrades applies it at signup. */
export async function queuePendingUpgrade(opts: {
  email: string;
  plan: PlanTier;
  saleId: string;
  provider: string;
  period?: BillingPeriod | null;
  periodStart?: string | null;
  status?: 'active' | 'trialing' | null;
}): Promise<void> {
  const email = cleanEmail(opts.email);
  const paymentData = {
    provider: opts.provider,
    ...(opts.period ? { period: opts.period } : {}),
    ...(opts.periodStart ? { periodStart: opts.periodStart } : {}),
    ...(opts.status ? { status: opts.status } : {}),
  };
  const qs = new URLSearchParams({ select: 'id', sale_id: `eq.${opts.saleId}`, limit: '1' });
  const existing = await rest(`/rest/v1/pending_upgrades?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!existing.ok) throw new BillingWriteError('pending_upgrades lookup failed', existing.status);
  const existingId = rows(existing.json)[0]?.id;
  if (existingId) {
    const reopen = await rest(`/rest/v1/pending_upgrades?id=eq.${existingId}`, {
      method: 'PATCH',
      headers: headers('return=minimal'),
      body: JSON.stringify({
        email,
        plan: opts.plan,
        payment_data: paymentData,
        processed: false,
        processed_at: null,
      }),
    });
    if (!reopen.ok) throw new BillingWriteError('pending_upgrades reopen failed', reopen.status);
    return;
  }
  const res = await rest('/rest/v1/pending_upgrades', {
    method: 'POST',
    headers: headers('return=minimal'),
    body: JSON.stringify({
      email,
      plan: opts.plan,
      sale_id: opts.saleId,
      payment_data: paymentData,
      processed: false,
    }),
  });
  if (!res.ok) throw new BillingWriteError('pending_upgrades insert failed', res.status);
}

/** Guest cancel / pause / past_due before signup must not leave a claimable paid upgrade. */
export async function closePendingUpgrade(saleId: string): Promise<void> {
  const id = String(saleId || '').trim();
  if (!id) return;
  const res = await rest(`/rest/v1/pending_upgrades?sale_id=eq.${encodeURIComponent(id)}&processed=eq.false`, {
    method: 'PATCH',
    headers: headers('return=minimal'),
    body: JSON.stringify({ processed: true, processed_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new BillingWriteError('pending_upgrades close failed', res.status);
}

// ─── Single Pass ──────────────────────────────────────────────────────────────

/**
 * One credit per Paddle transaction, no matter how many events mention it.
 * The pending_pass_grants row keyed by (provider, transaction id) is the ledger:
 * claiming it is a single conditional UPDATE, so only one caller can win, and a
 * failed grant releases the claim so the retry can succeed.
 */
export async function grantSinglePassOnce(opts: {
  provider: string;
  transactionId: string;
  userId: string | null;
  email: string;
}): Promise<'granted' | 'already_granted' | 'queued'> {
  const email = cleanEmail(opts.email);
  if (!email) throw new BillingWriteError('single pass needs a buyer email');
  const key = { provider: `eq.${opts.provider}`, event_id: `eq.${opts.transactionId}` };

  const insert = await rest('/rest/v1/pending_pass_grants?on_conflict=provider,event_id', {
    method: 'POST',
    headers: headers('return=minimal,resolution=ignore-duplicates'),
    body: JSON.stringify({ email, event_id: opts.transactionId, provider: opts.provider, credits: 1 }),
  });
  if (!insert.ok && insert.status !== 409) throw new BillingWriteError('pending_pass_grants insert failed', insert.status);

  if (!opts.userId) {
    await queuePendingUpgrade({ email, plan: 'single_pass', saleId: opts.transactionId, provider: opts.provider });
    return 'queued';
  }

  // grant_single_pass reports success even when no profile row matched.
  const profile = await rest(`/rest/v1/profiles?select=id&${profileFilter(opts.userId)}&limit=1`, { method: 'GET', headers: headers() });
  if (!profile.ok) throw new BillingWriteError('profile lookup failed', profile.status);
  if (rows(profile.json).length === 0) throw new BillingWriteError('profile not found for single pass', 404);

  const claimQs = new URLSearchParams({ ...key, claimed_at: 'is.null', select: 'id' });
  const claim = await rest(`/rest/v1/pending_pass_grants?${claimQs.toString()}`, {
    method: 'PATCH',
    headers: headers('return=representation'),
    body: JSON.stringify({ claimed_at: new Date().toISOString(), claimed_by: opts.userId }),
  });
  if (!claim.ok) throw new BillingWriteError('pending_pass_grants claim failed', claim.status);
  const claimed = rows(claim.json)[0];
  if (!claimed) return 'already_granted';

  const grant = await rest('/rest/v1/rpc/grant_single_pass', {
    method: 'POST',
    headers: headers('return=representation'),
    body: JSON.stringify({
      user_id_input: opts.userId,
      provider_input: opts.provider,
      event_id_input: opts.transactionId,
      email_input: email,
    }),
  });
  if (grant.ok && Number(grant.json) > 0) return 'granted';

  const release = await rest(`/rest/v1/pending_pass_grants?id=eq.${claimed.id}`, {
    method: 'PATCH',
    headers: headers('return=minimal'),
    body: JSON.stringify({ claimed_at: null, claimed_by: null }),
  });
  if (!release.ok) console.error('[billing] could not release single pass claim', claimed.id, release.status);
  throw new BillingWriteError('grant_single_pass failed', grant.status);
}

// ─── Status polling ───────────────────────────────────────────────────────────

export async function readEntitlements(userId: string): Promise<{
  planType: string;
  remainingCredits: number;
  singlePassCredits: number;
  subscriptionStatus: string;
} | null> {
  const qs = new URLSearchParams({
    select: 'plan_type,subscription_plan,subscription_status,remaining_credits,credits_remaining,credits_balance,single_pass_credits',
    or: `(id.eq.${userId},user_id.eq.${userId})`,
    limit: '1',
  });
  try {
    const { ok, json } = await rest(`/rest/v1/profiles?${qs.toString()}`, {
      method: 'GET',
      headers: headers(),
    });
    if (!ok) return null;
    const row = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      planType: String(row.plan_type || row.subscription_plan || 'free'),
      remainingCredits: (() => {
        const remaining = row.remaining_credits;
        if (remaining != null && Number.isFinite(Number(remaining))) return Math.max(0, Number(remaining));
        const creditsRemaining = row.credits_remaining;
        if (creditsRemaining != null && Number.isFinite(Number(creditsRemaining))) return Math.max(0, Number(creditsRemaining));
        const balance = row.credits_balance;
        if (balance != null && Number.isFinite(Number(balance))) return Math.max(0, Number(balance));
        return 0;
      })(),
      singlePassCredits: Number(row.single_pass_credits ?? 0) || 0,
      subscriptionStatus: String(row.subscription_status || 'active'),
    };
  } catch {
    return null;
  }
}
