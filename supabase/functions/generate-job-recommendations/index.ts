import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getOpenAIApiKey, missingOpenAIKeyResponse } from "../_shared/openaiKey.ts";
import { grantsPaidAccess } from "../_shared/subscriptionPolicy.ts";
import { badRequest, rateLimited, tooManyRequests } from "../_shared/abuseLimit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { proposal, jobDescription, userSegment, platformType, professionCluster } = await req.json();

    if (!proposal || !jobDescription) {
      return new Response(
        JSON.stringify({ error: "Proposal and job description are required" }),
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
        JSON.stringify({ error: "Confirm your email before using job recommendations." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("subscription_plan, plan_type, subscription_tier, subscription_expires_at, subscription_status, b2b_subscription_status, past_due_since, skills, experience, full_name, profession_cluster, platform_type")
      .eq("user_id", user.id)
      .maybeSingle();

    const plans = [profile?.subscription_plan, profile?.plan_type, profile?.subscription_tier]
      .map((value) => String(value || "").toLowerCase());
    const expired = Boolean(profile?.subscription_expires_at && new Date() > new Date(profile.subscription_expires_at));
    const b2bPlan = plans.some((plan) => plan.includes("enterprise") || plan.includes("b2b"));
    const statusAllowed = grantsPaidAccess(profile?.subscription_status, profile?.past_due_since)
      && (!b2bPlan || !profile?.b2b_subscription_status || grantsPaidAccess(profile.b2b_subscription_status, profile.past_due_since));
    const allowed = !expired && statusAllowed && plans.some((plan) => plan === "pro" || plan === "elite" || plan.includes("enterprise") || plan.includes("b2b"));
    if (!allowed) {
      return new Response(
        JSON.stringify({ error: "This feature requires Pro or Elite plan" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const isElite = plans.some((plan) => plan === "elite" || plan.includes("enterprise") || plan.includes("b2b"));
    const listingCount = isElite ? 15 : 6;

    // Plan-included feature (Pro / Elite). Not charged per use, so it is capped per account.
    if (rateLimited(`job-recommendations:${user.id}`, 10, 60 * 60_000)) return tooManyRequests();
    if (typeof proposal !== "string" || typeof jobDescription !== "string") {
      return badRequest("Proposal and job description must be text.");
    }

    const OPENAI_API_KEY = getOpenAIApiKey();
    if (!OPENAI_API_KEY) return missingOpenAIKeyResponse(corsHeaders);

    const userSkills = profile?.skills?.join(", ") || "not specified";
    const userExperience = profile?.experience || "not specified";
    const cluster = professionCluster || profile?.profession_cluster || "general";
    const platform = platformType || profile?.platform_type || "upwork";

    const systemPrompt = `You suggest illustrative job-search ideas. You do not have access to live job boards, and you must not present an idea as a real open posting.

Based on the user's proposal, the job text they pasted, their skills, and experience, generate EXACTLY ${listingCount} example search ideas they could look up. These are writing prompts, not live listings.

For each idea provide:
1. title: A job title the user could search for
2. platform: A platform name (Upwork, Fiverr, LinkedIn, Indeed, Toptal, Freelancer)
3. company: The word "Example" — do not invent a real company name
4. budget: "Not verified"
5. description: 1-2 sentences describing the kind of work to search for
6. matchScore: An advisory overlap estimate from 40 to 95 based on the user's text. This is not an acceptance probability
7. matchReason: Why this search idea relates to the user's text (1 sentence)
8. skills: Array of 3-5 skills mentioned or implied by the pasted text
9. urgency: "low"
10. postedAgo: "Not a live posting"
11. applicants: 0
12. applyUrl: A platform search URL for the title, not a specific job URL

${isElite ? `ELITE BONUS: Also include for each idea:
- strategyTip: A drafting tip for a search of this kind
- competitorAnalysis: State that live competition data is not available
- bestTimeToApply: State that posting-time data is not available` : ''}

Sort by matchScore descending.

CRITICAL: Return ONLY valid JSON array. No markdown, no code blocks. Do not claim these ideas are current openings.`;

    const userPrompt = `USER PROFILE:
- Skills: ${userSkills}
- Experience: ${userExperience}
- Segment: ${userSegment || "freelancer"}
- Platform focus: ${platform}
- Profession cluster: ${cluster}

THEIR GENERATED PROPOSAL:
${proposal.slice(0, 2000)}

JOB THEY APPLIED TO:
${jobDescription.slice(0, 2000)}

Generate ${listingCount} personalized job recommendations as a JSON array.`;

    // Helper with retry for rate limits
    const fetchWithRetry = async (body: Record<string, unknown>, maxRetries = 3) => {
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        const res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
        if (res.status === 429 && attempt < maxRetries - 1) {
          const wait = Math.pow(2, attempt + 1) * 1000;
          await new Promise(r => setTimeout(r, wait));
          continue;
        }
        return res;
      }
      throw new Error("Max retries exceeded");
    };

    const aiResponse = await fetchWithRetry({
      model: isElite ? "gpt-4o" : "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.7,
    });

    if (!aiResponse.ok) {
      const status = aiResponse.status;
      if (status === 429) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded. Try again shortly." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      if (status === 402) {
        return new Response(JSON.stringify({ error: "AI credits exhausted." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      throw new Error(`AI gateway error: ${status}`);
    }

    const aiData = await aiResponse.json();
    const content = aiData.choices?.[0]?.message?.content || "[]";

    let recommendations = [];
    try {
      const jsonMatch = content.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        recommendations = JSON.parse(jsonMatch[0]);
      } else {
        const cleaned = content.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
        recommendations = JSON.parse(cleaned);
      }
    } catch {
      console.error("Failed to parse AI response");
      recommendations = [];
    }

    // Generate analysis report
    const analysisPrompt = `Based on this proposal and job description, generate an advisory document review. Do not invent verified market statistics. If you mention demand, rates, competition, or trends, describe them as unverified model estimates, not facts.

PROPOSAL: ${proposal.slice(0, 1500)}
JOB: ${jobDescription.slice(0, 1500)}
USER SKILLS: ${userSkills}

Return a JSON object with:
{
  "overallScore": number (0-100),
  "strengths": ["strength1", "strength2", "strength3"],
  "weaknesses": ["weakness1", "weakness2"],
  "marketPosition": "advisory comment on how the draft relates to the pasted job text, not a verified market ranking",
  "improvementAreas": [
    {"area": "name", "currentScore": number, "potentialScore": number, "tip": "how to improve"}
  ],
  "industryInsights": {
    "demandLevel": "high|medium|low",
    "averageRate": "$X-$Y/hr",
    "competitionLevel": "high|medium|low",
    "growthTrend": "growing|stable|declining"
  },
  "weeklyActionPlan": [
    {"day": "Mon-Tue", "action": "what to do", "priority": "high|medium|low"}
  ]
}

CRITICAL: Return ONLY valid JSON. No markdown.`;

    const analysisResponse = await fetchWithRetry({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: "You review application text. Do not invent verified salaries, demand figures, or hiring probabilities. Return only valid JSON." },
        { role: "user", content: analysisPrompt },
      ],
      temperature: 0.3,
    });

    let analysisReport = null;
    if (analysisResponse.ok) {
      const analysisData = await analysisResponse.json();
      const analysisContent = analysisData.choices?.[0]?.message?.content || "";
      try {
        const jsonObjMatch = analysisContent.match(/\{[\s\S]*\}/);
        if (jsonObjMatch) {
          analysisReport = JSON.parse(jsonObjMatch[0]);
        } else {
          const cleanedAnalysis = analysisContent.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
          analysisReport = JSON.parse(cleanedAnalysis);
        }
      } catch {
        console.error("Failed to parse analysis");
      }
    }

    return new Response(
      JSON.stringify({
        recommendations,
        analysisReport,
        plan: isElite ? "elite" : "pro",
        generatedAt: new Date().toISOString(),
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Job recommendations error:", error);
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Failed to generate recommendations" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
