/**
 * b2b-talent-search: retired.
 *
 * This function embedded a free-text query and returned the organization's candidates ordered by
 * similarity, with "match" labels. That is a ranking of people against a query, which Sovereign Agency
 * no longer produces. The replacement is a literal document search inside the stored evidence reports
 * (src/lib/b2b/evidenceReport.ts `searchReport`), which runs in the customer's own session and does not
 * order people by suitability. Nothing here calls a model or the database.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  return new Response(
    JSON.stringify({
      error: "endpoint_retired",
      message: "Ranked similarity search was retired. Use the document search in the Agency workspace.",
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
});
