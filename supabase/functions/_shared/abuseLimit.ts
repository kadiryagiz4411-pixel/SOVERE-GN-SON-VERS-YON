/**
 * Abuse protection shared by the Edge Functions that are not metered by the credit ledger
 * (plan-included features and the public lead endpoints).
 *
 * The counters live in the memory of one function instance, so this is a best-effort brake
 * against loops, scripts and casual abuse, not an exact quota: instances do not share state
 * and a cold start resets it. Exact, shared accounting belongs in the database ledger; these
 * limits only exist so that no unmetered endpoint is an open-ended proxy to a paid provider.
 */
import { corsHeaders } from "./cors.ts";

const MAX_KEYS = 5_000;
const hits = new Map<string, number[]>();

/** True when `key` has already used `max` calls inside the window. Otherwise records this call. */
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.delete(key);
  hits.set(key, recent); // re-insert so the oldest keys are evicted first
  if (hits.size > MAX_KEYS) {
    const oldest = hits.keys().next().value;
    if (oldest !== undefined) hits.delete(oldest);
  }
  return false;
}

export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for") ?? "";
  return (forwarded.split(",")[0] || req.headers.get("cf-connecting-ip") || "unknown").trim().slice(0, 64);
}

export function tooManyRequests(): Response {
  return new Response(
    JSON.stringify({ error: "rate_limited", message: "Too many requests. Please wait a moment and try again." }),
    { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json", "Retry-After": "60", "Cache-Control": "no-store" } },
  );
}

export function badRequest(message: string): Response {
  return new Response(JSON.stringify({ error: "invalid_request", message }), {
    status: 400,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,255}\.[^\s@<>"',;]{2,63}$/;
export function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && EMAIL.test(value);
}

/** A short, single-line label such as an event name or a tag. */
export function cleanLabel(value: unknown, max = 64): string {
  return typeof value === "string" ? value.replace(/[^\w .:@/+-]/g, "").slice(0, max) : "";
}

export function cleanTags(value: unknown, maxTags = 8): string[] {
  return Array.isArray(value) ? value.map((t) => cleanLabel(t, 40)).filter(Boolean).slice(0, maxTags) : [];
}
