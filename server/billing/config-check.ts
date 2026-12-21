/**
 * GET /api/billing/config-check
 * Which billing variables the deployment is missing or has malformed. Names, booleans and fixed phrases only;
 * a value, key or token is never returned. Read-only: it creates nothing at Paddle and touches no database.
 */
import { jsonNoStore, preflightNoStore } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { buildBillingConfigReport } from '../_lib/billingConfigReport.js';

export const config = { runtime: 'nodejs', maxDuration: 10 };

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflightNoStore();
  if (req.method !== 'GET' && req.method !== 'HEAD') return jsonNoStore({ error: 'Method not allowed' }, 405);
  const report = buildBillingConfigReport();
  return jsonNoStore({
    checkoutReady: report.checkoutReady,
    deployment: report.deployment,
    paddleEnvironment: report.paddleEnvironment,
    problems: report.items.filter((item) => item.required && item.status !== 'ok'),
    plans: report.plans,
  });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
