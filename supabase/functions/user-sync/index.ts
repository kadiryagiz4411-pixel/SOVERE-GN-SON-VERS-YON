import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { badRequest, cleanLabel, cleanTags, rateLimited, tooManyRequests } from "../_shared/abuseLimit.ts";

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Sign-in sync for the signed-in user only. The address always comes from the verified
    // session, never from the request body, so this cannot be used to subscribe someone else.
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return unauthorized();
    const auth = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: { user }, error: userError } = await auth.auth.getUser(token);
    if (userError || !user?.email) return unauthorized();
    if (!user.email_confirmed_at && !user.confirmed_at) {
      return new Response(JSON.stringify({ error: "email_unconfirmed" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    if (rateLimited(`user-sync:${user.id}`, 5, 60 * 60_000)) return tooManyRequests();

    const raw = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return badRequest("Invalid request body.");
    const event = cleanLabel(raw.event);
    const email = user.email.trim().toLowerCase();
    const tags = cleanTags(raw.tags);

    if (!event) {
      return new Response(JSON.stringify({ error: "Missing event" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // No e-mail address in the provider logs.
    console.log(`[user-sync] event=${event} tags=${JSON.stringify(tags || [])}`);

    const CONVERTKIT_API_KEY = Deno.env.get("CONVERTKIT_API_KEY");
    const CONVERTKIT_FORM_ID = Deno.env.get("CONVERTKIT_FORM_ID");

    if (!CONVERTKIT_API_KEY || !CONVERTKIT_FORM_ID) {
      console.log("[user-sync] ConvertKit not configured, skipping sync");
      return new Response(
        JSON.stringify({ success: true, synced: false, reason: "no_provider" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Subscribe/tag in ConvertKit
    const ckResponse = await fetch(
      `https://api.convertkit.com/v3/forms/${CONVERTKIT_FORM_ID}/subscribe`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: CONVERTKIT_API_KEY,
          email,
          tags: tags || [],
        }),
      }
    );

    if (!ckResponse.ok) {
      const errText = await ckResponse.text();
      console.error(`[user-sync] ConvertKit error: ${ckResponse.status} ${errText}`);

      // Log failure
      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
      );
      await supabase.from("leads").upsert(
        { email, source: event, tag: (tags || []).join(","), sync_failed: true, sync_error: errText.slice(0, 500) },
        { onConflict: "email" }
      );

      return new Response(
        JSON.stringify({ success: false, error: "Provider sync failed" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log(`[user-sync] Successfully synced a subscriber for event ${event}`);
    return new Response(
      JSON.stringify({ success: true, synced: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[user-sync] Error:", error);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
