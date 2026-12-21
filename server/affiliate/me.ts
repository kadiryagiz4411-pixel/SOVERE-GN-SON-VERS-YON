/**
 * /api/affiliate/me: RETIRED.
 *
 * The affiliate / referral program was discontinued. This route used to create affiliate partner rows with the
 * service role and to list a partner's commissions. It now answers 410 to everyone, reads nothing and writes
 * nothing, so no new partner, code, link or commission can come from here.
 *
 * Historical rows (affiliate_partners, affiliate_clicks, affiliate_commissions) are untouched. They are not served
 * through the public API any more; the owner reads them with SQL (see
 * supabase/production-release/affiliate-retirement/affiliate-obligations-readonly.sql).
 */
import { json, preflight } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';

export const config = { runtime: 'nodejs' };

export const AFFILIATE_PROGRAM_RETIRED = {
  error: 'program_retired',
  message: 'The Sovereign affiliate and referral program has been discontinued. No new activity is accepted.',
} as const;

function handleRequest(req: Request): Response {
  if (req.method === 'OPTIONS') return preflight();
  return json(AFFILIATE_PROGRAM_RETIRED, 410);
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const POST = api.POST;
export default api;
