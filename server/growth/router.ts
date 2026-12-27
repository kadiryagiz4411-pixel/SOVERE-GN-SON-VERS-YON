/**
 * Growth API. All routes are served by api/index.ts.
 * Writes fail closed when the store or flag is unavailable.
 * Referral rewards never touch remaining_credits.
 */
import { randomUUID } from 'node:crypto';
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { readBoundedJson } from '../_lib/requestBody.js';
import { authenticateRequest, type AuthResult } from '../_lib/authUser.js';
import { isVerifiedOwner } from '../_lib/ownerIdentity.js';
import { checkRateLimit, clientAddressKey } from '../_lib/rateLimit.js';
import { emailProviderConfigured, normalizeRecipient, sendTransactionalEmail } from '../_lib/emailDelivery.js';
import { sanitizeSharePayload, isPublicShareId } from '../../src/lib/growth/shareSanitize.js';
import { validateGrowthEvent, conversionRate } from '../../src/lib/growth/events.js';
import { decideAttribution, normalizeInviteCode, rewardGrantDecision } from '../../src/lib/growth/invite.js';
import { isLifecycleTemplate, lifecycleDeliveryDecision, renderLifecycleEmail } from '../../src/lib/growth/emailLifecycle.js';
import { serverGrowthFlags } from './_lib/flags.js';
import { makeInviteCode, makePublicShareId } from './_lib/ids.js';
import {
  countEvents,
  getAttribution,
  getInviteByCode,
  getInviteByUser,
  getShareById,
  getShareByPublicId,
  growthStoreKind,
  listAttributionsForReferrer,
  listPilots,
  listSharesForOwner,
  lookupUserEmail,
  probeSupabaseGrowthSchema,
  saveAttribution,
  saveEmail,
  saveEvent,
  saveInvite,
  savePilot,
  saveReward,
  saveShare,
  updateShare,
  type ShareRecord,
} from './_lib/store.js';

type AuthFn = (req: Request) => Promise<AuthResult>;
let authFn: AuthFn = authenticateRequest;

export function __setGrowthAuth(fn: AuthFn | null): void {
  authFn = fn || authenticateRequest;
}

function unavailable(message: string, status = 503): Response {
  return json({ error: 'growth_unavailable', message }, status);
}

function rateOrReject(req: Request, scope: string, limit: number, windowMs: number): Response | null {
  const decision = checkRateLimit(`growth:${scope}:${clientAddressKey(req)}`, { limit, windowMs });
  if (decision.allowed === false) return json({ error: 'rate_limited', retryAfterSec: decision.retryAfterSec }, 429);
  return null;
}

async function requireUser(req: Request): Promise<Extract<AuthResult, { kind: 'user' }> | Response> {
  const auth = await authFn(req);
  if (auth.kind === 'none' || auth.kind === 'invalid') return json({ error: 'auth_required' }, 401);
  if (auth.kind === 'unavailable') return json({ error: 'auth_unavailable' }, 503);
  if (!auth.emailConfirmed) return json({ error: 'email_unconfirmed' }, 403);
  return auth;
}

function storeReady(): boolean {
  return growthStoreKind() !== 'unconfigured';
}

async function readBody(req: Request): Promise<Record<string, unknown> | Response> {
  const parsed = await readBoundedJson(req, 16 * 1024);
  if (parsed.ok === false) return parsed.response;
  return parsed.body;
}

function expired(record: ShareRecord, now = Date.now()): boolean {
  return Boolean(record.expiresAt && Date.parse(record.expiresAt) <= now);
}

function publicShareView(record: ShareRecord) {
  return {
    publicId: record.publicId,
    status: record.status,
    payload: record.payload,
    expiresAt: record.expiresAt,
    publishedAt: record.publishedAt,
  };
}

function isLive(record: ShareRecord, now = Date.now()): boolean {
  if (record.status !== 'published') return false;
  if (record.expiresAt && Date.parse(record.expiresAt) <= now) return false;
  return true;
}

async function handleStatus(): Promise<Response> {
  const flags = serverGrowthFlags();
  const kind = growthStoreKind();
  let store: 'memory' | 'supabase' | 'unconfigured' = kind;
  let reason: string | undefined;
  if (kind === 'supabase') {
    const ready = await probeSupabaseGrowthSchema();
    if (!ready) {
      store = 'unconfigured';
      reason = 'Growth tables are not available on this database.';
    }
  } else if (kind === 'unconfigured') {
    reason = 'Growth storage is not configured.';
  }
  const operational = store !== 'unconfigured';
  return json({
    ok: operational,
    store,
    flags: {
      ...flags,
      shareReports: flags.shareReports && operational,
      inviteAttribution: flags.inviteAttribution && operational,
      inviteRewards: false,
      growthAnalytics: flags.growthAnalytics && operational,
      emailLifecycle: flags.emailLifecycle && operational,
      b2bPilot: flags.b2bPilot && operational,
    },
    rewardsActive: false,
    emailDelivery: flags.emailLifecycle ? 'not_configured' : 'disabled',
    reason,
  });
}

async function handleEvents(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'events', 60, 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().growthAnalytics || !storeReady()) return unavailable('Growth analytics is not active.');
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const checked = validateGrowthEvent(body);
  if (checked.ok === false) return json({ error: checked.error }, 400);
  const auth = await authFn(req);
  if (auth.kind === 'invalid') return json({ error: 'auth_required' }, 401);
  if (auth.kind === 'unavailable') return json({ error: 'auth_unavailable' }, 503);
  if (auth.kind === 'user' && !auth.emailConfirmed) return json({ error: 'email_unconfirmed' }, 403);
  const userId = auth.kind === 'user' ? auth.userId : null;
  try {
    const saved = await saveEvent(checked.event, userId);
    return json({ ok: true, duplicate: saved === 'duplicate' });
  } catch {
    return unavailable('The event could not be stored.');
  }
}

async function handleReportCreate(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'report-write', 20, 60 * 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().shareReports || !storeReady()) return unavailable('Shareable reports are not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const payload = sanitizeSharePayload(body);
  const days = Number(body.expiresInDays);
  const expiresAt = Number.isFinite(days) && days > 0 && days <= 30
    ? new Date(Date.now() + days * 86_400_000).toISOString()
    : null;
  const record: ShareRecord = {
    id: randomUUID(),
    publicId: makePublicShareId(),
    ownerId: user.userId,
    status: 'draft',
    payload,
    expiresAt,
    createdAt: new Date().toISOString(),
    publishedAt: null,
    revokedAt: null,
  };
  try {
    await saveShare(record);
  } catch {
    return unavailable('The report draft could not be stored.');
  }
  return json({ ok: true, draftId: record.id, preview: payload, expiresAt });
}

async function handleReportPublish(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'report-write', 20, 60 * 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().shareReports || !storeReady()) return unavailable('Shareable reports are not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  if (body.confirm !== true) return json({ error: 'preview_confirmation_required' }, 400);
  const record = await getShareById(String(body.draftId || ''));
  if (!record || record.ownerId !== user.userId) return json({ error: 'not_found' }, 404);
  if (record.status === 'revoked') return json({ error: 'revoked' }, 409);
  if (expired(record)) return json({ error: 'expired' }, 409);
  const refreshingPreview = body.summary !== undefined || body.advisoryLabel !== undefined || body.matched !== undefined || body.missing !== undefined || body.excerpt !== undefined;
  if (record.status === 'draft' && refreshingPreview) {
    record.payload = sanitizeSharePayload(body);
    const days = Number(body.expiresInDays);
    if (Number.isFinite(days) && days > 0 && days <= 30) {
      record.expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
    }
  }
  record.status = 'published';
  record.publishedAt = new Date().toISOString();
  await updateShare(record);
  return json({ ok: true, publicId: record.publicId, urlPath: `/reports/${record.publicId}` });
}

async function handleReportRevoke(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'report-write', 20, 60 * 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().shareReports || !storeReady()) return unavailable('Shareable reports are not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const record = body.draftId
    ? await getShareById(String(body.draftId))
    : await getShareByPublicId(String(body.publicId || ''));
  if (!record || record.ownerId !== user.userId) return json({ error: 'not_found' }, 404);
  record.status = 'revoked';
  record.revokedAt = new Date().toISOString();
  await updateShare(record);
  return json({ ok: true, status: 'revoked' });
}

async function handleReportMine(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'report-read', 60, 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().shareReports || !storeReady()) return unavailable('Shareable reports are not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const rows = await listSharesForOwner(user.userId);
  return json({
    ok: true,
    reports: rows.map((row) => ({
      id: row.id,
      publicId: row.publicId,
      status: row.status,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      preview: row.payload,
    })),
  });
}

async function handleReportPublic(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'report-public', 30, 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().shareReports || !storeReady()) return json({ error: 'not_found' }, 404);
  const url = new URL(req.url);
  const publicId = url.searchParams.get('id') || '';
  if (!isPublicShareId(publicId)) return json({ error: 'not_found' }, 404);
  const record = await getShareByPublicId(publicId);
  if (!record || !isLive(record)) return json({ error: 'not_found' }, 404);
  return json({ ok: true, report: publicShareView(record) });
}

async function handleInviteMe(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'invite-me', 30, 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().inviteAttribution || !storeReady()) return unavailable('Invite attribution is not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  let invite = await getInviteByUser(user.userId);
  if (!invite) {
    for (let attempt = 0; attempt < 4 && !invite; attempt += 1) {
      const candidate = { userId: user.userId, email: user.email, code: makeInviteCode(), createdAt: new Date().toISOString() };
      try {
        await saveInvite(candidate);
        invite = candidate;
      } catch {
        invite = await getInviteByUser(user.userId);
      }
    }
    if (!invite) return unavailable('The invite code could not be stored.');
  } else {
    invite = { ...invite, email: user.email };
  }
  const attributions = await listAttributionsForReferrer(user.userId);
  return json({
    ok: true,
    code: invite.code,
    path: `/invite/${invite.code}`,
    qualifiedRegistrations: attributions.filter((row) => row.status === 'qualified').length,
    rewardsActive: false,
    rewardNote: 'Invite rewards are not active. No credits are granted for invites.',
  });
}

async function handleInvitePreview(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'invite-preview', 30, 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().inviteAttribution || !storeReady()) return json({ error: 'not_found' }, 404);
  const code = normalizeInviteCode(new URL(req.url).searchParams.get('code'));
  if (!code) return json({ error: 'not_found' }, 404);
  const invite = await getInviteByCode(code);
  if (!invite) return json({ error: 'not_found' }, 404);
  return json({ ok: true, valid: true });
}

async function handleInviteAttribute(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'invite-attr', 10, 60 * 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().inviteAttribution || !storeReady()) return unavailable('Invite attribution is not active.');
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const code = normalizeInviteCode(body.code);
  const invite = code ? await getInviteByCode(code) : null;
  const existing = await getAttribution(user.userId);
  let referrerEmail: string | null = invite?.email || null;
  if (invite) {
    const lookedUp = await lookupUserEmail(invite.userId);
    if (!lookedUp.ok) return unavailable('The invite could not be verified.');
    referrerEmail = lookedUp.email || referrerEmail;
  }
  const decision = decideAttribution({
    code,
    referrerUserId: invite?.userId ?? null,
    referredUserId: user.userId,
    referrerEmail,
    referredEmail: user.email,
    alreadyAttributed: Boolean(existing),
    qualifyingEvent: typeof body.qualifyingEvent === 'string' ? body.qualifyingEvent : null,
  });
  if (decision.ok === false) {
    const status = decision.reason === 'already_attributed' ? 409 : 400;
    return json({ error: decision.reason }, status);
  }
  const created = await saveAttribution({
    referredUserId: user.userId,
    referrerUserId: invite!.userId,
    code: code!,
    status: 'qualified',
    qualifyingEvent: 'registration_completed',
    createdAt: new Date().toISOString(),
  });
  if (created === 'duplicate') return json({ error: 'already_attributed' }, 409);
  const reward = rewardGrantDecision({
    rewardsFlag: serverGrowthFlags().inviteRewards,
    qualifyingEvent: 'registration_completed',
    alreadyRewarded: false,
  });
  try {
    await saveReward({
      id: randomUUID(),
      referrerUserId: invite!.userId,
      referredUserId: user.userId,
      qualifyingEvent: 'registration_completed',
      eligible: reward.eligible,
      granted: false,
      reason: reward.reason,
      createdAt: new Date().toISOString(),
    });
  } catch {
    /* Qualification is already stored. Rewards stay ungranted either way. */
  }
  return json({ ok: true, status: 'qualified', rewardGranted: false });
}

async function handleRewardGrant(req: Request): Promise<Response> {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  return json({
    error: 'rewards_inactive',
    granted: false,
    message: 'Invite rewards cannot be granted from the client and are not applied to remaining_credits.',
  }, 403);
}

async function handlePilot(req: Request): Promise<Response> {
  const limited = rateOrReject(req, 'pilot', 5, 60 * 60_000);
  if (limited) return limited;
  if (!serverGrowthFlags().b2bPilot || !storeReady()) return unavailable('Pilot requests are not active.');
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const organization = String(body.organization ?? '').trim().slice(0, 120);
  const contactEmail = String(body.contactEmail ?? '').trim().toLowerCase().slice(0, 160);
  const role = String(body.role ?? '').trim().slice(0, 80);
  const notes = String(body.notes ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (organization.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    return json({ error: 'invalid_request' }, 400);
  }
  try {
    await savePilot({
      id: randomUUID(),
      organization,
      contactEmail,
      role,
      notes,
      status: 'received',
      createdAt: new Date().toISOString(),
    });
  } catch {
    return unavailable('The pilot request could not be stored.');
  }
  return json({ ok: true, status: 'received' });
}

async function handleEmailQueue(req: Request): Promise<Response> {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  if (!isVerifiedOwner(user.email, user.emailConfirmed)) return json({ error: 'forbidden' }, 403);
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const template = String(body.template || '');
  if (!isLifecycleTemplate(template)) return json({ error: 'unknown_template' }, 400);
  const key = String(body.idempotencyKey || '').slice(0, 120);
  if (!key) return json({ error: 'idempotency_required' }, 400);
  const rendered = renderLifecycleEmail(template, { firstName: typeof body.firstName === 'string' ? body.firstName : undefined });
  const decision = lifecycleDeliveryDecision({
    flagEnabled: serverGrowthFlags().emailLifecycle,
    providerConfigured: emailProviderConfigured(),
    duplicate: false,
    unsubscribed: false,
  });
  if (storeReady()) {
    const saved = await saveEmail({
      idempotencyKey: key,
      template,
      status: decision,
      createdAt: new Date().toISOString(),
    });
    if (saved === 'duplicate') return json({ ok: true, status: 'suppressed_duplicate', sent: false });
  }
  const recipient = normalizeRecipient(body.recipient);
  if (decision !== 'queued_unsent' || !recipient) {
    return json({ ok: true, status: decision, sent: false, delivered: false, preview: rendered });
  }
  const sent = await sendTransactionalEmail({
    to: recipient,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    idempotencyKey: key,
    tags: { template },
  });
  return json({
    ok: sent.outcome === 'accepted',
    status: sent.outcome,
    sent: false,
    delivered: false,
    accepted: sent.outcome === 'accepted',
  });
}

async function handleAdminMetrics(req: Request): Promise<Response> {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  if (!isVerifiedOwner(user.email, user.emailConfirmed)) return json({ error: 'forbidden' }, 403);
  if (!serverGrowthFlags().growthAnalytics || !storeReady()) {
    return json({
      ok: true,
      available: false,
      message: 'Growth analytics has no stored events yet.',
      metrics: null,
    });
  }
  const counted = await countEvents();
  if (!counted) {
    return json({ ok: true, available: false, message: 'Event counts are unavailable.', metrics: null });
  }
  const counts = counted.counts;
  const landing = counts.landing_viewed || 0;
  const pricingViews = counts.pricing_viewed || 0;
  const registered = counts.registration_completed || 0;
  const onboarded = counts.onboarding_completed || 0;
  const analysesStarted = counts.first_job_analysis_started || 0;
  const activated = counts.first_analysis_completed || 0;
  const proposalStarts = counts.proposal_improvement_started || 0;
  const cvOptStarts = counts.cv_optimization_started || 0;
  const checkoutStarted = counts.checkout_initiated || 0;
  const pilots = await listPilots();
  const notes = [
    'Visitor totals are unavailable: there is no reliable unconsented visitor counter.',
    'Counts below are consented first-party events only.',
    'checkout_completed is not accepted from the browser. Verified paid conversion is unavailable until billing events are read from the billing ledger.',
    'Monthly recurring revenue is unavailable here because this dashboard does not invent billing totals.',
  ];
  if (counted.truncated) notes.push('Event counts stopped at the safe read limit and may be incomplete.');
  return json({
    ok: true,
    available: true,
    source: 'growth_events',
    notes,
    metrics: {
      consentedLandingViews: landing,
      pricingViews,
      registrations: registered,
      registrationRateFromConsentedLandings: conversionRate(registered, landing),
      onboardingCompletions: onboarded,
      firstJobAnalysesStarted: analysesStarted,
      firstAnalysisCompletions: activated,
      activationRateFromRegistrations: conversionRate(activated, registered),
      proposalImprovementsStarted: proposalStarts,
      cvOptimizationsStarted: cvOptStarts,
      checkoutInitiations: checkoutStarted,
      checkoutInitiationRateFromRegistrations: conversionRate(checkoutStarted, registered),
      verifiedPaidConversions: counts.checkout_completed ? counts.checkout_completed : null,
      monthlyRecurringRevenue: null,
      cancellations: counts.subscription_cancelled || 0,
      returningUsers: counts.user_returned || 0,
      inviteRegistrations: counts.invite_registration_completed || 0,
      sharedReportViews: counts.shared_report_viewed || 0,
      pilotRequests: pilots.length,
      eventCounts: counts,
    },
  });
}

async function handleAdminPilots(req: Request): Promise<Response> {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  if (!isVerifiedOwner(user.email, user.emailConfirmed)) return json({ error: 'forbidden' }, 403);
  const pilots = await listPilots();
  return json({
    ok: true,
    requests: pilots.map((row) => ({
      id: row.id,
      organization: row.organization,
      role: row.role,
      status: row.status,
      createdAt: row.createdAt,
    })),
  });
}

function routePath(req: Request): string {
  const url = new URL(req.url);
  const raw = url.searchParams.get('__route') || url.pathname;
  return raw.replace(/\/$/, '') || '/';
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  const path = routePath(req);
  try {
    if (path === '/api/growth/status' && (req.method === 'GET' || req.method === 'HEAD')) return handleStatus();
    if (path === '/api/growth/events' && req.method === 'POST') return handleEvents(req);
    if (path === '/api/growth/reports' && req.method === 'POST') return handleReportCreate(req);
    if (path === '/api/growth/reports/publish' && req.method === 'POST') return handleReportPublish(req);
    if (path === '/api/growth/reports/revoke' && req.method === 'POST') return handleReportRevoke(req);
    if (path === '/api/growth/reports/mine' && req.method === 'GET') return handleReportMine(req);
    if (path === '/api/growth/reports/public' && req.method === 'GET') return handleReportPublic(req);
    if (path === '/api/growth/invite/me' && req.method === 'GET') return handleInviteMe(req);
    if (path === '/api/growth/invite/preview' && req.method === 'GET') return handleInvitePreview(req);
    if (path === '/api/growth/invite/attribute' && req.method === 'POST') return handleInviteAttribute(req);
    if (path === '/api/growth/rewards/grant' && req.method === 'POST') return handleRewardGrant(req);
    if (path === '/api/growth/pilot' && req.method === 'POST') return handlePilot(req);
    if (path === '/api/growth/email/queue' && req.method === 'POST') return handleEmailQueue(req);
    if (path === '/api/growth/admin/metrics' && req.method === 'GET') return handleAdminMetrics(req);
    if (path === '/api/growth/admin/pilots' && req.method === 'GET') return handleAdminPilots(req);
    return json({ error: 'not_found' }, 404);
  } catch {
    return json({ error: 'growth_error' }, 500);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
