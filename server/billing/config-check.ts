/**
 * GET /api/billing/config-check
 * Which billing variables the deployment is missing or has malformed. Names, booleans and fixed phrases only;
 * a value, key or token is never returned. Read-only: it creates nothing at Paddle and touches no database.
 */
import { jsonNoStore, preflightNoStore } from '../_lib/cors.js';
import { exposeApi } from '../_lib/http.js';
import { buildBillingConfigReport } from '../_lib/billingConfigReport.js';
import {
  CHECKOUT_APPROVAL_PROBLEM,
  liveSellerCheckoutApproved,
  liveSellerCheckoutApprovedForHost,
} from '../_lib/paddleApproval.js';
import {
  handoffSigningSecret,
  requestHostname,
  resolveCheckoutHandoffOrigin,
} from '../_lib/checkoutHandoff.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return preflightNoStore();
  if (req.method !== 'GET' && req.method !== 'HEAD') return jsonNoStore({ error: 'Method not allowed' }, 405);
  const report = buildBillingConfigReport();
  const problems = report.items.filter((item) => item.required && item.status !== 'ok');
  let checkoutReady = report.checkoutReady;
  if (checkoutReady && report.paddleEnvironment === 'production') {
    const host = requestHostname(req);
    const handoffOrigin = resolveCheckoutHandoffOrigin();
    const handoffConfigured = Boolean(handoffOrigin.ok && handoffOrigin.hostname && handoffSigningSecret());
    const isCheckoutSubdomain = host === 'pay.sovereignapp.pro'
      || Boolean(handoffOrigin.ok && handoffOrigin.hostname && host === handoffOrigin.hostname && host !== 'sovereignapp.pro');
    const approved = isCheckoutSubdomain
      ? await liveSellerCheckoutApprovedForHost(host)
      : (await liveSellerCheckoutApproved())
        || (handoffConfigured && handoffOrigin.hostname ? await liveSellerCheckoutApprovedForHost(handoffOrigin.hostname) : false);
    if (!approved) {
      checkoutReady = false;
      problems.push({
        name: 'Paddle seller and checkout domain approval',
        required: true,
        present: true,
        status: 'invalid',
        note: CHECKOUT_APPROVAL_PROBLEM,
      });
    }
  }
  return jsonNoStore({
    checkoutReady,
    deployment: report.deployment,
    paddleEnvironment: report.paddleEnvironment,
    problems,
    plans: report.plans,
  });
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
