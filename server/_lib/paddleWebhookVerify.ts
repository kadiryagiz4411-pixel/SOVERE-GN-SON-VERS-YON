/**
 * Paddle webhook verification with the official server-side SDK (`@paddle/paddle-node-sdk`).
 *
 * `new Webhooks().unmarshal(rawBody, secret, signature)` is exactly what `paddle.webhooks.unmarshal(...)` calls; the
 * `Webhooks` class is used directly so that verifying a notification does not need an API key at all. The key
 * (PADDLE_API_KEY) is never an input here: the only secret is the notification destination's signing secret
 * (PADDLE_WEBHOOK_SECRET).
 *
 * The SDK performs the whole check (header parse, "<ts>:<raw body>" HMAC-SHA256, constant-time compare and the
 * timestamp window, currently 5 seconds). It must see the RAW request text, byte for byte, so the caller reads
 * `await request.text()` and passes it unchanged.
 *
 * One thing is added around the SDK and nothing else: while a secret is being rotated Paddle sends one `h1=` per
 * active secret, and the SDK reads only one of them. Each h1 is therefore tried in turn, every attempt still going
 * through `unmarshal` with the same timestamp. No signature check is implemented here.
 *
 * Server-only: this module must never be imported by browser code (tests/paddle-webhook-portal.test.mjs enforces it).
 */
import { NodeRuntime, Webhooks } from '@paddle/paddle-node-sdk';

// The SDK's crypto provider is installed by `new Paddle(apiKey)`. Verifying a notification needs no API key, so the
// same Node provider is installed directly (NodeRuntime.initialize() is what the Paddle constructor calls).
NodeRuntime.initialize();
const webhooks = new Webhooks();

export type VerifiedWebhook =
  | { ok: true; eventId: string; eventType: string; payload: Record<string, unknown> }
  | { ok: false; reason: 'invalid_signature' | 'invalid_json' };

function headerParts(signature: string): { ts: string; hashes: string[] } {
  let ts = '';
  const hashes: string[] = [];
  for (const part of signature.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === 'ts') ts = value;
    else if (key === 'h1' && value) hashes.push(value);
  }
  return { ts, hashes };
}

/** Verifies the signature with the SDK, then returns the typed event identity and the raw JSON payload. */
export async function unmarshalPaddleWebhook(rawBody: string, signingSecret: string, signature: string): Promise<VerifiedWebhook> {
  if (!rawBody || !signingSecret || !signature) return { ok: false, reason: 'invalid_signature' };
  const { ts, hashes } = headerParts(signature);
  if (!ts || hashes.length === 0) return { ok: false, reason: 'invalid_signature' };

  for (const hash of hashes) {
    const candidate = `ts=${ts};h1=${hash}`;
    try {
      const event = await webhooks.unmarshal(rawBody, signingSecret, candidate);
      // The signature is valid here; the body was parsed by the SDK from the same raw text.
      const payload = JSON.parse(rawBody) as Record<string, unknown>;
      return { ok: true, eventId: String(event.eventId || payload.event_id || ''), eventType: String(event.eventType || payload.event_type || ''), payload };
    } catch (err) {
      // unmarshal throws in two different situations:
      //  - the signature check failed: a plain Error whose message starts with "[Paddle]" (thrown before any parsing);
      //  - the signature was valid and something after it failed: SyntaxError (body is not JSON) or an error while the
      //    SDK built its typed entity from a payload shape it did not expect.
      const message = err instanceof Error ? err.message : '';
      if (message.startsWith('[Paddle]')) continue;
      if (err instanceof SyntaxError) return { ok: false, reason: 'invalid_json' };
      // Do not take the error's word for it: ask the SDK itself whether this candidate signature is valid.
      let valid = false;
      try { valid = await webhooks.isSignatureValid(rawBody, signingSecret, candidate); } catch { valid = false; }
      if (!valid) continue;
      try {
        const payload = JSON.parse(rawBody) as Record<string, unknown>;
        return { ok: true, eventId: String(payload.event_id || ''), eventType: String(payload.event_type || ''), payload };
      } catch {
        return { ok: false, reason: 'invalid_json' };
      }
    }
  }
  return { ok: false, reason: 'invalid_signature' };
}
