export const APPLY_QUEUE_PAGE_SIZE = 80;

export interface ApplyQueuePageRow {
  id: string;
  match_score?: number | null;
  created_at?: string | null;
  status?: string | null;
  platform?: string | null;
  job_url?: string | null;
}

function queueMatchScore(item: ApplyQueuePageRow): number {
  const raw = Number(item.match_score ?? 0);
  return Number.isFinite(raw) ? raw : 0;
}

export function compareApplyQueueRows(left: ApplyQueuePageRow, right: ApplyQueuePageRow): number {
  const scoreDelta = queueMatchScore(right) - queueMatchScore(left);
  if (scoreDelta !== 0) return scoreDelta;
  const leftCreated = String(left.created_at || '');
  const rightCreated = String(right.created_at || '');
  if (leftCreated !== rightCreated) return leftCreated < rightCreated ? 1 : -1;
  const leftId = String(left.id || '');
  const rightId = String(right.id || '');
  if (leftId === rightId) return 0;
  return leftId < rightId ? 1 : -1;
}

export function sortApplyQueueRows<T extends ApplyQueuePageRow>(rows: T[]): T[] {
  return [...rows].sort(compareApplyQueueRows);
}

export function appendApplyQueuePage<T extends ApplyQueuePageRow>(current: T[], incoming: T[]): T[] {
  const seen = new Set(current.map((row) => row.id));
  const merged = [...current];
  for (const row of incoming) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    merged.push(row);
  }
  return sortApplyQueueRows(merged);
}

export function selectApplyQueuePage<T extends ApplyQueuePageRow>(
  rows: T[],
  cursor: ApplyQueuePageRow | null,
  pageSize = APPLY_QUEUE_PAGE_SIZE,
): { rows: T[]; hasMore: boolean } {
  const ordered = sortApplyQueueRows(rows);
  const start = cursor
    ? ordered.findIndex((row) => compareApplyQueueRows(row, cursor) > 0)
    : 0;
  const sliceStart = start < 0 ? ordered.length : start;
  const page = ordered.slice(sliceStart, sliceStart + pageSize);
  return {
    rows: page,
    hasMore: sliceStart + page.length < ordered.length,
  };
}

export function applyQueueCursorFilter(cursor: ApplyQueuePageRow): string {
  const score = queueMatchScore(cursor);
  const created = String(cursor.created_at || '').replace(/"/g, '');
  const id = String(cursor.id || '').replace(/"/g, '');
  return [
    `match_score.lt.${score}`,
    `and(match_score.eq.${score},created_at.lt."${created}")`,
    `and(match_score.eq.${score},created_at.eq."${created}",id.lt."${id}")`,
  ].join(',');
}
