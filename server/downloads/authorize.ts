/**
 * POST /api/downloads/authorize
 * Server decides whether this download may omit the watermark.
 * The browser counter is ignored. A failed check watermarks the file.
 */
import { jsonNoStore, preflightNoStore } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { authenticateRequest } from '../_lib/authUser.js';
import { authorizePremiumDownload } from '../_lib/downloadQuota.js';
import { checkRateLimit, clientAddressKey } from '../_lib/rateLimit.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflightNoStore();
  if (req.method !== 'POST') return jsonNoStore({ error: 'Method not allowed' }, 405);

  const rate = checkRateLimit(`download-auth:${clientAddressKey(req)}`, { limit: 30, windowMs: 60_000 });
  if (!rate.allowed) {
    return jsonNoStore({ watermarkFree: false, remaining: 0, error: 'rate_limited' }, 429);
  }

  const auth = await authenticateRequest(req);
  if (auth.kind === 'invalid') return jsonNoStore({ error: 'unauthorized', watermarkFree: false }, 401);
  if (auth.kind === 'unavailable') return jsonNoStore({ error: 'auth_unavailable', watermarkFree: false }, 503);

  const userId = auth.kind === 'user' ? auth.userId : null;
  if (auth.kind === 'user' && !auth.emailConfirmed) {
    return jsonNoStore({ error: 'email_unconfirmed', watermarkFree: false }, 403);
  }

  const decision = await authorizePremiumDownload(req, userId);
  const response = jsonNoStore({
    watermarkFree: decision.watermarkFree,
    remaining: decision.remaining,
  });
  if (decision.setCookie) response.headers.append('Set-Cookie', decision.setCookie);
  return response;
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
