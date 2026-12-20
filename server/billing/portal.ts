/**
 * POST /api/billing/portal
 * Opens a Paddle customer portal session for the signed-in account.
 */
import { preflight, json } from '../_lib/cors.js';
import { SUPPORT_EMAIL } from '../_lib/support.js';
import { exposeApi } from '../_lib/http.js';
import { firstEnv } from '../_lib/env.js';
import { createPaddlePortalUrl, paddleConfigured } from '../_lib/paddle.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

async function caller(req: Request): Promise<{ id: string } | null> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const supabaseUrl = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const anon = firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!token || !supabaseUrl || !anon) return null;
  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anon },
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => ({})) as { id?: string };
  return user.id ? { id: user.id } : null;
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
  if (!res.ok) return { customerId: '', subscriptionId: '' };
  const rows = await res.json().catch(() => []) as Array<{ paddle_customer_id?: string; paddle_subscription_id?: string }>;
  const row = rows[0] || {};
  return {
    customerId: String(row.paddle_customer_id || ''),
    subscriptionId: String(row.paddle_subscription_id || ''),
  };
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const user = await caller(req);
  if (!user) return json({ error: 'Sign in to manage billing.' }, 401);
  if (!paddleConfigured()) {
    return json({
      error: 'Billing portal is not configured yet. Email ' + SUPPORT_EMAIL + ' for invoice or cancellation help.',
      supportEmail: SUPPORT_EMAIL,
    }, 503);
  }

  const ids = await profileBillingIds(user.id);
  if (!ids.customerId) {
    return json({
      error: 'No Paddle customer is linked to this account yet. Complete checkout first, or email ' + SUPPORT_EMAIL + '.',
      supportEmail: SUPPORT_EMAIL,
    }, 409);
  }

  const portalUrl = await createPaddlePortalUrl(ids.customerId, ids.subscriptionId || null);
  if (!portalUrl) {
    return json({
      error: 'Could not open the billing portal. Email ' + SUPPORT_EMAIL + ' and we will send a management link.',
      supportEmail: SUPPORT_EMAIL,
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
