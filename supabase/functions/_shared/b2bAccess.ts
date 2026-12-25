/**
 * Server-side authorization for the B2B Edge Functions.
 *
 * Every decision is made from the caller's own database rows, read with the
 * caller's JWT (row level security applies). Nothing here trusts a plan, role,
 * organization id or entitlement sent by the client. The organization id in the
 * request body is only ever compared against the one on the caller's profile.
 *
 * The entitlement rule mirrors server/_lib/aiCredits.ts `isB2BEntitled`
 * (Enterprise / agency plan, active B2B subscription, unexpired trial, B2B
 * access flag, or an admin) so the Vercel route and the Edge Functions agree.
 */
import { corsHeaders } from "./cors.ts";
import { isLapsedStatus, isPausedStatus } from "./subscriptionPolicy.ts";

// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

export type B2BCaller = {
  userId: string;
  orgId: string | null;
  row: Record<string, unknown>;
};

export function jsonError(status: number, error: string, message: string): Response {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function planBlob(row: Record<string, unknown>): string {
  return `${row.plan_type || ""} ${row.subscription_tier || ""} ${row.subscription_plan || ""} ${row.plan_tier || ""}`
    .toLowerCase().replace(/[\s-]/g, "_");
}


/** Non-key profile columns required to decide B2B access. Never request `*` or stored OpenAI keys. */
export const B2B_CALLER_PROFILE_COLUMNS =
  "user_id, org_id, role, is_admin, legacy_lifetime_tier, subscription_status, past_due_since, b2b_subscription_status, trial_ends_at, is_trial_active, b2b_access, plan_type, subscription_tier, subscription_plan, plan_tier";

export function isB2BEntitledRow(row: Record<string, unknown>): boolean {
  const role = String(row.role || "").toLowerCase();
  if (row.is_admin === true || role === "admin" || role === "superadmin") return true;
  if (Number(row.legacy_lifetime_tier) >= 3) return true; // registry-verified legacy lifetime Elite / Enterprise level
  // Canceled / past_due / unpaid / expired no longer entitle B2B actions even though the plan name
  // remains on the profile (see subscriptionPolicy.ts). A scheduled cancellation is still `active`.
  if (isLapsedStatus(row.subscription_status, row.past_due_since) || isLapsedStatus(row.b2b_subscription_status, row.past_due_since) || isPausedStatus(row.subscription_status)) return false;
  if (String(row.b2b_subscription_status || "").toLowerCase() === "active") return true;
  const trialEnds = row.trial_ends_at ? new Date(String(row.trial_ends_at)).getTime() : 0;
  if (row.is_trial_active === true && trialEnds > Date.now()) return true;
  const blob = planBlob(row);
  return row.b2b_access === true || blob.includes("enterprise") || blob.includes("agency") || blob.includes("b2b_enterprise");
}
/**
 * Verifies the JWT, loads the caller's own profile and requires a B2B entitlement.
 * Returns a ready-to-send error Response, or the verified caller.
 * `supabase` must be the client built with the caller's Authorization header.
 */
export async function requireB2BCaller(
  supabase: SupabaseLike,
): Promise<{ ok: true; caller: B2BCaller } | { ok: false; response: Response }> {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return { ok: false, response: jsonError(401, "invalid_token", "Your session is not valid. Please sign in again.") };
  }
  if (!user.email_confirmed_at && !user.confirmed_at) {
    return { ok: false, response: jsonError(403, "email_unconfirmed", "Confirm your email before using this feature.") };
  }

  const { data: row, error: profileError } = await supabase
    .from("profiles")
    .select(B2B_CALLER_PROFILE_COLUMNS)
    .eq("user_id", user.id)
    .maybeSingle();
  if (profileError) {
    return { ok: false, response: jsonError(503, "entitlement_unavailable", "Your plan could not be verified right now. Please try again.") };
  }
  if (!row) {
    return { ok: false, response: jsonError(403, "profile_not_found", "Your account profile could not be found.") };
  }
  if (!isB2BEntitledRow(row as Record<string, unknown>)) {
    return { ok: false, response: jsonError(403, "b2b_required", "This feature requires an Enterprise plan or an active trial.") };
  }

  const orgId = typeof row.org_id === "string" && row.org_id ? row.org_id : null;
  return { ok: true, caller: { userId: user.id, orgId, row: row as Record<string, unknown> } };
}

/** The organization a request acts on must be the caller's own. */
export function requireOwnOrg(caller: B2BCaller, requestedOrgId: unknown): Response | null {
  if (typeof requestedOrgId !== "string" || !requestedOrgId) {
    return jsonError(400, "org_required", "An organization is required.");
  }
  if (!caller.orgId || caller.orgId !== requestedOrgId) {
    return jsonError(403, "forbidden_org", "You do not have access to this organization.");
  }
  return null;
}

export function clampText(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}
