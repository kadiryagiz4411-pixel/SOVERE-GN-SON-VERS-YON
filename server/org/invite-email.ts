/**
 * POST /api/org/invite-email  { email }
 *
 * Sends the "you were invited" e-mail for an invitation that ALREADY exists in the database. It never creates an
 * invitation and never reveals a license key: the e-mail only points to the sign-in page, and the invitation is
 * matched to the person by their verified e-mail address (accept_org_invite).
 *
 * Authorization: the caller's own JWT is used to ask the database for the invitations of the caller's organization
 * (list_org_invites is administrator-only). No pending invitation for that address means no e-mail.
 *
 * Delivery is honest:
 *   sent            the provider accepted the message
 *   not_configured  RESEND_API_KEY / INVITE_EMAIL_FROM are not set: nothing was sent (HTTP 200, so the UI can say so)
 *   failed          the provider refused or was unreachable: nothing is claimed
 *   already_sent    the same invitation was e-mailed less than 10 minutes ago: not sent again
 * The state is written back to organization_invites (email_status, email_sent_at) when that column exists.
 */
import { json, preflight, readJsonBody } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { env, firstEnv } from '../_lib/env.js';
import { checkRateLimit } from '../_lib/rateLimit.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

const SITE = 'https://sovereignapp.pro';
const RESEND_URL = 'https://api.resend.com/emails';
const RESEND_AGAIN_MS = 10 * 60_000;

export type InviteEmailOutcome = 'sent' | 'not_configured' | 'failed' | 'already_sent';

function bearerToken(req: Request): string {
  return (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
}

async function verifiedCaller(token: string): Promise<true | 'unconfirmed' | null> {
  const base = supabaseBase();
  const anon = anonKey();
  if (!base || !anon) return null;
  try {
    const res = await fetch(`${base}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const user = await res.json().catch(() => ({})) as { id?: string; email_confirmed_at?: string | null; confirmed_at?: string | null };
    if (!user.id) return null;
    if (!user.email_confirmed_at && !user.confirmed_at) return 'unconfirmed';
    return true;
  } catch {
    return null;
  }
}

function supabaseBase(): string {
  return firstEnv('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/$/, '');
}

function anonKey(): string {
  return firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY');
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function inviteEmailContent(orgName: string): { subject: string; text: string; html: string } {
  const name = orgName.replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || 'an organization';
  const url = `${SITE}/organization`;
  const text = `You have been invited to join ${name} on Sovereign.\n\nSign in with this email address and open ${url} to accept the invitation. The invitation expires 14 days after it was sent.\n\nIf you did not expect this message you can ignore it.`;
  const html = `<p>You have been invited to join <strong>${escapeHtml(name)}</strong> on Sovereign.</p><p>Sign in with this email address and open <a href="${url}">${url}</a> to accept the invitation. The invitation expires 14 days after it was sent.</p><p>If you did not expect this message you can ignore it.</p>`;
  return { subject: `You were invited to ${name} on Sovereign`, text, html };
}

async function userRpc(token: string, fn: string): Promise<{ ok: boolean; json: unknown }> {
  const base = supabaseBase();
  const anon = anonKey();
  if (!base || !anon) return { ok: false, json: null };
  try {
    const res = await fetch(`${base}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    });
    return { ok: res.ok, json: await res.json().catch(() => null) };
  } catch {
    return { ok: false, json: null };
  }
}

async function serviceRest(path: string, init: RequestInit = {}): Promise<{ ok: boolean; json: unknown }> {
  const base = supabaseBase();
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return { ok: false, json: null };
  try {
    const res = await fetch(`${base}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...((init.headers as Record<string, string>) || {}) },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    return { ok: res.ok, json: text ? JSON.parse(text) : null };
  } catch {
    return { ok: false, json: null };
  }
}

async function recordState(inviteId: string, status: InviteEmailOutcome): Promise<void> {
  const patch: Record<string, unknown> = { email_status: status };
  if (status === 'sent') patch.email_sent_at = new Date().toISOString();
  // Best effort: the column only exists after the organization migration (H2) is applied.
  await serviceRest(`organization_invites?id=eq.${encodeURIComponent(inviteId)}`, { method: 'PATCH', body: JSON.stringify(patch) });
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const token = bearerToken(req);
  if (!token) return json({ error: 'unauthenticated' }, 401);

  let body: { email?: unknown };
  try {
    body = await readJsonBody<{ email?: unknown }>(req);
  } catch {
    return json({ error: 'invalid_body' }, 400);
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: 'invalid_email' }, 400);

  const caller = await verifiedCaller(token);
  if (caller === 'unconfirmed') return json({ error: 'email_unconfirmed' }, 403);
  if (!caller) return json({ error: 'unauthenticated' }, 401);

  const limited = checkRateLimit(`org-invite-email:${token.slice(-24)}`, { limit: 20, windowMs: 60 * 60_000 });
  if (!limited.allowed) return json({ error: 'rate_limited' }, 429);

  // Administrator-only: the database answers for the caller's own organization.
  const invites = await userRpc(token, 'list_org_invites');
  if (!invites.ok || !Array.isArray(invites.json)) return json({ error: 'forbidden' }, 403);
  const invite = (invites.json as Array<{ id?: string; email?: string }>).find((i) => String(i.email || '').toLowerCase() === email);
  if (!invite?.id) return json({ error: 'no_pending_invitation' }, 404);

  const apiKey = env('RESEND_API_KEY');
  const from = env('INVITE_EMAIL_FROM');
  if (!apiKey || !from) {
    await recordState(invite.id, 'not_configured');
    return json({ ok: true, delivery: 'not_configured' satisfies InviteEmailOutcome });
  }

  const prior = await serviceRest(`organization_invites?id=eq.${encodeURIComponent(invite.id)}&select=email_sent_at`, { method: 'GET', headers: { Prefer: '' } });
  const sentAt = Array.isArray(prior.json) ? (prior.json[0] as { email_sent_at?: string } | undefined)?.email_sent_at : undefined;
  if (sentAt && Date.now() - new Date(sentAt).getTime() < RESEND_AGAIN_MS) {
    return json({ ok: true, delivery: 'already_sent' satisfies InviteEmailOutcome });
  }

  const org = await userRpc(token, 'get_my_organization');
  const orgName = String((org.json as { name?: unknown } | null)?.name ?? '');
  const content = inviteEmailContent(orgName);

  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [email], subject: content.subject, text: content.text, html: content.html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await recordState(invite.id, 'failed');
      return json({ ok: false, delivery: 'failed' satisfies InviteEmailOutcome }, 200);
    }
    await recordState(invite.id, 'sent');
    return json({ ok: true, delivery: 'sent' satisfies InviteEmailOutcome });
  } catch {
    await recordState(invite.id, 'failed');
    return json({ ok: false, delivery: 'failed' satisfies InviteEmailOutcome }, 200);
  }
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const POST = api.POST;
export default api;
