/**
 * process-referral: CLOSED.
 *
 * The previous version was deployed with verify_jwt = false, trusted a
 * `new_user_id` from the request body and used the service role to add 10 to the
 * referrer's `bonus_credits` with a read-modify-write. A caller could repeat it
 * with fresh random UUIDs to mint unlimited bonus credits.
 *
 * Referral rewards are now granted only by the database, atomically, when a real
 * profile is created with a `referred_by` code (see the reward_referral_signup
 * trigger in supabase/migrations/20261102_referral_five_signup_bonus.sql). No
 * Edge Function takes part in granting credits.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, corsPreflight } from "../_shared/cors.ts";

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return corsPreflight();
  return new Response(
    JSON.stringify({
      error: "endpoint_moved",
      message: "Referral rewards are applied automatically at sign-up.",
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
});
