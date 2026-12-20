import { jsonNoStore } from './cors.js';

/**
 * Bounded JSON body reader. Unlike `req.json()` it never buffers more than
 * `maxBytes`, rejects a declared oversize Content-Length before reading, and
 * reports malformed JSON instead of silently turning it into `{}`.
 */
export type BoundedBody =
  | { ok: true; body: Record<string, unknown>; bytes: number }
  | { ok: false; response: Response };

export const DEFAULT_MAX_BODY_BYTES = 128 * 1024;

export async function readBoundedJson(req: Request, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<BoundedBody> {
  const tooLarge = () => ({
    ok: false as const,
    response: jsonNoStore({ error: 'payload_too_large', message: 'The request is too large.', maxBytes }, 413),
  });

  const declared = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge();

  let text = '';
  let bytes = 0;
  try {
    if (!req.body) {
      text = '';
    } else {
      const reader = req.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return tooLarge();
        }
        chunks.push(value);
      }
      bytes = total;
      text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    }
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ error: 'invalid_request', message: 'The request body could not be read.' }, 400),
    };
  }

  if (!text.trim()) return { ok: true, body: {}, bytes };
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: jsonNoStore({ error: 'invalid_request', message: 'A JSON object is required.' }, 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown>, bytes };
  } catch {
    return { ok: false, response: jsonNoStore({ error: 'invalid_request', message: 'The request body is not valid JSON.' }, 400) };
  }
}
