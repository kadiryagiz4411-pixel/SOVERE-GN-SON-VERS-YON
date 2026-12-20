/**
 * b2b-talent-search
 * Accepts a natural language query, converts it to an OpenAI embedding,
 * then runs pgvector cosine-similarity search across the org's talent pool.
 * Returns ranked candidate matches with similarity scores.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getOpenAIApiKey, missingOpenAIKeyResponse } from "../_shared/openaiKey.ts";
import { requireB2BCaller, requireOwnOrg } from "../_shared/b2bAccess.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface SearchRequest {
  query: string;
  org_id: string;
  match_threshold?: number;
  match_count?: number;
  min_score?: number;
  verdict_filter?: string[];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } }
    );

    // Verified user, own profile and a B2B entitlement, all read server-side.
    const access = await requireB2BCaller(supabase);
    if (!access.ok) return access.response;

    const body: SearchRequest = await req.json().catch(() => ({} as SearchRequest));
    const org_id = body.org_id;
    const query = typeof body.query === "string" ? body.query.slice(0, 500) : "";
    const num = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const match_threshold = num(body.match_threshold, 0.60, 0, 1);
    const match_count = Math.floor(num(body.match_count, 20, 1, 50));
    const min_score = num(body.min_score, 0, 0, 100);
    const verdict_filter = Array.isArray(body.verdict_filter)
      ? body.verdict_filter.filter((v): v is string => typeof v === "string").slice(0, 8).map((v) => v.slice(0, 32))
      : null;

    if (!query.trim() || !org_id) {
      return new Response(JSON.stringify({ error: "query and org_id are required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // The searched organization must be the caller's own. search_talent_pool also
    // re-checks membership in the database, so this is a second, earlier line.
    const orgError = requireOwnOrg(access.caller, org_id);
    if (orgError) return orgError;

    const openaiKey = getOpenAIApiKey();
    if (!openaiKey) return missingOpenAIKeyResponse(corsHeaders);

    // Enrich query for better semantic match against candidate profiles
    const enrichedQuery = `Find candidates who: ${query}. Skills, experience, seniority, role alignment.`;

    // Embed the search query
    const embedResponse = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${openaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: enrichedQuery,
        dimensions: 1536,
      }),
    });

    if (!embedResponse.ok) {
      throw new Error(`OpenAI Embeddings error: ${await embedResponse.text()}`);
    }

    const embedData = await embedResponse.json();
    const queryEmbedding: number[] = embedData.data[0].embedding;

    // Run vector similarity search via RPC
    const { data: results, error: searchErr } = await supabase.rpc("search_talent_pool", {
      _org_id: org_id,
      _query_embedding: `[${queryEmbedding.join(",")}]`,
      _match_threshold: match_threshold,
      _match_count: match_count,
      _min_score: min_score,
      _verdict_filter: verdict_filter,
    });

    if (searchErr) throw searchErr;

    return new Response(JSON.stringify({
      success: true,
      query,
      results: results ?? [],
      count: (results ?? []).length,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (err) {
    console.error("b2b-talent-search error:", err instanceof Error ? err.message : "error");
    return new Response(JSON.stringify({ error: "search_failed", message: "The search could not be completed. Please try again." }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
