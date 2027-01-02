/**
 * Single Hobby-plan Vercel function.
 * Every public /api/* URL is rewritten here so the deployment stays under
 * the 12 serverless-function limit. Handlers live in ../server and are not
 * deployed as their own functions.
 */
import { jsonNoStore, preflight } from '../server/_lib/cors.js';
import { exposeApi } from '../server/_lib/http.js';
import { requestHostname, resolveCheckoutHandoffOrigin } from '../server/_lib/checkoutHandoff.js';
import generateCv from '../server/generate-cv.js';
import generateFollowup from '../server/generate-followup.js';
import opportunities from '../server/opportunities.js';
import proposal from '../server/proposal.js';
import multiJobProposal from '../server/multi-job-proposal.js';
import batchEvaluate from '../server/batch/evaluate.js';
import billingCheckout from '../server/billing/checkout.js';
import billingConfigCheck from '../server/billing/config-check.js';
import billingHandoff from '../server/billing/handoff.js';
import billingHandoffRedeem from '../server/billing/handoff-redeem.js';
import billingPortal from '../server/billing/portal.js';
import billingPrices from '../server/billing/prices.js';
import billingStatus from '../server/billing/status.js';
import billingWebhook from '../server/billing/webhook.js';
import extensionAutoFill from '../server/extension/auto-fill-payload.js';
import extensionMe from '../server/extension/me.js';
import extensionParseDom from '../server/extension/parse-dom.js';
import extensionRefresh from '../server/extension/refresh.js';
import extensionStatus from '../server/extension/status.js';
import affiliateMe from '../server/affiliate/me.js';
import affiliateTrack from '../server/affiliate/track.js';
import seoStacks from '../server/seo/stacks.js';
import orgInviteEmail from '../server/org/invite-email.js';
import emailWebhook from '../server/email/webhook.js';
import growthApi from '../server/growth/router.js';
import downloadAuthorize from '../server/downloads/authorize.js';
import jobsAnalyze from '../server/jobs/analyze.js';
import documentsExtract from '../server/documents/extract.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

type ApiModule = {
  fetch: (req: Request) => Response | Promise<Response>;
};

const ROUTES: Record<string, ApiModule> = {
  '/api/generate-cv': generateCv,
  '/api/smart-match': generateCv,
  '/api/optimize-proposal': generateCv,
  '/api/ats-narrative': generateCv,
  '/api/generate-followup': generateFollowup,
  '/api/opportunities': opportunities,
  '/api/proposal': proposal,
  '/api/multi-job-proposal': multiJobProposal,
  '/api/batch/evaluate': batchEvaluate,
  '/api/billing/checkout': billingCheckout,
  '/api/billing/config-check': billingConfigCheck,
  '/api/billing/handoff': billingHandoff,
  '/api/billing/handoff/redeem': billingHandoffRedeem,
  '/api/billing/portal': billingPortal,
  '/api/billing/prices': billingPrices,
  '/api/billing/status': billingStatus,
  '/api/billing/webhook': billingWebhook,
  '/api/extension/auto-fill-payload': extensionAutoFill,
  '/api/extension/me': extensionMe,
  '/api/extension/parse-dom': extensionParseDom,
  '/api/extension/refresh': extensionRefresh,
  '/api/extension/status': extensionStatus,
  '/api/affiliate/me': affiliateMe,
  '/api/affiliate/track': affiliateTrack,
  '/api/seo/stacks': seoStacks,
  '/api/org/invite-email': orgInviteEmail,
  '/api/email/webhook': emailWebhook,
  '/api/growth/status': growthApi,
  '/api/growth/events': growthApi,
  '/api/growth/reports': growthApi,
  '/api/growth/reports/publish': growthApi,
  '/api/growth/reports/revoke': growthApi,
  '/api/growth/reports/mine': growthApi,
  '/api/growth/reports/public': growthApi,
  '/api/growth/invite/me': growthApi,
  '/api/growth/invite/preview': growthApi,
  '/api/growth/invite/attribute': growthApi,
  '/api/growth/rewards/grant': growthApi,
  '/api/growth/pilot': growthApi,
  '/api/growth/email/queue': growthApi,
  '/api/growth/admin/metrics': growthApi,
  '/api/growth/admin/pilots': growthApi,
  '/api/downloads/authorize': downloadAuthorize,
  '/api/jobs/analyze': jobsAnalyze,
  '/api/documents/extract': documentsExtract,
};

function decodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeApiPath(raw: string): string {
  let path = decodePath(String(raw || '').trim()).split('?')[0];
  if (!path) return '';
  if (!path.startsWith('/')) path = `/${path}`;
  if (path.startsWith('/api/api/')) path = path.slice(4);
  if (path === '/api/index') return '/api';
  if (!path.startsWith('/api')) path = `/api${path}`;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path;
}

function resolveApiPath(req: Request): string {
  const url = new URL(req.url);
  const candidates = [
    url.searchParams.get('__route'),
    req.headers.get('x-invoke-path'),
    req.headers.get('x-vercel-original-path'),
    req.headers.get('x-matched-path'),
    req.headers.get('x-forwarded-uri'),
    url.pathname,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const path = normalizeApiPath(candidate);
    if (path && path !== '/api' && ROUTES[path]) return path;
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const path = normalizeApiPath(candidate);
    if (path && path !== '/api') return path;
  }
  return '/api';
}

function requestForRoute(req: Request, apiPath: string): Request {
  const url = new URL(req.url);
  url.pathname = apiPath;
  url.searchParams.delete('__route');
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers: req.headers,
  };
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
    init.body = req.body;
    init.duplex = 'half';
  }
  return new Request(url, init);
}

const CHECKOUT_HOST_ALLOWED_API_ROUTES = new Set([
  '/api',
  '/api/billing/handoff/redeem',
  '/api/billing/config-check',
  '/api/billing/prices',
]);

function isDedicatedCheckoutHost(req: Request): boolean {
  const host = requestHostname(req);
  if (!host || host === 'sovereignapp.pro' || host === 'www.sovereignapp.pro') return false;
  if (host === 'pay.sovereignapp.pro') return true;
  const resolved = resolveCheckoutHandoffOrigin();
  return Boolean(resolved.ok && resolved.hostname && host === resolved.hostname);
}

async function handleRequest(req: Request): Promise<Response> {
  const apiPath = resolveApiPath(req);
  if (isDedicatedCheckoutHost(req) && !CHECKOUT_HOST_ALLOWED_API_ROUTES.has(apiPath)) {
    return jsonNoStore({ error: 'This API endpoint is available only on https://sovereignapp.pro.' }, 403);
  }
  const handler = ROUTES[apiPath];
  if (!handler) {
    if (req.method === 'OPTIONS' || req.headers.get('access-control-request-method')) {
      return preflight();
    }
    if (apiPath === '/api' && (req.method === 'GET' || req.method === 'HEAD')) {
      return jsonNoStore({
        ok: true,
        success: true,
        message: 'Sovereign API is LIVE and fully reachable.',
        service: 'api',
      });
    }
    return jsonNoStore({ error: 'Not found' }, 404);
  }
  return handler.fetch(requestForRoute(req, apiPath));
}

const api = exposeApi(handleRequest);
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
