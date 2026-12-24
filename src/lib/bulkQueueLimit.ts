import { MAX_BULK_UPLOAD_FILES } from '@/config/b2bLimits';

export interface BulkAdmitResult<T> {
  accepted: T[];
  rejected: number;
  remaining: number;
}

/** Keep a bulk queue at or below the published per-upload limit. Extra files are refused, not dropped silently. */
export function admitBulkFiles<T>(
  existingCount: number,
  incoming: T[],
  max = MAX_BULK_UPLOAD_FILES,
): BulkAdmitResult<T> {
  const used = Math.max(0, existingCount);
  const room = Math.max(0, max - used);
  const accepted = incoming.slice(0, room);
  return {
    accepted,
    rejected: Math.max(0, incoming.length - accepted.length),
    remaining: Math.max(0, room - accepted.length),
  };
}
