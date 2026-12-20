/**
 * Legacy Edge AI endpoints that are intentionally switched off.
 *
 * The paid proposal, CV, follow-up, smart-match, proposal-optimization and
 * job-scan operations are served by the Vercel API routes (`/api/*`), which
 * authenticate the caller on the server and reserve credits atomically through
 * the `ai_action_reserve` / `ai_action_settle` ledger. The Edge copies of those
 * operations predate that ledger: they checked credits and charged in two
 * separate steps, and one of them (`generate-followup`) had no authentication at
 * all. Nothing in the app calls them any more, so they are closed instead of
 * being kept as a second, weaker way to reach the platform OpenAI key.
 *
 * To bring one back, put it behind the same server ledger first.
 */
import { corsHeaders, corsPreflight } from "./cors.ts";

export function legacyAiRouteDisabled(req: Request, name: string): Response {
  if (req.method === "OPTIONS") return corsPreflight();
  return new Response(
    JSON.stringify({
      error: "endpoint_moved",
      message: "This endpoint is no longer available. Use the application's /api routes.",
      endpoint: name,
    }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
}
