/**
 * Closed sample function. The previous Production copy was a starter template
 * and is not part of the Sovereign product.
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
