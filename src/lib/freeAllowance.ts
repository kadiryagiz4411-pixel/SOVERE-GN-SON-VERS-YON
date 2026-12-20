export type FreeAllowanceKind = 'proposal' | 'cv';

/**
 * Read-only view of a free allowance for display and for pre-flight UX checks.
 *
 * Spending an allowance is a server-side ledger operation (`ai_action_reserve` in
 * the Vercel API). There is deliberately no client function that consumes one: the
 * client must never decide whether, or how much, to charge.
 */
export function freeAllowanceRemaining(
  row: { free_proposals_left?: unknown; free_cvs_left?: unknown } | null | undefined,
  kind: FreeAllowanceKind,
): number {
  const raw = kind === 'proposal' ? row?.free_proposals_left : row?.free_cvs_left;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
