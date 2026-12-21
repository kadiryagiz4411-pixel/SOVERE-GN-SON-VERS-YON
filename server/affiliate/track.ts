/**
 * /api/affiliate/track: RETIRED.
 *
 * It used to record anonymous referral clicks and bump a partner's click counter with the service role. It now
 * answers 410 to everyone, reads nothing, writes nothing and never looks at the body.
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { AFFILIATE_PROGRAM_RETIRED } from './me.js';

export const config = { runtime: 'nodejs' };

function handleRequest(req: Request): Response {
  if (req.method === 'OPTIONS') return preflight();
  return json(AFFILIATE_PROGRAM_RETIRED, 410);
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const POST = api.POST;
export default api;
