import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { tryResolveEdgeOpenAIKey } from "../_shared/openaiKey.ts";
import { rateLimited, tooManyRequests } from "../_shared/abuseLimit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Lightweight ATS teaser: returns the score and every flaw the analysis found.
// No credits consumed — this is the freemium hook.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { cvText, jobDescription, outputLanguage } = body;

    if (!cvText || typeof cvText !== "string" || cvText.trim().length < 50) {
      return new Response(
        JSON.stringify({ error: "CV text must be at least 50 characters" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "Authorization required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: "Invalid authentication" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (!user.email_confirmed_at && !user.confirmed_at) {
      return new Response(
        JSON.stringify({ error: "Confirm your email before using this analysis." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // The teaser is the free ATS preview (no credits, by design). When it runs on the platform
    // key it is capped per account so it cannot be used as an open-ended proxy. A caller's own
    // key costs the platform nothing and is not limited here.
    const usesOwnKey = typeof body.customApiKey === "string" && body.customApiKey.trim().startsWith("sk-");
    if (!usesOwnKey && rateLimited(`ats-teaser:${user.id}`, 30, 60 * 60_000)) return tooManyRequests();

    const keyResult = tryResolveEdgeOpenAIKey(body, corsHeaders);
    if ('response' in keyResult) return keyResult.response;
    const OPENAI_API_KEY = keyResult.key;

    const lang = outputLanguage || "English";
    const jdSection = jobDescription?.trim()
      ? `\n\nTARGET JOB DESCRIPTION:\n${jobDescription.trim().slice(0, 8000)}`
      : "";

    const systemPrompt = `You are an ATS (Applicant Tracking System) expert. Analyze the CV against the job description (if provided) and respond ONLY with valid JSON.

Return this exact JSON structure:
{
  "ats_score": <integer 0-100>,
  "flaws": [
    "<specific flaw or missing keyword #1>",
    "<specific flaw or missing keyword #2>",
    "<specific flaw or missing keyword #3>",
    "<specific flaw or missing keyword #4>",
    "<specific flaw or missing keyword #5>",
    "<specific flaw or missing keyword #6>",
    "<specific flaw or missing keyword #7>",
    "<specific flaw or missing keyword #8>"
  ],
  "top_strength": "<one sentence: what the CV does best>"
}

Rules:
- ats_score: honest ATS compatibility score (most CVs score 30-70)
- flaws: exactly 6-8 specific, actionable issues (missing keywords, formatting, weak verbs, gaps, etc.)
- Write in ${lang}
- Return ONLY the JSON object, no markdown fences`;

    const userPrompt = `CV/RESUME:\n${cvText.trim().slice(0, 20000)}${jdSection}`;

    const aiResponse = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.3,
        max_tokens: 600,
      }),
    });

    if (!aiResponse.ok) {
      return new Response(
        JSON.stringify({ error: "AI analysis failed. Please try again." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const aiData = await aiResponse.json();
    const finishReason = String(aiData.choices?.[0]?.finish_reason || "");
    const raw = aiData.choices?.[0]?.message?.content?.trim() ?? "";
    if (finishReason === "length" || !raw) {
      return new Response(
        JSON.stringify({ error: "Analysis was incomplete. Please retry." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let parsed: { ats_score: number; flaws: string[]; top_strength: string };
    try {
      // Strip markdown fences if present
      const json = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/i, "").trim();
      parsed = JSON.parse(json);
    } catch {
      console.error("Failed to parse AI JSON:", raw);
      return new Response(
        JSON.stringify({ error: "Analysis parsing failed. Please retry." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!Number.isFinite(Number(parsed.ats_score))) {
      return new Response(
        JSON.stringify({ error: "Analysis did not return a score. Please retry." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.ats_score))));
    const allFlaws: string[] = Array.isArray(parsed.flaws) ? parsed.flaws.slice(0, 8) : [];
    const totalFlaws = allFlaws.length;

    return new Response(
      JSON.stringify({
        ats_score: score,
        visible_flaws: allFlaws,
        hidden_flaws_count: 0,
        total_flaws: totalFlaws,
        top_strength: parsed.top_strength ?? "",
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("ats-teaser error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
