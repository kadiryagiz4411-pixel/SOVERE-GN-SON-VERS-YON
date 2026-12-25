/**
 * Server-side email delivery. The Resend key never leaves this module.
 * A provider HTTP 200 means the message was accepted, not delivered.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env, firstEnv } from './env.js';

const RESEND_URL = 'https://api.resend.com/emails';
const MAX_ATTEMPTS = 3;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type EmailSendOutcome = 'accepted' | 'not_configured' | 'failed' | 'invalid';

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
  tags?: Record<string, string>;
};

export type EmailSendResult = {
  outcome: EmailSendOutcome;
  providerId: string | null;
  attempts: number;
  statusCode: number | null;
};

export function normalizeRecipient(value: unknown): string | null {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function normalizeSender(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 254) return null;
  const angledOnly = raw.match(/^<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/);
  if (angledOnly) {
    const email = angledOnly[1].toLowerCase();
    return EMAIL_RE.test(email) ? email : null;
  }
  const named = raw.match(/^(?:"([^"]+)"|([^<>]+?))\s*<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/);
  if (named) {
    const name = String(named[1] || named[2] || '').replace(/[\r\n<>]/g, '').trim();
    const email = named[3].toLowerCase();
    if (!name || !EMAIL_RE.test(email)) return null;
    return `${name} <${email}>`;
  }
  const email = raw.toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

export function emailProviderConfigured(): boolean {
  return Boolean(env('RESEND_API_KEY') && normalizeSender(firstEnv('INVITE_EMAIL_FROM', 'LIFECYCLE_EMAIL_FROM')));
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function brandedEmailHtml(title: string, bodyHtml: string): string {
  return `<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;padding:24px;background:#1a1a1a;color:#f5f5f5;border-radius:12px"><p style="color:#d4a537;font-weight:700;margin:0 0 16px">Sovereign</p><h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(title)}</h1>${bodyHtml}<p style="color:#aaa;font-size:12px;margin-top:24px">https://sovereignapp.pro</p></div>`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryable(status: number | null): boolean {
  return status === null || status === 429 || status >= 500;
}

export async function sendTransactionalEmail(message: EmailMessage): Promise<EmailSendResult> {
  const to = normalizeRecipient(message.to);
  const subject = message.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 180);
  const idempotencyKey = message.idempotencyKey.trim().slice(0, 120);
  if (!to || !subject || !message.text.trim() || !message.html.trim() || !idempotencyKey) {
    return { outcome: 'invalid', providerId: null, attempts: 0, statusCode: null };
  }
  const apiKey = env('RESEND_API_KEY');
  const from = normalizeSender(firstEnv('INVITE_EMAIL_FROM', 'LIFECYCLE_EMAIL_FROM'));
  if (!apiKey || !from) return { outcome: 'not_configured', providerId: null, attempts: 0, statusCode: null };

  let lastStatus: number | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text: message.text,
          html: message.html,
          tags: Object.entries(message.tags || {}).slice(0, 5).map(([name, value]) => ({
            name: name.slice(0, 40),
            value: String(value).slice(0, 80),
          })),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      lastStatus = res.status;
      const payload = await res.json().catch(() => ({})) as { id?: string };
      if (res.ok && typeof payload.id === 'string' && payload.id) {
        return { outcome: 'accepted', providerId: payload.id, attempts: attempt, statusCode: res.status };
      }
      if (!retryable(res.status) || attempt === MAX_ATTEMPTS) {
        return { outcome: 'failed', providerId: null, attempts: attempt, statusCode: res.status };
      }
    } catch {
      lastStatus = null;
      if (attempt === MAX_ATTEMPTS) return { outcome: 'failed', providerId: null, attempts: attempt, statusCode: null };
    }
    await sleep(200 * attempt);
  }
  return { outcome: 'failed', providerId: null, attempts: MAX_ATTEMPTS, statusCode: lastStatus };
}

export type WebhookVerdict =
  | { ok: true; type: string; emailId: string | null; inviteId: string | null }
  | { ok: false; reason: 'not_configured' | 'invalid_signature' | 'invalid_payload' };

function decodeSecret(secret: string): Buffer | null {
  const raw = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  try {
    const key = Buffer.from(raw, 'base64');
    return key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyResendWebhook(input: {
  payload: string;
  id: string;
  timestamp: string;
  signatureHeader: string;
  nowMs?: number;
}): WebhookVerdict {
  const secret = env('RESEND_WEBHOOK_SECRET');
  if (!secret) return { ok: false, reason: 'not_configured' };
  const key = decodeSecret(secret);
  const timestamp = Number(input.timestamp);
  if (!key || !input.id || !Number.isFinite(timestamp)) return { ok: false, reason: 'invalid_signature' };
  const now = input.nowMs ?? Date.now();
  if (Math.abs(now - timestamp * 1000) > 5 * 60_000) return { ok: false, reason: 'invalid_signature' };
  const expected = createHmac('sha256', key).update(`${input.id}.${input.timestamp}.${input.payload}`).digest('base64');
  const presented = input.signatureHeader.split(' ').map((part) => part.trim()).filter(Boolean);
  const matched = presented.some((part) => {
    const value = part.startsWith('v1,') ? part.slice(3) : part;
    return safeEqual(value, expected);
  });
  if (!matched) return { ok: false, reason: 'invalid_signature' };
  try {
    const body = JSON.parse(input.payload) as { type?: unknown; data?: { email_id?: unknown; tags?: unknown } };
    const type = typeof body.type === 'string' ? body.type : '';
    if (!type.startsWith('email.')) return { ok: false, reason: 'invalid_payload' };
    const emailId = typeof body.data?.email_id === 'string' ? body.data.email_id : null;
    const tags = Array.isArray(body.data?.tags) ? body.data.tags : [];
    const invite = tags.find((tag) => tag && typeof tag === 'object' && (tag as { name?: string }).name === 'invite_id') as { value?: string } | undefined;
    return { ok: true, type, emailId, inviteId: typeof invite?.value === 'string' ? invite.value : null };
  } catch {
    return { ok: false, reason: 'invalid_payload' };
  }
}

export function deliveryStatusFromEvent(type: string): 'delivered' | 'bounced' | 'rejected' | 'delayed' | 'accepted' | null {
  if (type === 'email.delivered') return 'delivered';
  if (type === 'email.bounced') return 'bounced';
  if (type === 'email.complained' || type === 'email.failed') return 'rejected';
  if (type === 'email.delivery_delayed') return 'delayed';
  if (type === 'email.sent') return 'accepted';
  return null;
}
