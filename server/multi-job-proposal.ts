/**
 * POST /api/multi-job-proposal
 * The Elite "Multi-job proposal workspace" (one paid proposal per chosen job). Same generation, same 20-credit
 * reservation and the same refusal to charge for fallback output as POST /api/proposal, plus a server-side plan check:
 * the gate (server/_lib/aiGate.ts, `requiredPlan: 'elite'`) reads the caller's database profile and refuses with
 * 401 auth_required (guest), 403 elite_required, or 503 entitlement_unavailable BEFORE any credit reservation,
 * BYOK handling or model call. Served through api/index.ts, so no extra serverless function is deployed.
 *
 * Product limit (documented, not hidden): this route cannot stop a lower plan from writing a proposal through the
 * ordinary /api/proposal route, which every plan is entitled to. What it protects is the Elite workspace's own
 * server path.
 */
import { exposeApi } from './_lib/http.js';
import { proposalRequestHandler } from './proposal.js';

export const config = { runtime: 'nodejs', maxDuration: 45 };

const api = exposeApi(proposalRequestHandler({ service: 'multi-job-proposal', requiredPlan: 'elite' }));
export const OPTIONS = api.OPTIONS;
export const GET = api.GET;
export const HEAD = api.HEAD;
export const POST = api.POST;
export default api;
