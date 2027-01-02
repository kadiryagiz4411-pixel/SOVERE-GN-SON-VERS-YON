/**
 * b2b-evaluate-cv: Sovereign Agency document analysis (AI-assisted document evidence reports).
 *
 * Reads ONE uploaded CV and reports what the document states, with excerpts, next to the job requirements the
 * customer wrote. It does not evaluate the person: there is no score, no ranking, no hire / reject / shortlist
 * label and no risk or authenticity label. The model output is untrusted: every excerpt is checked against the
 * document text on the server (see _shared/evidenceReport.ts) and anything it cannot back up is dropped.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getOpenAIApiKey, missingOpenAIKeyResponse } from "../_shared/openaiKey.ts";
import { clampText, jsonError, requireB2BCaller, requireOwnOrg } from "../_shared/b2bAccess.ts";
import {
  extractStoredDocument,
  pathBelongsToOrganization,
  requestTextMatchesDocument,
} from "../_shared/documentExtract.ts";
import {
  buildExtractionUserPrompt,
  EVIDENCE_EXTRACTION_JSON_SCHEMA,
  EVIDENCE_EXTRACTION_SYSTEM_PROMPT,
  EVIDENCE_SCHEMA_VERSION,
  parseRequirements,
  validateAiExtraction,
} from "../_shared/evidenceReport.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface EvaluationRequest {
  evaluation_id: string;
  cv_text: string;
  job_title: string;
  job_description: string;
  /** The job requirements as the customer wrote them. */
  required_skills: string[];
  requirements?: string[];
  seniority_level?: string;
  org_id: string;
}

// Per-user ceiling on analyses started in a rolling minute. The Edge Function has
// no shared counter store, so it counts the evaluation rows this user has claimed.
const MAX_EVALUATIONS_PER_MINUTE = 30;
// Server-side backstop for the 2,000-file upload limit shown in the bulk uploader (src/config/b2bLimits.ts
// MAX_BULK_UPLOAD_FILES): an organization may not have more documents than this waiting or in flight at once.
// Counted from the organization's own rows, so a client that skips the interface check is still refused here.
const MAX_QUEUED_DOCUMENTS = 2000;
const MAX_CV_CHARS = 12000;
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
    const requestCvText = clampText(body.cv_text, MAX_CV_CHARS);
    let jobDescription = clampText(body.job_description, MAX_JD_CHARS);
    let jobTitle = clampText(body.job_title, 200);
    let requirements = parseRequirements([
      ...(Array.isArray(body.required_skills) ? body.required_skills : []),
      ...(Array.isArray(body.requirements) ? body.requirements : []),
    ].filter((s): s is string => typeof s === "string").slice(0, 60).map((s) => s.slice(0, 200)));
    if (!evaluationId || !jobDescription.trim()) {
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
      return bad(429, "rate_limited", "Too many analyses. Please wait a minute and try again.");
    }

    // 4b. Queue ceiling for the organization (waiting + in flight), counted before the model is called.
    const { count: queued, error: queueError } = await supabase
      .from("candidate_evaluations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", caller.orgId)
      .in("processing_status", ["pending", "processing"]);
    if (queueError) return bad(503, "queue_check_unavailable", "Please try again shortly.");
    if ((queued ?? 0) >= MAX_QUEUED_DOCUMENTS) {
      return bad(429, "queue_limit_exceeded", `At most ${MAX_QUEUED_DOCUMENTS} documents can be queued for analysis at once. Wait for the queue to finish and upload the rest.`);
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
      .select("id, candidate_name, job_posting_id, organization_id, cv_storage_path");
    if (claimError) return bad(503, "claim_failed", "The analysis could not be started. Please try again.");
    if (!claimed || claimed.length !== 1) {
      return bad(409, "evaluation_unavailable", "This document does not exist, is not yours, or was already processed.");
    }
    claimedId = claimed[0].id as string;
    const documentLabel = typeof claimed[0].candidate_name === "string" ? claimed[0].candidate_name : "";
    const jobPostingId = typeof claimed[0].job_posting_id === "string" ? claimed[0].job_posting_id : "";
    const storagePath = typeof claimed[0].cv_storage_path === "string" ? claimed[0].cv_storage_path : "";
    if (!storagePath || !pathBelongsToOrganization(storagePath, caller.orgId)) {
      await releaseClaim(supabase, claimedId, "Stored document is unavailable");
      return bad(409, "document_unavailable", "The uploaded document for this evaluation could not be loaded.");
    }
    const downloaded = await supabase.storage.from("organization-cvs").download(storagePath);
    if (downloaded.error || !downloaded.data) {
      await releaseClaim(supabase, claimedId, "Stored document is unavailable");
      return bad(409, "document_unavailable", "The uploaded document for this evaluation could not be loaded.");
    }
    let cvText = "";
    let extraction: Record<string, unknown> | null = null;
    const fileBytes = await downloaded.data.arrayBuffer();
    try {
      cvText = clampText(await extractStoredDocument(fileBytes, storagePath), MAX_CV_CHARS);
      extraction = { method: storagePath.toLowerCase().endsWith(".pdf") ? "pdf_text" : "stored_document", ocrUsed: false, status: "complete" };
    } catch (extractError) {
      const reason = extractError instanceof Error ? extractError.message : "";
      if (reason === "ocr_required" || reason === "image_only_or_empty_pdf") {
        const ocr = await extractWithServerOcr(authHeader, evaluationId, caller.orgId);
        if (!ocr.ok) {
          await releaseClaim(supabase, claimedId, "Stored document could not be read");
          return bad(ocr.status, ocr.error, ocr.message);
        }
        cvText = clampText(ocr.text, MAX_CV_CHARS);
        extraction = ocr.extraction;
      } else {
        await releaseClaim(supabase, claimedId, "Stored document could not be read");
        return bad(409, "document_unreadable", "The uploaded document could not be read. The request text was not used.");
      }
    }
    if (cvText.trim().length < 20) {
      await releaseClaim(supabase, claimedId, "Stored document could not be read");
      return bad(409, "document_unreadable", "The uploaded document could not be read. The request text was not used.");
    }
    if (!requestTextMatchesDocument(requestCvText, cvText)) {
      await releaseClaim(supabase, claimedId, "Request text does not match the uploaded document");
      return bad(409, "document_mismatch", "The submitted text does not match the uploaded document.");
    }
    if (jobPostingId) {
      const { data: storedJob } = await supabase
        .from("job_postings")
        .select("title, description, required_skills, nice_to_have_skills")
        .eq("id", jobPostingId)
        .eq("organization_id", caller.orgId)
        .maybeSingle();
      if (!storedJob) {
        await releaseClaim(supabase, claimedId, "Stored job posting is unavailable");
        return bad(409, "job_unavailable", "The saved job posting for this document could not be loaded.");
      }
      jobTitle = clampText(storedJob.title, 200);
      jobDescription = clampText(storedJob.description, MAX_JD_CHARS);
      const storedRequirements = [
        ...(Array.isArray(storedJob.required_skills) ? storedJob.required_skills : []),
        ...(Array.isArray(storedJob.nice_to_have_skills) ? storedJob.nice_to_have_skills : []),
      ].filter((item): item is string => typeof item === "string");
      if (storedRequirements.length) requirements = parseRequirements(storedRequirements.slice(0, 60).map((item) => item.slice(0, 200)));
    }

    const openaiKey = getOpenAIApiKey();
    if (!openaiKey) {
      await releaseClaim(supabase, claimedId, "AI engine unavailable");
      return missingOpenAIKeyResponse(corsHeaders);
    }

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
            { role: "system", content: EVIDENCE_EXTRACTION_SYSTEM_PROMPT },
            { role: "user", content: buildExtractionUserPrompt(cvText, requirements, `${jobTitle}\n${jobDescription}`) },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "document_evidence_extraction_v1",
              strict: true,
              schema: EVIDENCE_EXTRACTION_JSON_SCHEMA,
            },
          },
          temperature: 0,
          max_tokens: 3000,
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
    const raw = JSON.parse(openaiData.choices[0].message.content);

    // The model output is a proposal. The report is what the document text confirms.
    const report = validateAiExtraction(raw, { documentText: cvText, requirements, documentLabel });

    // Stored in ai_analysis (own client: RLS and the claim apply). The old score columns stay empty:
    // no score, no confidence figure and no category is produced for a person.
    const { error: updateError } = await supabase
      .from("candidate_evaluations")
      .update({
        candidate_name: report.documentLabel,
        match_score_percentage: null,
        confidence_score: null,
        statistical_metrics: null,
        ai_analysis: { schema_version: EVIDENCE_SCHEMA_VERSION, evidence_report: report, extraction },
        cv_text_extracted: cvText,
        processing_status: "completed",
      })
      .eq("id", claimedId)
      .eq("organization_id", caller.orgId);

    if (updateError) throw updateError;

    return new Response(JSON.stringify({ success: true, report, extraction }), {
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("b2b-evaluate-cv error:", err instanceof Error ? err.message : "error");
    // Only a row this request claimed is marked failed, through the caller's own client.
    // The service role is never used here and the client-supplied id is never trusted.
    if (supabase && claimedId) await releaseClaim(supabase, claimedId, "Analysis failed");
    return bad(500, "evaluation_failed", "The analysis could not be completed. Please try again.");
  }
});

function appOrigin(): string {
  const configured = String(Deno.env.get("SOVEREIGN_APP_ORIGIN") || "https://sovereignapp.pro").replace(/\/$/, "");
  if (configured === "https://sovereignapp.pro" || configured === "http://127.0.0.1:4173" || configured === "http://localhost:4173") {
    return configured;
  }
  return "https://sovereignapp.pro";
}

async function extractWithServerOcr(
  authHeader: string,
  evaluationId: string,
  orgId: string | null,
): Promise<{ ok: true; text: string; extraction: Record<string, unknown> } | { ok: false; status: number; error: string; message: string }> {
  if (!orgId) {
    return { ok: false, status: 409, error: "document_unreadable", message: "The uploaded document could not be read. The request text was not used." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  try {
    const response = await fetch(`${appOrigin()}/api/documents/extract`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ evaluation_id: evaluationId, org_id: orgId }),
    });
    const payload = await response.json().catch(() => ({})) as { text?: unknown; extraction?: Record<string, unknown>; error?: unknown; message?: unknown };
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    if (!response.ok || text.length < 20) {
      return {
        ok: false,
        status: response.status === 504 ? 504 : 409,
        error: typeof payload.error === "string" ? payload.error : "document_unreadable",
        message: "The uploaded document could not be read. The request text was not used.",
      };
    }
    return { ok: true, text, extraction: payload.extraction && typeof payload.extraction === "object" ? payload.extraction : { method: "pdf_ocr", ocrUsed: true } };
  } catch {
    return { ok: false, status: 504, error: "ocr_timeout", message: "Reading this scanned document took too long. Please try again or upload a clearer file." };
  } finally {
    clearTimeout(timer);
  }
}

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
