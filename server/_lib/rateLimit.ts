import { createHash } from 'node:crypto';

/**
 * Sliding-window rate limiter for AI routes.
 *
 * State is held in process memory, so on a multi-instance deployment each warm
 * instance enforces its own window. It is a first line of defence against
 * bursts and scripted loops. It is NOT the billing control: paid actions are
 * bounded by the atomic credit reservation in the database, and guest actions by
 * the signed guest quota plus the per-IP guest cap below.
 *
 * Failure behaviour is closed: any internal error, an unusable key, or a full
 * table that cannot be trimmed denies the request.
 */
export type RateLimitRule = { limit: number; windowMs: number };

export type RateLimitDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSec: number; reason: 'limit' | 'error' };

const MAX_KEYS = 20_000;
const buckets = new Map<string, number[]>();
let clock: () => number = () => Date.now();

/** Test hook: deterministic time. */
export function __setRateLimitClock(fn: (() => number) | null): void {
  clock = fn || (() => Date.now());
}

/** Test hook: clear all windows. */
export function __resetRateLimits(): void {
  buckets.clear();
}

function trim(now: number): void {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, hits] of buckets) {
    if (!hits.length || hits[hits.length - 1] <= now - 24 * 60 * 60 * 1000) buckets.delete(key);
    if (buckets.size < MAX_KEYS * 0.9) break;
  }
}

export function checkRateLimit(key: string, rule: RateLimitRule): RateLimitDecision {
  try {
    if (!key || !Number.isFinite(rule.limit) || rule.limit < 1 || !Number.isFinite(rule.windowMs) || rule.windowMs < 1) {
      return { allowed: false, retryAfterSec: 60, reason: 'error' };
    }
    const now = clock();
    trim(now);
    if (buckets.size >= MAX_KEYS && !buckets.has(key)) {
      return { allowed: false, retryAfterSec: 30, reason: 'error' };
    }
    const floor = now - rule.windowMs;
    const hits = (buckets.get(key) || []).filter((t) => t > floor);
    if (hits.length >= rule.limit) {
      const retryMs = Math.max(1000, hits[0] + rule.windowMs - now);
      buckets.set(key, hits);
      return { allowed: false, retryAfterSec: Math.ceil(retryMs / 1000), reason: 'limit' };
    }
    hits.push(now);
    buckets.set(key, hits);
    return { allowed: true, remaining: rule.limit - hits.length };
  } catch {
    return { allowed: false, retryAfterSec: 60, reason: 'error' };
  }
}

/** Stable, non-reversible bucket id for a client address. */
export function clientAddressKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const first = forwarded.split(',')[0]?.trim();
  const raw = first || req.headers.get('x-real-ip') || req.headers.get('x-vercel-forwarded-for') || 'unknown';
  return createHash('sha256').update(raw.slice(0, 80)).digest('hex').slice(0, 24);
}
