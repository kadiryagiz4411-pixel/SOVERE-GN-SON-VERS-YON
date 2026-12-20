/**
 * In-memory sliding-window limiter. State lives in one function instance, so it
 * slows abuse from a single client but is not a global quota.
 */

const buckets = new Map<string, number[]>();
const MAX_KEYS = 5000;

export function rateLimit(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const since = now - windowMs;
  const hits = (buckets.get(key) || []).filter((at) => at > since);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000)) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > MAX_KEYS) {
    for (const [k, list] of buckets) {
      if (!list.length || list[list.length - 1] <= since) buckets.delete(k);
      if (buckets.size <= MAX_KEYS / 2) break;
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-vercel-forwarded-for')
    || req.headers.get('x-real-ip')
    || req.headers.get('x-forwarded-for')
    || '';
  return forwarded.split(',')[0].trim() || 'unknown';
}
