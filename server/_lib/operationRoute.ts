import type { AiOperation } from './aiPolicy.js';
import { isOptimizeType } from './optimizeProposal.js';

/**
 * Server-owned route contract for the endpoints that share the generate-cv
 * handler (Hobby plan: one function serves three public routes).
 *
 * The operation, and therefore the price, is decided by the ROUTE ALONE. A
 * request body can never select, change or downgrade it. Body fields that
 * name an operation are only checked for consistency with the route:
 *
 *   - absent                       -> fine
 *   - names this route's operation -> fine (the web app and the extension send
 *                                     `intent` on their own routes)
 *   - names another known operation-> 400 operation_conflict
 *   - names something unknown      -> 400 unknown_operation
 *
 * The request is rejected before authentication, reservation or any model call,
 * so no credit is touched by a rejected request. A paid route is never
 * silently served as a free operation, and a free route is never served as a
 * paid one.
 */
export const ROUTE_OPERATIONS: Readonly<Record<string, AiOperation>> = {
  'generate-cv': 'cv',
  'smart-match': 'smart_match',
  'optimize-proposal': 'optimize_proposal',
  'ats-narrative': 'ats_narrative',
};

/** Body fields that name an operation. */
export const OPERATION_FIELDS = ['intent', 'action', 'operation'] as const;

/** Every spelling a client may use for an operation, mapped to the server operation. */
const OPERATION_ALIASES: Readonly<Record<string, AiOperation>> = {
  cv: 'cv',
  'generate-cv': 'cv',
  'smart-match': 'smart_match',
  'optimize-proposal': 'optimize_proposal',
  'ats-narrative': 'ats_narrative',
};

export type OperationRejectionCode = 'operation_conflict' | 'unknown_operation';

/** Thrown by an operation resolver; the gate answers it with a 400 before doing anything else. */
export class OperationRejectedError extends Error {
  code: OperationRejectionCode;
  status = 400 as const;

  constructor(code: OperationRejectionCode, message: string) {
    super(message);
    this.name = 'OperationRejectedError';
    this.code = code;
  }
}

function conflict(): OperationRejectedError {
  return new OperationRejectedError('operation_conflict', 'The request names a different operation than this endpoint serves.');
}

function unknown(): OperationRejectedError {
  return new OperationRejectedError('unknown_operation', 'The request names an operation this endpoint does not recognise.');
}

/** The final path segment, lower-cased, without query string or trailing slashes. */
function routeSegment(pathname: string): string {
  const path = String(pathname || '').split('?')[0].toLowerCase().replace(/\/+$/, '');
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * Resolve the operation for a request to one of the routes that share the
 * generate-cv handler. Throws OperationRejectedError for an unknown route, an
 * unknown operation identifier, or an identifier that conflicts with the route.
 */
export function resolveRouteOperation(pathname: string, body: Record<string, unknown>): AiOperation {
  const routeOperation = ROUTE_OPERATIONS[routeSegment(pathname)];
  if (!routeOperation) throw unknown();

  for (const field of OPERATION_FIELDS) {
    const raw = body[field];
    if (raw === undefined || raw === null || raw === '') continue;
    if (typeof raw !== 'string') throw unknown();
    const named = OPERATION_ALIASES[raw.trim().toLowerCase().replace(/_/g, '-')];
    if (!named) throw unknown();
    if (named !== routeOperation) throw conflict();
  }

  // `type` / `optimizationType` select the sub-type of a proposal optimisation.
  // They mean nothing on any other route, so naming one there is a conflict.
  if (routeOperation !== 'optimize_proposal') {
    for (const field of ['type', 'optimizationType'] as const) {
      const raw = body[field];
      if (typeof raw !== 'string') continue;
      const value = raw.trim().toLowerCase();
      if (isOptimizeType(value) || OPERATION_ALIASES[value.replace(/_/g, '-')] === 'smart_match') throw conflict();
    }
  }

  return routeOperation;
}
