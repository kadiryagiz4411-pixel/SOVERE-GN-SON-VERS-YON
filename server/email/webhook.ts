/**
 * POST /api/email/webhook
 * Resend delivery events. A signed event is required. Acceptance by the send API is not delivery.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { env, firstEnv } from '../_lib/env.js';
import { deliveryStatusFromEvent, verifyResendWebhook } from '../_lib/emailDelivery.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

async function recordInviteStatus(inviteId: string, status: string): Promise<void> {
  const base = firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key || !/^[0-9a-f-]{36}$/i.test(inviteId)) return;
  await fetch(`${base}/rest/v1/organization_invites?id=eq.${encodeURIComponent(inviteId)}`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ email_status: status }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const payload = await req.text();
  const verdict = verifyResendWebhook({
    payload,
    id: req.headers.get('svix-id') || '',
    timestamp: req.headers.get('svix-timestamp') || '',
    signatureHeader: req.headers.get('svix-signature') || '',
  });
  if (verdict.ok === false) {
    const status = verdict.reason === 'not_configured' ? 503 : 400;
    return json({ ok: false, error: verdict.reason }, status);
  }
  const delivery = deliveryStatusFromEvent(verdict.type);
  if (delivery && verdict.inviteId) await recordInviteStatus(verdict.inviteId, delivery);
  return json({ ok: true, delivery: delivery ?? 'ignored', acceptedIsNotDelivered: delivery !== 'delivered' });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const POST = api.POST;
export default api;
