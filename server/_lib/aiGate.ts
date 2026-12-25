import { randomUUID } from 'node:crypto';
import { jsonNoStore } from './cors.js';
import { AI_BUSY_MESSAGE, isUsableCustomApiKey } from './openai.js';
import { authenticateRequest } from './authUser.js';
import {
  AI_POLICIES, GUEST_IP_DAILY, IP_RATE, SERVER_COST_PER_ACTION,
  type AiOperation, type AiPolicy,
} from './aiPolicy.js';
import { checkRateLimit, clientAddressKey, type RateLimitDecision } from './rateLimit.js';
import { readBoundedJson } from './requestBody.js';
import { OperationRejectedError } from './operationRoute.js';
import {
  claimGuestAction, guestCanUse, guestConfigErrorPayload, guestLimitPayload, guestPeekHeaders,
  guestPublicFields, guestSuccessHeaders, inspectGuestQuota, logGuestConfigError, withGuestHeaders,
  type GuestKind,
} from './guestQuota.js';
import {
  isByokEligible, isB2BEntitled, isEliteEntitled, isProPlusEntitled, loadProfile, reserveAiAction, settleAiAction,
} from './aiCredits.js';
import { isVerifiedOwner } from './ownerIdentity.js';
import { safeErrorMessage } from './safeLog.js';

/**
 * One gate in front of every AI route. In this order it:
 *   1. rate limits the caller address (before any identity or database call),
 *   2. reads the body within a hard size bound,
 *   3. resolves the operation and its server-owned policy,
 *   4. verifies the bearer token with Supabase Auth (never downgrading a bad
 *      token to guest),
 *   5. applies the guest quota or the per-user limits,
 *   6. checks entitlements and atomically reserves credits for paid actions,
 * and after the route has produced its response it settles the reservation:
 * committed only for a genuine AI result, refunded for provider failure or any
 * fallback/template output.
 */
export type GateOptions = {
  operation: AiOperation | ((body: Record<string, unknown>) => AiOperation);
  /** Hard read limit for the body before the operation is known. */
  readLimitBytes?: number;
  /** Let the route attach guest cookies/fields itself (parse-dom). */
  manageGuestResponse?: boolean;
  /**
   * Overrides which guest allowance (cv or proposal) a successful call spends,
   * or null for none (parse-dom scoreOnly). Defaults to the policy's guestKind.
   */
  guestKind?: (body: Record<string, unknown>) => GuestKind | null;
  /**
   * A plan this route is reserved for. Guests get 401 auth_required; a signed-in caller below the plan gets 403 elite_required;
   * an unreadable profile is 503 entitlement_unavailable. Checked right after identity and the owner test and BEFORE the credit
   * reservation, BYOK handling and the model call, so a refused request is never charged.
   */
  requiredPlan?: 'elite';
};

export type GateContext = {
  ok: true;
  body: Record<string, unknown>;
  policy: AiPolicy;
  principal: 'user' | 'guest';
  userId: string | null;
  email: string;
  quota: ReturnType<typeof inspectGuestQuota>;
  requestId: string;
  charge: {
    reserved: boolean;
    exempt: boolean;
    creditsCharged: number;
    usedFreeAllowance: boolean;
    remaining: number | null;
  };
  /** Settle the reservation and decorate the response. */
  finish(res: Response): Promise<Response>;
};

export type GateDenied = { ok: false; response: Response };

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,80}$/;

function requestIdFrom(req: Request): string {
  const raw = (req.headers.get('idempotency-key') || req.headers.get('x-request-id') || '').trim();
  return REQUEST_ID_RE.test(raw) ? raw : randomUUID();
}

function deny(input: RateLimitDecision): Response {
  const decision = input as { allowed: false; retryAfterSec: number; reason: 'limit' | 'error' };
  if (decision.reason === 'error') {
    return jsonNoStore({ error: 'rate_limit_unavailable', message: 'Please try again shortly.' }, 503, { 'Retry-After': String(decision.retryAfterSec) });
  }
  return jsonNoStore(
    { error: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.', retryAfterSec: decision.retryAfterSec },
    429,
    { 'Retry-After': String(decision.retryAfterSec) },
  );
}

/** A response is a genuine, billable AI result only when no fallback marker is present. */
async function isGenuineAiResult(res: Response): Promise<{ genuine: boolean; json: Record<string, unknown> | null }> {
  if (res.status !== 200) return { genuine: false, json: null };
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) return { genuine: false, json: null };
  const json = await res.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (!json || typeof json !== 'object') return { genuine: false, json: null };
  const genuine = json.success !== false
    && !json.error
    && json.fallback !== true
    && json.aiGenerated !== false
    && json.discarded !== true
    && json.source !== 'template'
    && json.source !== 'heuristic';
  return { genuine, json };
}

export async function openAiGate(req: Request, options: GateOptions): Promise<GateContext | GateDenied> {
  // 1. Address-level flood protection, before any identity or database call.
  const ip = clientAddressKey(req);
  const ipDecision = checkRateLimit(`ip:${ip}`, IP_RATE);
  if (!ipDecision.allowed) return { ok: false, response: deny(ipDecision) };

  // 2. Bounded body.
  const readLimit = options.readLimitBytes
    ?? (typeof options.operation === 'string' ? AI_POLICIES[options.operation].maxBodyBytes : 128 * 1024);
  const read = await readBoundedJson(req, readLimit);
  if (read.ok === false) return { ok: false, response: read.response };
  const body = read.body;

  // 3. Operation and policy are resolved on the server.
  // A resolver may refuse a request that names an unknown or conflicting
  // operation. That is answered with a 400 here, before authentication, before
  // any reservation and before any model call: nothing is charged, and the
  // request is never served as a different (cheaper) operation.
  let operation: AiOperation;
  try {
    operation = typeof options.operation === 'function' ? options.operation(body) : options.operation;
  } catch (error: unknown) {
    if (error instanceof OperationRejectedError) {
      return { ok: false, response: jsonNoStore({ error: error.code, message: error.message }, error.status) };
    }
    throw error;
  }
  const policy = AI_POLICIES[operation];
  if (!policy) return { ok: false, response: jsonNoStore({ error: 'unsupported_operation' }, 400) };
  if (read.bytes > policy.maxBodyBytes) {
    return {
      ok: false,
      response: jsonNoStore({ error: 'payload_too_large', message: 'The request is too large.', maxBytes: policy.maxBodyBytes }, 413),
    };
  }

  // 4. Identity. A rejected token is never treated as a guest.
  const auth = await authenticateRequest(req);
  if (auth.kind === 'invalid') {
    return { ok: false, response: jsonNoStore({ error: 'invalid_token', message: 'Your session is not valid. Please sign in again.' }, 401) };
  }
  if (auth.kind === 'unavailable') {
    return { ok: false, response: jsonNoStore({ error: 'auth_unavailable', message: 'Sign-in could not be verified right now. Please try again.' }, 503) };
  }

  const requestId = requestIdFrom(req);
  const guestKind: GuestKind | null = options.guestKind ? options.guestKind(body) : policy.guestKind;
  const countsGuest = guestKind !== null;
  const manageGuest = options.manageGuestResponse !== false;

  // 5a. Anonymous caller.
  if (auth.kind === 'none') {
    if (!policy.guestAllowed || options.requiredPlan || operation === 'optimize_proposal') {
      return { ok: false, response: jsonNoStore({ error: 'auth_required', message: 'Please sign in to use this feature.' }, 401) };
    }
    const quota = inspectGuestQuota(req, false);
    if (quota.misconfigured) {
      // A deployment problem, reported as one. It names the variable, never its value.
      logGuestConfigError(quota.secretStatus);
      return { ok: false, response: jsonNoStore(guestConfigErrorPayload(quota.secretStatus), 503) };
    }
    if (guestKind && !guestCanUse(quota, guestKind)) {
      return { ok: false, response: jsonNoStore(guestLimitPayload(quota, guestKind), 401, guestPeekHeaders(req, quota)) };
    }
    const rate = checkRateLimit(`guest-op:${operation}:${ip}`, policy.userRate);
    if (!rate.allowed) return { ok: false, response: deny(rate) };
    if (!countsGuest && policy.guestFreeDaily) {
      const freeDaily = checkRateLimit(`guest-free-day:${operation}:${ip}`, policy.guestFreeDaily);
      if (!freeDaily.allowed) return { ok: false, response: deny(freeDaily) };
    }
    let releaseClaim: (() => void) | null = null;
    if (guestKind) {
      const daily = checkRateLimit(`guest-day:${ip}`, GUEST_IP_DAILY);
      if (!daily.allowed) {
        // The address ceiling is a flood limit, not this visitor's allowance: say so.
        const retryAfterSec = (daily as { retryAfterSec?: number }).retryAfterSec ?? 3600;
        return {
          ok: false,
          response: jsonNoStore({
            error: 'guest_ip_limit',
            message: 'Too many free generations have been made from this network today. Sign in to continue, or try again later.',
            retryAfterSec,
          }, 429, { 'Retry-After': String(retryAfterSec) }),
        };
      }
      // One guest cannot spend the same allowance twice with two parallel requests.
      releaseClaim = claimGuestAction(quota.id, guestKind);
      if (!releaseClaim) {
        return {
          ok: false,
          response: jsonNoStore({
            error: 'guest_busy',
            message: 'Your previous request is still being processed. Please wait for it to finish.',
          }, 409, guestPeekHeaders(req, quota)),
        };
      }
    }
    const charge = { reserved: false, exempt: false, creditsCharged: 0, usedFreeAllowance: false, remaining: null };
    const guestBody = { ...body };
    delete guestBody.customApiKey;
    return {
      ok: true, body: guestBody, policy, principal: 'guest', userId: null, email: '', quota, requestId, charge,
      finish: async (res) => {
        try {
          if (!manageGuest) return res;
          const { genuine } = await isGenuineAiResult(res);
          if (genuine && guestKind) {
            return decorate(withGuestHeaders(res, guestSuccessHeaders(req, quota, guestKind)), guestPublicFields(quota, guestKind));
          }
          return withGuestHeaders(res, guestPeekHeaders(req, quota));
        } finally {
          releaseClaim?.();
        }
      },
    };
  }

  // 5b. Verified user.
  const { userId, email, emailConfirmed } = auth;
  if (!emailConfirmed) {
    return { ok: false, response: jsonNoStore({ error: 'email_unconfirmed', message: 'Confirm your email before using this feature.' }, 403) };
  }
  const rate = checkRateLimit(`user-op:${operation}:${userId}`, policy.userRate);
  if (!rate.allowed) return { ok: false, response: deny(rate) };

  const owner = isVerifiedOwner(email, emailConfirmed);
  if (options.requiredPlan === 'elite' && !owner) {
    const loadedPlan = await loadProfile(userId);
    if (loadedPlan.ok === false) {
      return { ok: false, response: loadedPlan.reason === 'no_profile'
        ? jsonNoStore({ error: 'profile_not_found', message: 'Your account profile could not be found.' }, 403)
        : jsonNoStore({ error: 'entitlement_unavailable', message: 'Your plan could not be verified right now. Please try again.' }, 503) };
    }
    if (!isEliteEntitled(loadedPlan.row, email, emailConfirmed)) {
      return { ok: false, response: jsonNoStore({ error: 'elite_required', message: 'The Multi-job proposal workspace is part of the Elite plan and above. Single proposals are available on the Proposal screen.' }, 403) };
    }
  }
  if (operation === 'optimize_proposal' && !owner) {
    const type = String(body.optimizationType || body.type || '').toLowerCase();
    const eliteType = type === 'decision-maker' || type === 'outreach-messages' || type === 'full-strategy';
    const loadedPlan = await loadProfile(userId);
    if (loadedPlan.ok === false) {
      return { ok: false, response: loadedPlan.reason === 'no_profile'
        ? jsonNoStore({ error: 'profile_not_found', message: 'Your account profile could not be found.' }, 403)
        : jsonNoStore({ error: 'entitlement_unavailable', message: 'Your plan could not be verified right now. Please try again.' }, 503) };
    }
    if (eliteType && !isEliteEntitled(loadedPlan.row, email, emailConfirmed)) {
      return { ok: false, response: jsonNoStore({ error: 'elite_required', message: 'This tool is part of the Elite plan and above.' }, 403) };
    }
    if (!eliteType && !isProPlusEntitled(loadedPlan.row, email, emailConfirmed)) {
      return { ok: false, response: jsonNoStore({ error: 'pro_plus_required', message: 'This tool is part of the Pro plan and above.' }, 403) };
    }
  }
  if (policy.nonProPlusDaily && !owner) {
    const loaded = await loadProfile(userId);
    const entitled = loaded.ok === true && isProPlusEntitled(loaded.row, email, emailConfirmed);
    if (!entitled) {
      const trial = checkRateLimit(`user-trial-day:${operation}:${userId}`, policy.nonProPlusDaily);
      if (!trial.allowed) {
        return { ok: false, response: jsonNoStore({ error: 'pro_plus_required', message: 'This feature is part of the Pro plan and above. Your free trial for today is used up.' }, 403) };
      }
    }
  }
  // Must mirror resolveRequestApiKey: a key the model client would ignore is not a BYOK key.
  const customKeyPresent = isUsableCustomApiKey(body.customApiKey);
  const needsProfile = !owner && (policy.credits > 0 || policy.requiresB2B);
  const sanitized: Record<string, unknown> = { ...body };
  let byokExempt = false;

  const storedByokKey = (row: Record<string, unknown>): string => {
    const raw = String(row.encrypted_openai_key || row.custom_openai_key || '').trim();
    return isUsableCustomApiKey(raw) ? raw : '';
  };

  const applyByok = async (): Promise<void> => {
    if (owner) return;
    const loaded = await loadProfile(userId);
    if (loaded.ok !== true || !isByokEligible(loaded.row)) {
      delete sanitized.customApiKey;
      return;
    }
    if (!customKeyPresent) {
      const stored = storedByokKey(loaded.row);
      if (stored) sanitized.customApiKey = stored;
      else delete sanitized.customApiKey;
    }
  };

  if (policy.requiresB2B && !owner) {
    const loaded = await loadProfile(userId);
    if (loaded.ok === false) {
      return { ok: false, response: loaded.reason === 'no_profile'
        ? jsonNoStore({ error: 'profile_not_found', message: 'Your account profile could not be found.' }, 403)
        : jsonNoStore({ error: 'entitlement_unavailable', message: 'Your plan could not be verified right now. Please try again.' }, 503) };
    }
    if (!isB2BEntitled(loaded.row, email, emailConfirmed)) {
      return { ok: false, response: jsonNoStore({ error: 'b2b_required', message: 'This feature requires an Enterprise plan or an active trial.' }, 403) };
    }
  }

  const charge: GateContext['charge'] = { reserved: false, exempt: false, creditsCharged: 0, usedFreeAllowance: false, remaining: null };

  if (!owner && policy.credits === 0) {
    await applyByok();
  }

  if (policy.credits > 0) {
    if (owner) {
      charge.exempt = true;
    } else if (needsProfile) {
      const loaded = await loadProfile(userId);
      if (loaded.ok === false) {
        return { ok: false, response: loaded.reason === 'no_profile'
          ? jsonNoStore({ error: 'profile_not_found', message: 'Your account profile could not be found.' }, 403)
          : jsonNoStore({ error: 'billing_unavailable', message: 'Credits could not be verified right now. Please try again.' }, 503) };
      }
      if (String(loaded.row.subscription_status || '').toLowerCase() === 'paused') {
        return { ok: false, response: jsonNoStore({ error: 'account_paused', message: 'Your account is paused. Unpause it to run AI actions.' }, 403) };
      }
      if (isByokEligible(loaded.row) && !isUsableCustomApiKey(sanitized.customApiKey)) {
        const stored = storedByokKey(loaded.row);
        if (stored) sanitized.customApiKey = stored;
      }
      byokExempt = isUsableCustomApiKey(sanitized.customApiKey) && isByokEligible(loaded.row);
      if (byokExempt) {
        charge.exempt = true;
      } else {
        // The client may not decide that a request is free or uses its own key.
        delete sanitized.customApiKey;
        const kind = policy.freeAllowanceKind || 'generic';
        const reserved = await reserveAiAction({ userId, requestId, kind, credits: SERVER_COST_PER_ACTION });
        if (reserved.ok === false) {
          switch (reserved.code) {
            case 'insufficient':
              if (reserved.lapsed) {
                // Canceled / past_due / unpaid / expired: monthly credits are not spendable (subscriptionPolicy.ts).
                return { ok: false, response: jsonNoStore({
                  error: 'Your subscription is not active. Renew it to use your monthly credits.',
                  code: 'subscription_lapsed',
                  required: SERVER_COST_PER_ACTION,
                  available: reserved.remaining,
                }, 402) };
              }
              return { ok: false, response: jsonNoStore({
                error: `Insufficient credits. Required: ${SERVER_COST_PER_ACTION}`,
                code: 'insufficient_credits',
                required: SERVER_COST_PER_ACTION,
                available: reserved.remaining,
              }, 402) };
            case 'replay':
              return { ok: false, response: jsonNoStore({ error: 'duplicate_request', message: 'This request was already processed. Start a new request to try again.' }, 409) };
            case 'no_profile':
              return { ok: false, response: jsonNoStore({ error: 'profile_not_found', message: 'Your account profile could not be found.' }, 403) };
            default:
              return { ok: false, response: jsonNoStore({ error: 'billing_unavailable', message: 'Credits could not be verified right now. Please try again.' }, 503) };
          }
        }
        charge.reserved = true;
        charge.creditsCharged = reserved.creditsCharged;
        charge.usedFreeAllowance = reserved.usedFreeAllowance;
        charge.remaining = reserved.remaining;
      }
    }
  }

  const quota = inspectGuestQuota(req, true);
  return {
    ok: true, body: sanitized, policy, principal: 'user', userId, email, quota, requestId, charge,
    finish: async (res) => {
      const { genuine, json } = await isGenuineAiResult(res);
      let settled = { ...charge };
      if (charge.reserved) {
        const ok = await settleAiAction({ userId, requestId, outcome: genuine ? 'commit' : 'refund' });
        if (!ok) console.error('[ai-gate] settle failed', { op: operation, outcome: genuine ? 'commit' : 'refund' });
        if (!genuine) settled = { ...charge, creditsCharged: 0, usedFreeAllowance: false };
      }
      if (policy.credits > 0 && json) {
        return decorate(res, {
          creditsCharged: genuine ? settled.creditsCharged : 0,
          usedFreeAllowance: genuine ? settled.usedFreeAllowance : false,
          ...(genuine && settled.remaining !== null ? { creditsRemaining: settled.remaining } : {}),
          requestId,
        });
      }
      return res;
    },
  };
}

async function decorate(res: Response, extra: Record<string, unknown>): Promise<Response> {
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json') || Object.keys(extra).length === 0) return res;
  const json = await res.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (!json || typeof json !== 'object' || Array.isArray(json)) return res;
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify({ ...json, ...extra }), { status: res.status, statusText: res.statusText, headers });
}

/**
 * Hard ceiling for one gated handler. Every route is deployed with a 60 s function
 * limit; if the platform killed the function mid-request, `finish` would never run and
 * the reservation would stay open until the stale-reservation sweep. Answering before
 * the platform does means the reservation is always settled (refunded, because a
 * timeout is not a genuine AI result) while the function is still alive.
 */
export const HANDLER_DEADLINE_MS = 52_000;

class HandlerDeadlineError extends Error {}

/** Run a route handler behind the gate; a throw or a deadline refunds and answers a safe error. */
export async function runWithGate(
  req: Request,
  options: GateOptions,
  handler: (ctx: GateContext) => Promise<Response>,
  deadlineMs: number = HANDLER_DEADLINE_MS,
): Promise<Response> {
  const gate = await openAiGate(req, options);
  if (gate.ok === false) return gate.response;
  let res: Response;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HandlerDeadlineError('deadline')), deadlineMs);
    });
    res = await Promise.race([handler(gate), deadline]);
  } catch (error: unknown) {
    if (error instanceof HandlerDeadlineError) {
      console.error('[ai-gate] handler deadline exceeded');
      res = jsonNoStore({ success: false, error: 'ai_timeout', message: AI_BUSY_MESSAGE }, 504);
    } else {
      console.error('[ai-gate] handler threw', safeErrorMessage((error as { message?: string })?.message || 'error'));
      res = jsonNoStore({ success: false, error: AI_BUSY_MESSAGE }, 500);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  return gate.finish(res);
}
