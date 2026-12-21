/**
 * b2b-embed-candidate: retired.
 *
 * This function built an embedding for ranked similarity search from a text that included the old hiring
 * verdict, risk and authenticity labels. Similarity search over people is no longer offered, so nothing
 * creates new embeddings. Vectors that were stored earlier are left in the database untouched and are not
 * read by any current screen. Nothing here calls a model or the database.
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
      message: "Candidate embeddings are no longer created.",
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
});
