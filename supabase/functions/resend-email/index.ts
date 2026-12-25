/**
 * Closed sample mail relay. The previous Production function forwarded any
 * signed-in caller's recipient, subject and HTML through Resend. Sovereign does
 * not send mail from this endpoint.
 */
import { corsHeaders, corsPreflight } from "../_shared/cors.ts";

Deno.serve((req) => {
  if (req.method === "OPTIONS") return corsPreflight();
  return new Response(
    JSON.stringify({
      error: "endpoint_closed",
      message: "This endpoint is no longer available.",
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
});
