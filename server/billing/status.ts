/**
 * GET /api/billing/status
 * Post-checkout polling after a Paddle transaction settles.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { firstEnv } from '../_lib/env.js';
import { asRecord, fetchPaddleTransaction } from '../_lib/paddle.js';
import { readEntitlements } from '../_lib/billingFulfill.js';
import { checkRateLimit, clientAddressKey } from '../_lib/rateLimit.js';
import { safeErrorMessage } from '../_lib/safeLog.js';
import { isInPastDueGrace, isLapsedStatus, pastDueGraceEndsAt } from '../_lib/subscriptionPolicy.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

function bearerToken(req: Request): string {
  return (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
}

async function callerUser(req: Request): Promise<{ id: string; email: string } | null> {
  const token = bearerToken(req);
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!token || !supabaseUrl || !anon) return null;
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!res.ok) return null;
  const user = asRecord(await res.json());
  const id = String(user.id || '');
  if (!id) return null;
  if (!user.email_confirmed_at && !user.confirmed_at) return null;
  return { id, email: String(user.email || '').trim().toLowerCase() };
}

function paidStatus(status: string): boolean {
  return /paid|completed|billed|ready/i.test(status);
}

/** A signed-in caller may learn a transaction status only when checkout bound that transaction to them. */
function transactionBelongsToCaller(
  transaction: Record<string, unknown>,
  user: { id: string; email: string },
): boolean {
  const custom = asRecord(transaction.custom_data);
  const claimedId = String(custom.user_id || custom.userId || '').trim();
  if (claimedId) return claimedId === user.id;
  const claimedEmail = String(custom.email || '').trim().toLowerCase();
  if (claimedEmail) return Boolean(user.email) && claimedEmail === user.email;
  return false;
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const url = new URL(req.url);
    const checkoutId = url.searchParams.get('checkout_id') || url.searchParams.get('checkoutId') || url.searchParams.get('_ptxn') || '';
    const user = await callerUser(req);
    const limit = checkRateLimit(`billing-status:${user?.id || clientAddressKey(req)}`, { limit: 60, windowMs: 60_000 });
    if (!limit.allowed) {
      return json({
        activating: true,
        ready: false,
        signedIn: Boolean(user),
        transactionStatus: null,
        message: 'Too many payment-status checks. Please wait a moment and try again.',
      }, 429);
    }

    if (!user) {
      return json({
        activating: true,
        ready: false,
        signedIn: false,
        transactionStatus: null,
        message: 'Sign in to check payment status.',
      });
    }

    let transactionStatus = '';
    if (checkoutId) {
      const transaction = await fetchPaddleTransaction(checkoutId);
      if (transaction && transactionBelongsToCaller(transaction, user)) {
        transactionStatus = String(transaction.status || '');
      }
    }

    const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
    const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
    if (supabaseUrl && anon) {
      try {
        await fetch(`${supabaseUrl}/rest/v1/rpc/claim_pending_pass_grants`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearerToken(req)}`,
            apikey: anon,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ user_id_input: user.id, email_input: user.email || null }),
        });
      } catch {
        /* claim is best-effort during poll */
      }
    }

    const entitlements = await readEntitlements(user.id);
    const pass = entitlements?.singlePassCredits ?? 0;
    const remaining = entitlements?.remainingCredits ?? 0;
    const plan = String(entitlements?.planType || 'free').toLowerCase();
    const lapsed = isLapsedStatus(entitlements?.subscriptionStatus, entitlements?.pastDueSince);
    const graceEndsAt = isInPastDueGrace(entitlements?.subscriptionStatus, entitlements?.pastDueSince)
      ? pastDueGraceEndsAt(entitlements?.pastDueSince)?.toISOString() ?? null
      : null;
    const paid = plan !== 'free' && plan !== '' && plan !== 'none' && plan !== 'trial' && !lapsed;
    // A canceled / past_due subscription must not look like an active plan just because credits remain.
    const ready = pass > 0 || (!lapsed && (remaining > 0 || paid));
    const transactionPaid = paidStatus(transactionStatus);

    return json({
      activating: !ready && !lapsed,
      ready,
      signedIn: true,
      planType: entitlements?.planType || 'free',
      remainingCredits: remaining,
      singlePassCredits: pass,
      subscriptionStatus: entitlements?.subscriptionStatus || 'active',
      pastDueGraceEndsAt: graceEndsAt,
      transactionStatus: transactionStatus || null,
      transactionPaid,
      message: graceEndsAt ? 'Your last payment failed. Your plan stays active until the grace period ends; update your payment method.' : ready ? 'Your plan is active.' : lapsed ? 'Your subscription is not active.' : 'Activating your plan...',
    });
  } catch (err) {
    console.error('[billing/status]', safeErrorMessage(err));
    return json({ activating: true, ready: false, message: 'Activating your plan...' }, 200);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
