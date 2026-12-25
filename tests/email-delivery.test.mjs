/**
 * Email delivery contract. Provider calls are mocked. A 200 from Resend is acceptance, not delivery.
 */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, test } from 'node:test';

process.env.RESEND_API_KEY = 're_test_email';
process.env.INVITE_EMAIL_FROM = 'Sovereign <noreply@sovereignapp.pro>';
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from('sovereign-webhook-secret').toString('base64')}`;

const {
  sendTransactionalEmail,
  verifyResendWebhook,
  deliveryStatusFromEvent,
  normalizeRecipient,
  normalizeSender,
} = await import('../server/_lib/emailDelivery.ts');
const webhook = (await import('../server/email/webhook.ts')).default;

const realFetch = globalThis.fetch;
let calls;

beforeEach(() => {
  calls = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('transactional email', () => {
  test('rejects an invalid recipient before calling the provider', async () => {
    globalThis.fetch = async () => { throw new Error('provider should not be called'); };
    const result = await sendTransactionalEmail({
      to: 'not-an-email',
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      idempotencyKey: 'k1',
    });
    assert.equal(result.outcome, 'invalid');
    assert.equal(normalizeRecipient('New.Hire@Example.test'), 'new.hire@example.test');
  });

  test('retries a provider outage and treats acceptance as not delivered', async () => {
    globalThis.fetch = async (input, init = {}) => {
      calls.push({ url: String(input), headers: init.headers, body: JSON.parse(String(init.body)) });
      if (calls.length === 1) return new Response('{"message":"busy"}', { status: 503 });
      return new Response(JSON.stringify({ id: 'em_accepted' }), { status: 200 });
    };
    const result = await sendTransactionalEmail({
      to: 'person@example.test',
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      idempotencyKey: 'invite-1',
    });
    assert.equal(result.outcome, 'accepted');
    assert.equal(result.providerId, 'em_accepted');
    assert.equal(result.attempts, 2);
    assert.equal(calls[0].headers['Idempotency-Key'], 'invite-1');
    assert.equal(calls[0].body.from, 'Sovereign <noreply@sovereignapp.pro>');
    assert.equal(calls.length, 2);
  });

  test('accepts a bracket-only sender and rejects an unusable from value', async () => {
    assert.equal(normalizeSender('<noreply@sovereignapp.pro>'), 'noreply@sovereignapp.pro');
    assert.equal(normalizeSender('Sovereign <noreply@sovereignapp.pro>'), 'Sovereign <noreply@sovereignapp.pro>');
    assert.equal(normalizeSender('noreply@sovereignapp.pro'), 'noreply@sovereignapp.pro');
    assert.equal(normalizeSender('not-a-sender'), null);
    const previous = process.env.INVITE_EMAIL_FROM;
    process.env.INVITE_EMAIL_FROM = '<noreply@sovereignapp.pro>';
    globalThis.fetch = async (input, init = {}) => {
      calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ id: 'em_from' }), { status: 200 });
    };
    const accepted = await sendTransactionalEmail({
      to: 'person@example.test',
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      idempotencyKey: 'invite-from',
    });
    assert.equal(accepted.outcome, 'accepted');
    assert.equal(calls[0].body.from, 'noreply@sovereignapp.pro');
    process.env.INVITE_EMAIL_FROM = 'not-a-sender';
    const rejected = await sendTransactionalEmail({
      to: 'person@example.test',
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      idempotencyKey: 'invite-bad-from',
    });
    assert.equal(rejected.outcome, 'not_configured');
    process.env.INVITE_EMAIL_FROM = previous;
  });

  test('does not retry a provider refusal', async () => {
    globalThis.fetch = async () => {
      calls.push(1);
      return new Response('{"message":"invalid"}', { status: 422 });
    };
    const result = await sendTransactionalEmail({
      to: 'person@example.test',
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      idempotencyKey: 'invite-2',
    });
    assert.equal(result.outcome, 'failed');
    assert.equal(calls.length, 1);
  });
});

describe('Resend webhook', () => {
  function signed(payload, secret = process.env.RESEND_WEBHOOK_SECRET) {
    const id = 'msg_1';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const key = Buffer.from(secret.slice(6), 'base64');
    const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64');
    return { id, timestamp, signature: `v1,${signature}` };
  }

  test('rejects a bad signature and does not treat acceptance as delivery', async () => {
    const payload = JSON.stringify({ type: 'email.delivered', data: { email_id: 'em_1' } });
    const bad = await webhook.fetch(new Request('https://sovereignapp.pro/api/email/webhook', {
      method: 'POST',
      headers: { 'svix-id': 'msg_1', 'svix-timestamp': String(Math.floor(Date.now() / 1000)), 'svix-signature': 'v1,AAAA' },
      body: payload,
    }));
    assert.equal(bad.status, 400);

    const headers = signed(payload);
    const verdict = verifyResendWebhook({
      payload,
      id: headers.id,
      timestamp: headers.timestamp,
      signatureHeader: headers.signature,
    });
    assert.equal(verdict.ok, true);
    assert.equal(deliveryStatusFromEvent('email.sent'), 'accepted');
    assert.equal(deliveryStatusFromEvent('email.delivered'), 'delivered');
    assert.equal(deliveryStatusFromEvent('email.bounced'), 'bounced');
    assert.equal(deliveryStatusFromEvent('email.delivery_delayed'), 'delayed');
    assert.equal(deliveryStatusFromEvent('email.failed'), 'rejected');
  });

  test('a valid delivered event is accepted by the webhook route', async () => {
    const payload = JSON.stringify({ type: 'email.delivered', data: { email_id: 'em_1', tags: [{ name: 'invite_id', value: 'not-a-uuid' }] } });
    const headers = signed(payload);
    const res = await webhook.fetch(new Request('https://sovereignapp.pro/api/email/webhook', {
      method: 'POST',
      headers: {
        'svix-id': headers.id,
        'svix-timestamp': headers.timestamp,
        'svix-signature': headers.signature,
      },
      body: payload,
    }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.delivery, 'delivered');
    assert.equal(body.acceptedIsNotDelivered, false);
  });
});
