/**
 * manage-subscription
 * Pause / unpause the account inside the app (Supabase).
 *
 * An app pause freezes AI use and monthly credits; it does NOT change Paddle billing. Paddle keeps
 * charging until the customer pauses or cancels the subscription in the Paddle customer portal.
 * app_paused records the user's intent. It is distinct from a pause Paddle reported
 * (paddle_subscription_status = 'paused'), which only a Paddle resume lifts, so unpausing here can
 * never reactivate a paused, past_due, canceled or refunded subscription.
 * Customer portal sessions are minted by POST /api/billing/portal (Paddle).
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corsPreflight, jsonResponse } from "../_shared/cors.ts";

type Action = "pause" | "unpause" | "portal";

function isB2B(planType: string | null | undefined): boolean {
  const p = (planType ?? "").toLowerCase();
  return p === "b2b_enterprise" || p === "enterprise" || p.includes("b2b");
}

function maxPauseMonths(planType: string | null | undefined): number {
  return isB2B(planType) ? 3 : 6;
}

function portalUrl(): string {
  return "https://www.sovereignapp.pro/settings/billing";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return corsPreflight();
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { autoRefreshToken: false, persistSession: false } },
    );

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData.user) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const userId = userData.user.id;

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "") as Action;
    const reason = typeof body.reason === "string" ? body.reason.slice(0, 240) : null;

    if (!["pause", "unpause", "portal"].includes(action)) {
      return jsonResponse({ error: "Invalid action" }, 400);
    }

    const { data: profile, error: profileErr } = await admin
      .from("profiles")
      .select("plan_type, subscription_plan, subscription_status, app_paused, paddle_subscription_status, remaining_credits, credits_remaining, credits_balance")
      .or(`user_id.eq.${userId},id.eq.${userId}`)
      .maybeSingle();

    if (profileErr || !profile) {
      return jsonResponse({ error: "Profile not found" }, 404);
    }

    const planType = (profile.plan_type || profile.subscription_plan || "free") as string;
    const billingPortal = portalUrl();

    if (action === "portal") {
      return jsonResponse({
        success: true,
        portalUrl: billingPortal,
      });
    }

    const status = String(profile.subscription_status ?? "").toLowerCase();
    const paddleStatus = String(profile.paddle_subscription_status ?? "").toLowerCase();
    const paddleHold = ["paused", "past_due", "canceled", "refunded"].includes(paddleStatus);

    if (action === "pause") {
      if (status === "paused") {
        return jsonResponse({ error: "Subscription is already paused." }, 409);
      }
      // Only a running subscription can be paused in the app.
      if (status !== "active" && status !== "trialing") {
        return jsonResponse({ error: "Only an active subscription can be paused." }, 409);
      }
      const months = maxPauseMonths(planType);
      const resumesAt = new Date();
      resumesAt.setMonth(resumesAt.getMonth() + months);

      // Conditional: only a running subscription is paused, even if a webhook changed it since the read.
      const { data: paused, error: pauseErr } = await admin.from("profiles").update({
        subscription_status: "paused",
        is_account_paused: true,
        app_paused: true,
        subscription_paused_at: new Date().toISOString(),
        subscription_pause_until: resumesAt.toISOString(),
        subscription_pause_reason: reason,
        updated_at: new Date().toISOString(),
      }).or(`user_id.eq.${userId},id.eq.${userId}`).in("subscription_status", ["active", "trialing"]).select("id");
      if (pauseErr) return jsonResponse({ error: "Could not pause the account." }, 500);
      if (!paused || paused.length === 0) {
        return jsonResponse({ error: "Only an active subscription can be paused." }, 409);
      }

      return jsonResponse({
        success: true,
        status: "paused",
        pauseUntil: resumesAt.toISOString(),
        remainingCredits: profile.remaining_credits ?? profile.credits_remaining ?? profile.credits_balance ?? 0,
        message: `Account paused for up to ${months} months. Remaining credits are kept. Billing is not changed: pause or cancel the subscription in the billing portal to stop charges.`,
        portalUrl: billingPortal,
      });
    }

    // unpause
    if (status !== "paused") {
      return jsonResponse({ error: "The account is not paused." }, 409);
    }
    if (paddleHold) {
      // Paddle reported this state (pause, payment failure, cancellation, refund). Only a Paddle
      // event can lift it; resume or renew the subscription in the billing portal.
      return jsonResponse({
        error: "This subscription is not active in billing. Resume or renew it in the billing portal.",
        code: "billing_hold",
        portalUrl: billingPortal,
      }, 409);
    }
    const restoredStatus = paddleStatus === "trialing" ? "trialing" : "active";
    // Conditional: the update only matches while the row is still paused AND Paddle holds no pause,
    // payment failure, cancellation or refund - so a webhook landing between the read and this write wins.
    const { data: resumed, error: resumeErr } = await admin.from("profiles").update({
      subscription_status: restoredStatus,
      is_account_paused: false,
      app_paused: false,
      subscription_paused_at: null,
      subscription_pause_until: null,
      subscription_pause_reason: null,
      updated_at: new Date().toISOString(),
    }).or(`user_id.eq.${userId},id.eq.${userId}`)
      .eq("subscription_status", "paused")
      .or("paddle_subscription_status.is.null,paddle_subscription_status.not.in.(paused,past_due,canceled,refunded)")
      .select("id");
    if (resumeErr) return jsonResponse({ error: "Could not resume the account." }, 500);
    if (!resumed || resumed.length === 0) {
      return jsonResponse({
        error: "This subscription is not active in billing. Resume or renew it in the billing portal.",
        code: "billing_hold",
        portalUrl: billingPortal,
      }, 409);
    }

    return jsonResponse({
      success: true,
      status: restoredStatus,
      remainingCredits: profile.remaining_credits ?? profile.credits_remaining ?? profile.credits_balance ?? 0,
      message: "Account resumed.",
      portalUrl: billingPortal,
    });
  } catch (err) {
    console.error("[manage-subscription]", err);
    return jsonResponse({
      error: err instanceof Error ? err.message : "Subscription update failed",
    }, 500);
  }
});
