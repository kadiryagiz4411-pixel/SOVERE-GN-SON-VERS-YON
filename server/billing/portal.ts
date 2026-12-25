/**
 * POST /api/billing/portal
 * Opens a Paddle customer portal session for the signed-in account.
 */
import { preflight, json } from '../_lib/cors.js';
import { SUPPORT_CONTACT_PATH } from '../_lib/support.js';
import { exposeApi } from '../_lib/http.js';
import { firstEnv, missingNames } from '../_lib/env.js';
import { createPaddlePortalUrl, paddleConfigured } from '../_lib/paddle.js';
import { safeErrorMessage } from '../_lib/safeLog.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

async function caller(req: Request): Promise<{ id: string } | 'unconfirmed' | null> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!token || !supabaseUrl || !anon) return null;
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => ({})) as { id?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
  if (!user.id) return null;
  if (!user.email_confirmed_at && !user.confirmed_at) return 'unconfirmed';
  return { id: user.id };
}

async function profileBillingIds(userId: string): Promise<{ customerId: string; subscriptionId: string }> {
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const key = firstEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !key) return { customerId: '', subscriptionId: '' };
  const qs = new URLSearchParams({
    select: 'paddle_customer_id,paddle_subscription_id',
    or: `(id.eq.${userId},user_id.eq.${userId})`,
    limit: '1',
  });
  const res = await fetch(`${supabaseUrl}/rest/v1/profiles?${qs.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  // A failed lookup is an upstream error (502), not "no customer yet" (409).
  if (!res.ok) throw new Error(`profile lookup failed (${res.status})`);
  const rows = await res.json().catch(() => []) as Array<{ paddle_customer_id?: string; paddle_subscription_id?: string }>;
  const row = rows[0] || {};
  return {
    customerId: String(row.paddle_customer_id || ''),
    subscriptionId: String(row.paddle_subscription_id || ''),
  };
}

/** Names (never values) of the server configuration the portal needs and does not have. */
function missingPortalConfig(): string[] {
  return missingNames([
    ['SUPABASE_URL', firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL')],
    ['SUPABASE_ANON_KEY', firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY')],
    ['SUPABASE_SERVICE_ROLE_KEY', firstEnv('SUPABASE_SERVICE_ROLE_KEY')],
  ]);
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // The session is verified FIRST. Only when the settings needed to verify it are absent is a 503 returned before it
  // (a missing server setting is named, not reported as a misleading 401). Everything else waits for a valid session.
  const authMissing = missingPortalConfig().filter((name) => name !== 'SUPABASE_SERVICE_ROLE_KEY');
  if (authMissing.length > 0) return notConfigured(missingPortalConfig());

  try {
    return await openPortal(req);
  } catch (err) {
    console.error('[portal] upstream failure', safeErrorMessage(err));
    return json({ error: 'Could not open the billing portal. Open the Contact page and we will help.', supportPath: SUPPORT_CONTACT_PATH }, 502);
  }
}

function notConfigured(missing: string[]): Response {
  console.error('[portal] server configuration missing:', missing.join(', '));
  return json({ error: 'Billing portal is not configured on the server.', code: 'server_not_configured', missing, supportPath: SUPPORT_CONTACT_PATH }, 503);
}

async function openPortal(req: Request): Promise<Response> {
  // 1. Who is asking: the Supabase session in the Authorization header. Nothing in the body or query is read.
  const user = await caller(req);
  if (user === 'unconfirmed') return json({ error: 'Confirm your email before managing billing.', code: 'email_unconfirmed' }, 403);
  if (!user) return json({ error: 'Sign in to manage billing.' }, 401);
  const missing = missingPortalConfig();
  if (missing.length > 0) return notConfigured(missing);
  if (!paddleConfigured()) {
    return json({
      error: 'Billing portal is not configured yet. Open the Contact page for billing help.',
      supportPath: SUPPORT_CONTACT_PATH,
    }, 503);
  }

  // 2. Which Paddle customer: resolved server-side from that user's own profile row, never from the request.
  const ids = await profileBillingIds(user.id);
  if (!ids.customerId) {
    return json({
      error: 'No Paddle customer is linked to this account yet. Complete checkout first, or open the Contact page.',
      supportPath: SUPPORT_CONTACT_PATH,
    }, 409);
  }

  const portalUrl = await createPaddlePortalUrl(ids.customerId, ids.subscriptionId || null);
  if (!portalUrl) {
    return json({
      error: 'Could not open the billing portal. Open the Contact page and we will help.',
      supportPath: SUPPORT_CONTACT_PATH,
    }, 502);
  }
  return json({ portalUrl, provider: 'paddle' });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
