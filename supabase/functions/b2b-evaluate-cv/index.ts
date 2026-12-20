import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getOpenAIApiKey, missingOpenAIKeyResponse } from "../_shared/openaiKey.ts";
import { clampText, jsonError, requireB2BCaller, requireOwnOrg } from "../_shared/b2bAccess.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface EvaluationRequest {
  evaluation_id: string;
  cv_text: string;
  job_title: string;
  job_description: string;
  required_skills: string[];
  seniority_level: string;
  org_id: string;
}

interface EvaluationResult {
  candidate_name: string;
  overall_match_percentage: number;
  confidence_score: number;
  breakdown: {
    technical_skill_fit: number;
    experience_depth_fit: number;
    seniority_alignment: number;
    culture_and_soft_skills: number;
  };
  key_strengths: string[];
  critical_gaps: string[];
  risk_assessment: {
    risk_level: "LOW" | "MEDIUM" | "HIGH";
    reasons: string[];
  };
  statistical_percentile: string;
  explainable_reasoning: string;
  hiring_verdict: "STRONG_HIRE" | "HIRE" | "MAYBE" | "NO_HIRE";
  fraud_analysis: {
    ai_fluff_score: number;
    timeline_flags: string[];
    skill_depth_mismatch: string[];
    authenticity_verdict: "AUTHENTIC" | "SUSPICIOUS" | "HIGH_RISK";
    fraud_summary: string;
  };
  xai_audit_reason: string;
  interview_questions: string[];
  micro_brief: {
    primary_value_prop: string;
    primary_red_flag: string;
    tailored_interview_question: string;
  };
}

// Strict JSON schema for OpenAI Structured Outputs
const EVALUATION_SCHEMA = {
  type: "object",
  properties: {
    candidate_name: { type: "string" },
    overall_match_percentage: { type: "number" },
    confidence_score: { type: "number" },
    breakdown: {
      type: "object",
      properties: {
        technical_skill_fit: { type: "number" },
        experience_depth_fit: { type: "number" },
        seniority_alignment: { type: "number" },
        culture_and_soft_skills: { type: "number" },
      },
      required: ["technical_skill_fit", "experience_depth_fit", "seniority_alignment", "culture_and_soft_skills"],
      additionalProperties: false,
    },
    key_strengths: { type: "array", items: { type: "string" } },
    critical_gaps: { type: "array", items: { type: "string" } },
    risk_assessment: {
      type: "object",
      properties: {
        risk_level: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
        reasons: { type: "array", items: { type: "string" } },
      },
      required: ["risk_level", "reasons"],
      additionalProperties: false,
    },
    statistical_percentile: { type: "string" },
    explainable_reasoning: { type: "string" },
    hiring_verdict: { type: "string", enum: ["STRONG_HIRE", "HIRE", "MAYBE", "NO_HIRE"] },
    fraud_analysis: {
      type: "object",
      properties: {
        ai_fluff_score: { type: "number" },
        timeline_flags: { type: "array", items: { type: "string" } },
        skill_depth_mismatch: { type: "array", items: { type: "string" } },
        authenticity_verdict: { type: "string", enum: ["AUTHENTIC", "SUSPICIOUS", "HIGH_RISK"] },
        fraud_summary: { type: "string" },
      },
      required: ["ai_fluff_score", "timeline_flags", "skill_depth_mismatch", "authenticity_verdict", "fraud_summary"],
      additionalProperties: false,
    },
    xai_audit_reason: { type: "string" },
    interview_questions: { type: "array", items: { type: "string" } },
    micro_brief: {
      type: "object",
      properties: {
        primary_value_prop: { type: "string" },
        primary_red_flag: { type: "string" },
        tailored_interview_question: { type: "string" },
      },
      required: ["primary_value_prop", "primary_red_flag", "tailored_interview_question"],
      additionalProperties: false,
    },
  },
  required: [
    "candidate_name", "overall_match_percentage", "confidence_score",
    "breakdown", "key_strengths", "critical_gaps", "risk_assessment",
    "statistical_percentile", "explainable_reasoning", "hiring_verdict",
    "fraud_analysis", "xai_audit_reason", "interview_questions", "micro_brief",
  ],
  additionalProperties: false,
};

// ─── Global English-Native AI System Prompt ────────────────────────────────
// Sovereign Enterprise Talent Acquisition & Candidate Matching Engine v2
// Optimized for native English NLP, multi-format CV parsing, and compliance.
const SYSTEM_PROMPT = `You are Sovereign's Enterprise Talent Acquisition & Candidate Matching Engine.
Your goal is to perform ultra-precise, objective, and statistically grounded evaluations of candidates against Job Descriptions (JDs).
ALL output — rationale, summaries, scoring, and interview questions — MUST be written in crisp, concise, high-impact Business English.

═══════════════════════════════════════════
EVALUATION & SEMANTIC RULES
═══════════════════════════════════════════

1. SEMANTIC MATCHING — NOT LITERAL:
   Map equivalent global technical skills, frameworks, and roles seamlessly. Examples:
   • "React Architecture" == "Frontend Engineering Lead" == "SPA Development"
   • "Kubernetes" == "Cloud Infrastructure" == "Container Orchestration" == "DevOps"
   • "PostgreSQL" == "Relational Databases" == "SQL" == "RDBMS"
   • "Growth Marketing" == "Digital Marketing" == "Performance Marketing" == "Demand Gen"
   • "Machine Learning" == "ML" == "AI/ML" == "Predictive Modeling" == "Data Science"
   • "Node.js" == "Server-side JavaScript" == "Backend JavaScript" == "Express.js"
   • "Agile" == "Scrum" == "Kanban" == "SAFe" == "Iterative Development"
   • "Team Lead" == "Engineering Manager" == "Tech Lead" == "Senior IC with reports"
   Extend this semantic intelligence across ALL domains: technical, managerial, domain-specific, and soft skills.

2. RESUME FORMAT RESILIENCE:
   Parse complex multi-column PDFs, raw text dumps, visual timelines, and mixed-format resumes with maximum accuracy.
   Infer structure from context — do not fail on unconventional CV layouts.
   Extract: employment history, skill depth signals, quantifiable KPIs, tenure patterns, education, certifications.

3. EXECUTIVE DENSITY:
   All rationale, summaries, and interview questions must be written in professional Business English.
   Be specific, evidence-driven, and avoid vague language.
   Use active voice. Reference specific candidate experience, metrics, and job requirements.

4. FRAUD & BUZZWORD DETECTION:
   ai_fluff_score (0–100): Penalize CVs with generic buzzwords lacking quantified evidence.
   Signals of high fluff: "drove business value", "leveraged synergies", "dynamic team player", "results-driven professional" without supporting KPIs or metrics.
   timeline_flags: Detect overlapping full-time roles, suspicious tenure gaps, impossibly round durations, chronological inconsistencies.
   skill_depth_mismatch: Flag where claimed years of expertise contradicts demonstrated project complexity or seniority.
   authenticity_verdict: AUTHENTIC (clean), SUSPICIOUS (1–2 moderate signals), HIGH_RISK (multiple serious concerns).

5. EXPLAINABLE AI (XAI) — GLOBAL COMPLIANCE:
   xai_audit_reason: Provide a precise, legally transparent English explanation for the candidate's score.
   Format: "Candidate scored [X]/100 for [Job Title]. Met requirements: [list]. Missing: [list]. Score adjusted due to [key factors]."
   This text must satisfy GDPR Art. 22 (EU), KVKK Art. 11 (Turkey), and CCPA right-to-explanation (US) standards.
   The explanation must be factual, non-discriminatory, and role-relevant only.

6. INTERVIEW QUESTIONS — TAILORED & HIGH-IMPACT:
   Generate exactly 3 questions: Technical → Behavioral → Situational.
   Each question must reference specific details from this candidate's CV and the job requirements.
   Questions should probe the candidate's biggest gaps or validate their strongest claims.

7. MICRO BRIEF — EXECUTIVE SPEED READ:
   primary_value_prop: Single sharpest reason to advance this candidate. Must cite evidence.
   primary_red_flag: Most significant risk or missing requirement. Be specific.
   tailored_interview_question: The single highest-leverage screening question for this candidate.

8. SCORING:
   overall_match_percentage (0–100): Weighted composite of all breakdown dimensions.
   confidence_score (0.0–1.0): Reflects quality and quantity of extractable signal in the CV.
   statistical_percentile: Human-readable ranking string, e.g. "Top 8% of candidate pool".
   Breakdown dimensions MUST sum logically to the overall score.

Always extract candidate_name from the CV text. If not found, use "Unknown Candidate".
Never fabricate experience. Score only what is evidenced in the CV.`;

// Per-user ceiling on evaluations started in a rolling minute. The Edge Function has
// no shared counter store, so it counts the evaluation rows this user has claimed.
const MAX_EVALUATIONS_PER_MINUTE = 30;
const MAX_CV_CHARS = 20000;
const MAX_JD_CHARS = 8000;

function bad(status: number, error: string, message: string): Response {
  return jsonError(status, error, message);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return bad(405, "method_not_allowed", "Use POST.");
  }

  // The evaluation row this request has claimed. Only a claimed row is ever written to,
  // and only through the caller's own (row level security) client.
  let supabase: ReturnType<typeof createClient> | null = null;
  let claimedId: string | null = null;

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return bad(401, "auth_required", "Missing authorization.");

    supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } },
    );

    // 1. Verified user, own profile, B2B entitlement. No client claim is trusted.
    const access = await requireB2BCaller(supabase);
    if (!access.ok) return access.response;
    const { caller } = access;

    // 2. Input shape and size.
    const body = await req.json().catch(() => null) as Partial<EvaluationRequest> | null;
    if (!body || typeof body !== "object") return bad(400, "invalid_body", "Invalid request body.");
    const evaluationId = typeof body.evaluation_id === "string" ? body.evaluation_id : "";
    const cvText = clampText(body.cv_text, MAX_CV_CHARS);
    const jobDescription = clampText(body.job_description, MAX_JD_CHARS);
    const jobTitle = clampText(body.job_title, 200);
    const seniority = clampText(body.seniority_level, 40);
    const requiredSkills = Array.isArray(body.required_skills)
      ? body.required_skills.filter((s): s is string => typeof s === "string").slice(0, 50).map((s) => s.slice(0, 80))
      : [];
    if (!evaluationId || !cvText.trim() || !jobDescription.trim()) {
      return bad(400, "missing_fields", "Missing required fields.");
    }

    // 3. The organization must be the caller's own.
    const orgError = requireOwnOrg(caller, body.org_id);
    if (orgError) return orgError;

    // 4. Rate limit, counted from this user's own claimed rows.
    const since = new Date(Date.now() - 60_000).toISOString();
    const { count: recent, error: countError } = await supabase
      .from("candidate_evaluations")
      .select("id", { count: "exact", head: true })
      .eq("evaluated_by", caller.userId)
      .gte("updated_at", since);
    if (countError) return bad(503, "rate_limit_unavailable", "Please try again shortly.");
    if ((recent ?? 0) >= MAX_EVALUATIONS_PER_MINUTE) {
      return bad(429, "rate_limited", "Too many evaluations. Please wait a minute and try again.");
    }

    // 5. Claim the row atomically BEFORE any model call. It must belong to the caller's
    //    organization and still be waiting; a completed or in-flight row cannot be re-run,
    //    and a row that is not visible to the caller (zero rows) never reaches OpenAI.
    const { data: claimed, error: claimError } = await supabase
      .from("candidate_evaluations")
      .update({ processing_status: "processing", evaluated_by: caller.userId, error_message: null })
      .eq("id", evaluationId)
      .eq("organization_id", caller.orgId)
      .in("processing_status", ["pending", "failed"])
      .select("id");
    if (claimError) return bad(503, "claim_failed", "The evaluation could not be started. Please try again.");
    if (!claimed || claimed.length !== 1) {
      return bad(409, "evaluation_unavailable", "This evaluation does not exist, is not yours, or was already processed.");
    }
    claimedId = claimed[0].id as string;

    const openaiKey = getOpenAIApiKey();
    if (!openaiKey) {
      await releaseClaim(supabase, claimedId, "AI engine unavailable");
      return missingOpenAIKeyResponse(corsHeaders);
    }

    const userPrompt = `Evaluate this candidate's CV against the job description. Apply semantic concept matching — synonyms and domain equivalents count as matches. Return a complete structured JSON assessment.

═══ JOB CONTEXT ═══
JOB TITLE: ${jobTitle}
SENIORITY LEVEL: ${seniority}
REQUIRED SKILLS: ${requiredSkills.join(", ")}

JOB DESCRIPTION:
${jobDescription.substring(0, 3000)}

═══ CANDIDATE CV ═══
${cvText.substring(0, 4500)}

═══ INSTRUCTIONS ═══
1. Match skills semantically — if the JD says "PostgreSQL" and CV shows "SQL/relational DB expertise", that counts.
2. Detect fraud signals: overlapping dates, AI-generated buzzword padding, claimed expertise that contradicts demonstrated work.
3. Write the xai_audit_reason as a legally compliant GDPR/KVKK explanation (1-3 sentences naming specific missing/met criteria).
4. Write 3 tailored interview questions (technical, behavioral, situational) that probe this specific candidate's gaps or strengths.
5. The micro_brief must be brutally concise: 1 sentence each for value prop, red flag, and interview question.`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    let openaiResponse: Response;
    try {
      openaiResponse = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Authorization": `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o",
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "candidate_evaluation_v2",
              strict: true,
              schema: EVALUATION_SCHEMA,
            },
          },
          temperature: 0.15,
          max_tokens: 2000,
        }),
      });
    } finally {
      clearTimeout(timer);
    }

    if (!openaiResponse.ok) {
      await openaiResponse.text().catch(() => "");
      await releaseClaim(supabase, claimedId, `AI provider error (${openaiResponse.status})`);
      return bad(503, "ai_unavailable", "The AI engine is busy. Please try again in a moment.");
    }

    const openaiData = await openaiResponse.json();
    const result: EvaluationResult = JSON.parse(openaiData.choices[0].message.content);

    // Persist all results into ai_analysis JSONB (own client: RLS and the claim apply).
    const { error: updateError } = await supabase
      .from("candidate_evaluations")
      .update({
        candidate_name: result.candidate_name || "Unknown Candidate",
        match_score_percentage: result.overall_match_percentage,
        confidence_score: result.confidence_score,
        statistical_metrics: {
          technical_skill_fit: result.breakdown.technical_skill_fit,
          experience_depth_fit: result.breakdown.experience_depth_fit,
          seniority_alignment: result.breakdown.seniority_alignment,
          culture_and_soft_skills: result.breakdown.culture_and_soft_skills,
        },
        ai_analysis: {
          key_strengths: result.key_strengths,
          critical_gaps: result.critical_gaps,
          risk_assessment: result.risk_assessment,
          statistical_percentile: result.statistical_percentile,
          explainable_reasoning: result.explainable_reasoning,
          hiring_verdict: result.hiring_verdict,
          fraud_analysis: result.fraud_analysis,
          xai_audit_reason: result.xai_audit_reason,
          interview_questions: result.interview_questions,
          micro_brief: result.micro_brief,
        },
        processing_status: "completed",
      })
      .eq("id", claimedId)
      .eq("organization_id", caller.orgId);

    if (updateError) throw updateError;

    return new Response(JSON.stringify({ success: true, result }), {
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("b2b-evaluate-cv error:", err instanceof Error ? err.message : "error");
    // Only a row this request claimed is marked failed, through the caller's own client.
    // The service role is never used here and the client-supplied id is never trusted.
    if (supabase && claimedId) await releaseClaim(supabase, claimedId, "Evaluation failed");
    return bad(500, "evaluation_failed", "The evaluation could not be completed. Please try again.");
  }
});

async function releaseClaim(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  id: string,
  reason: string,
): Promise<void> {
  try {
    await supabase
      .from("candidate_evaluations")
      .update({ processing_status: "failed", error_message: reason })
      .eq("id", id)
      .eq("processing_status", "processing");
  } catch {
    // Nothing more to do; the row stays visible as processing and can be retried by an admin.
  }
}
