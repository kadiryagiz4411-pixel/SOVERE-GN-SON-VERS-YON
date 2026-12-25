import { env, firstEnv } from './env.js';
import type { BillingPeriod, PlanTier } from './billingTypes.js';
import { subscriptionGrantKey } from './planCredits.js';
import { safeErrorMessage } from './safeLog.js';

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

type AuthUserRow = { id?: string; email?: string; email_confirmed_at?: unknown; confirmed_at?: unknown };

function emailConfirmed(user: AuthUserRow | null | undefined): boolean {
  return Boolean(user?.email_confirmed_at || user?.confirmed_at);
}

export async function adminUser(userId: string): Promise<{ id: string; email: string; emailConfirmed: boolean } | null> {
  const id = uuidOrNull(userId);
  if (!id) return null;
  const res = await rest(`/auth/v1/admin/users/${id}`, {
    method: 'GET',
    headers: { apikey: serviceKey(), Authorization: `Bearer ${serviceKey()}` },
  });
  if (res.ok) {
    const user = (res.json || {}) as AuthUserRow;
    return user.id ? { id: user.id, email: cleanEmail(user.email), emailConfirmed: emailConfirmed(user) } : null;
  }
  if (res.status >= 400 && res.status < 500 && res.status !== 429) return null;
  throw new BillingWriteError('auth user lookup failed', res.status);
}

function authUsers(json: unknown): AuthUserRow[] {
  return ((json || {}) as { users?: AuthUserRow[] }).users || [];
}

function exactAuthUserIds(users: AuthUserRow[], needle: string): string[] {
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

async function listAuthUsers(query: URLSearchParams): Promise<{ ok: boolean; status: number; users: AuthUserRow[] }> {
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

/** What the database did with a subscription snapshot. */
export type SubscriptionApplyResult = {
  /** false when the snapshot was stale or the billing period had been refunded. */
  applied: boolean;
  reason: string;
  paused: boolean;
};

/**
 * Compare two Paddle `updated_at` timestamps. Paddle sends microsecond precision; the database is the
 * authority for real rows (timestamptz keeps microseconds), this is only used for the pending-upgrade
 * queue. Returns <0 when a is older than b.
 */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return 0;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta < tb ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * Active or trialing subscription: plan fields plus the configured credit quota.
 * `version` is Paddle's subscription `updated_at`; the database refuses a snapshot older than the one
 * it already holds (under the profile row lock), so out-of-order or concurrent deliveries cannot
 * overwrite newer state. An app-level pause the user chose is kept by the database itself.
 */
export async function applySubscriptionPlan(opts: {
  userId: string;
  plan: PlanTier;
  period: BillingPeriod;
  status: 'active' | 'trialing';
  customerId?: string | null;
  subscriptionId?: string | null;
  periodStart?: string | null;
  version?: string | null;
}): Promise<SubscriptionApplyResult> {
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
      version_input: opts.version || null,
    }),
  });
  if (!res.ok) throw new BillingWriteError('apply_subscription_entitlements failed', res.status);
  const out = asObject(res.json);
  return {
    applied: out.applied !== false,
    reason: String(out.reason || ''),
    paused: out.paused === true,
  };
}

function asObject(value: unknown): Record<string, unknown> {
  const v = Array.isArray(value) ? value[0] : value;
  return v && typeof v === 'object' ? v as Record<string, unknown> : {};
}

/**
 * past_due / paused / canceled. The plan name is kept.
 * The database only accepts the state for the subscription the profile currently runs on and only if
 * it is not older than the stored version.
 */
export async function setSubscriptionStatus(opts: {
  userId: string;
  status: 'past_due' | 'paused' | 'canceled';
  subscriptionId: string;
  version?: string | null;
  agency?: boolean;
}): Promise<'updated' | 'appsumo_skipped' | 'stale' | 'not_current_subscription'> {
  const res = await rest('/rest/v1/rpc/set_subscription_state', {
    method: 'POST',
    headers: headers('return=representation'),
    body: JSON.stringify({
      user_id_input: opts.userId,
      status_input: opts.status,
      subscription_id_input: opts.subscriptionId,
      version_input: opts.version || null,
      agency_input: opts.agency === true,
    }),
  });
  if (!res.ok) throw new BillingWriteError('set_subscription_state failed', res.status);
  const result = String(asObject(res.json).result || '');
  if (result === 'updated' || result === 'appsumo_skipped' || result === 'stale' || result === 'not_current_subscription') return result;
  throw new BillingWriteError('set_subscription_state returned an unexpected result');
}

/**
 * Mirrors what Paddle says about the subscription item (price id, product id) and a scheduled change onto the profile
 * (migration S13). Informational only: access and credits are decided elsewhere, and a scheduled cancellation or pause
 * does not change the status. The database writes it only for the subscription the profile currently runs on and only
 * when the snapshot is not older than the stored one.
 *
 * Best effort by design: the entitlement work for the event has already succeeded when this runs, so a failure here
 * (or a database that does not have S13 yet) is logged and never turns the event into a 5xx retry.
 */
export async function recordSubscriptionDetails(opts: {
  userId: string;
  subscriptionId: string;
  version?: string | null;
  priceId?: string | null;
  productId?: string | null;
  scheduledAction?: string | null;
  scheduledAt?: string | null;
}): Promise<'recorded' | 'stale' | 'not_current_subscription' | 'skipped'> {
  try {
    const res = await rest('/rest/v1/rpc/record_paddle_subscription_details', {
      method: 'POST',
      headers: headers('return=representation'),
      body: JSON.stringify({
        user_id_input: opts.userId,
        subscription_id_input: opts.subscriptionId,
        version_input: opts.version || null,
        price_id_input: opts.priceId || null,
        product_id_input: opts.productId || null,
        scheduled_action_input: opts.scheduledAction || null,
        scheduled_at_input: opts.scheduledAt || null,
      }),
    });
    if (!res.ok) {
      // 404 = the function is not installed yet (S13 not applied): nothing to record, nothing to retry.
      console.warn('[billing] subscription details not recorded', res.status);
      return 'skipped';
    }
    const result = String(asObject(res.json).result || '');
    return result === 'recorded' || result === 'stale' || result === 'not_current_subscription' ? result : 'skipped';
  } catch (err) {
    console.warn('[billing] subscription details not recorded', safeErrorMessage(err));
    return 'skipped';
  }
}

/**
 * Refund / chargeback of a paid transaction. Closes the access that purchase bought (the current
 * subscription period, or one Single Pass credit) without clawing back unrelated credits.
 * Safe to repeat: the database records a marker per grant key / transaction.
 */
export async function revokePaddlePurchase(opts: {
  kind: 'subscription' | 'single_pass';
  transactionId: string;
  subscriptionId?: string | null;
  grantKey?: string | null;
  currentPeriod?: boolean;
  agency?: boolean;
  userId?: string | null;
}): Promise<string> {
  const res = await rest('/rest/v1/rpc/revoke_paddle_purchase', {
    method: 'POST',
    headers: headers('return=representation'),
    body: JSON.stringify({
      kind_input: opts.kind,
      transaction_id_input: opts.transactionId,
      subscription_id_input: opts.subscriptionId || null,
      grant_key_input: opts.grantKey || null,
      current_period_input: opts.currentPeriod === true,
      agency_input: opts.agency === true,
      user_id_input: uuidOrNull(opts.userId),
    }),
  });
  if (!res.ok) throw new BillingWriteError('revoke_paddle_purchase failed', res.status);
  return String(asObject(res.json).result || 'recorded');
}

/** A lost chargeback (chargeback_reverse) lifts the refund marker of that billing period. */
export async function restorePaddlePurchase(grantKey: string): Promise<void> {
  const res = await rest('/rest/v1/rpc/restore_paddle_purchase', {
    method: 'POST',
    headers: headers('return=minimal'),
    body: JSON.stringify({ grant_key_input: grantKey }),
  });
  if (!res.ok) throw new BillingWriteError('restore_paddle_purchase failed', res.status);
}

/**
 * Paddle customer email changed: keep the not-yet-claimed guest purchases of that customer
 * consistent. Never touches profiles or Auth; the claim still requires a confirmed Auth account
 * with that exact address.
 */
export async function updatePendingEmailForCustomer(customerId: string, email: string): Promise<number> {
  const id = String(customerId || '').trim();
  const clean = cleanEmail(email);
  if (!id || !clean) return 0;
  const qs = new URLSearchParams({ processed: 'eq.false', 'payment_data->>customerId': `eq.${id}`, select: 'id' });
  const res = await rest(`/rest/v1/pending_upgrades?${qs.toString()}`, {
    method: 'PATCH',
    headers: headers('return=representation'),
    body: JSON.stringify({ email: clean }),
  });
  if (!res.ok) throw new BillingWriteError('pending_upgrades email update failed', res.status);
  return rows(res.json).length;
}
/**
 * Purchase by an email with no account yet; claim_pending_billing applies it once a confirmed account
 * with that address exists. The Paddle customer id and the subscription version are kept in
 * payment_data so the claim links the customer (portal access) and cannot apply stale state.
 * A snapshot older than the one already stored for this sale is ignored.
 */
export async function queuePendingUpgrade(opts: {
  email: string;
  plan: PlanTier;
  saleId: string;
  provider: string;
  period?: BillingPeriod | null;
  periodStart?: string | null;
  status?: 'active' | 'trialing' | null;
  customerId?: string | null;
  version?: string | null;
}): Promise<'queued' | 'stale'> {
  const email = cleanEmail(opts.email);
  const paymentData = {
    provider: opts.provider,
    ...(opts.period ? { period: opts.period } : {}),
    ...(opts.periodStart ? { periodStart: opts.periodStart } : {}),
    ...(opts.status ? { status: opts.status } : {}),
    ...(opts.customerId ? { customerId: opts.customerId } : {}),
    ...(opts.version ? { version: opts.version } : {}),
  };
  const qs = new URLSearchParams({ select: 'id,payment_data', sale_id: `eq.${opts.saleId}`, limit: '1' });
  const existing = await rest(`/rest/v1/pending_upgrades?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!existing.ok) throw new BillingWriteError('pending_upgrades lookup failed', existing.status);
  const existingRow = rows(existing.json)[0];
  const existingId = existingRow?.id;
  if (existingId) {
    const storedVersion = String(asObject(existingRow.payment_data).version || '');
    if (storedVersion && compareVersions(opts.version, storedVersion) < 0) return 'stale';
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
    return 'queued';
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
  return 'queued';
}

/**
 * Guest cancel / pause / past_due before signup must not leave a claimable paid upgrade. The version
 * of the closing event is recorded so an older "active" snapshot arriving later cannot reopen it.
 */
export async function closePendingUpgrade(saleId: string, version?: string | null): Promise<void> {
  const id = String(saleId || '').trim();
  if (!id) return;
  const qs = new URLSearchParams({ select: 'id,payment_data', sale_id: `eq.${id}`, processed: 'eq.false', limit: '1' });
  const open = await rest(`/rest/v1/pending_upgrades?${qs.toString()}`, { method: 'GET', headers: headers() });
  if (!open.ok) throw new BillingWriteError('pending_upgrades lookup failed', open.status);
  const row = rows(open.json)[0];
  if (!row?.id) return;
  const stored = String(asObject(row.payment_data).version || '');
  if (stored && compareVersions(version, stored) < 0) return; // an older event must not close a newer purchase
  const res = await rest(`/rest/v1/pending_upgrades?id=eq.${row.id}&processed=eq.false`, {
    method: 'PATCH',
    headers: headers('return=minimal'),
    body: JSON.stringify({
      processed: true,
      processed_at: new Date().toISOString(),
      payment_data: { ...asObject(row.payment_data), ...(version ? { version } : {}), closed: true },
    }),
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
  /** Kept on a queued guest purchase so the claim can link the Paddle customer (portal access). */
  customerId?: string | null;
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
    await queuePendingUpgrade({ email, plan: 'single_pass', saleId: opts.transactionId, provider: opts.provider, customerId: opts.customerId || null });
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
  /** ISO time the subscription first became past_due (null when it is not past_due). */
  pastDueSince: string | null;
} | null> {
  const base = 'plan_type,subscription_plan,subscription_status,remaining_credits,credits_remaining,credits_balance,single_pass_credits';
  try {
    // past_due_since exists once the 7-day grace migration is applied; an older schema answers 400, so retry without it.
    let result: { ok: boolean; json: unknown } | null = null;
    for (const select of [`${base},past_due_since`, base]) {
      const qs = new URLSearchParams({ select, or: `(id.eq.${userId},user_id.eq.${userId})`, limit: '1' });
      result = await rest(`/rest/v1/profiles?${qs.toString()}`, { method: 'GET', headers: headers() });
      if (result.ok) break;
    }
    if (!result || !result.ok) return null;
    const json = result.json;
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
      pastDueSince: row.past_due_since ? String(row.past_due_since) : null,
    };
  } catch {
    return null;
  }
}
