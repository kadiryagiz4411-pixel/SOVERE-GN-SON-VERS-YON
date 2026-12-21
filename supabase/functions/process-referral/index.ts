/**
 * process-referral: CLOSED.
 *
 * The previous version was deployed with verify_jwt = false, trusted a
 * `new_user_id` from the request body and used the service role to add 10 to the
 * referrer's `bonus_credits` with a read-modify-write. A caller could repeat it
 * with fresh random UUIDs to mint unlimited bonus credits.
 *
 * The referral / affiliate program has since been discontinued entirely. This function stays closed (410)
 * and takes no part in granting credits or commissions.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { corsHeaders, corsPreflight } from "../_shared/cors.ts";

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return corsPreflight();
  return new Response(
    JSON.stringify({
      error: "endpoint_moved",
      message: "The referral program has been discontinued. No referral rewards are granted.",
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
});
