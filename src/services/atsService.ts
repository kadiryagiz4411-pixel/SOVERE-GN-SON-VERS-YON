/**
 * atsService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Dual-sided ATS Matching Engine for Sovereign.
 *
 * B2C: analyzeATSMatch()   — score + gap analysis for a single resume vs JD
 *      generateATSFix()    — AI rewrites bullet points, injecting missing keywords
 *
 * Architecture:
 *  Stage 1 — deterministic keyword matching (instant, zero cost)
 *  Stage 2 — GPT-4o-mini gap narrative + fix suggestions (cheap)
 *  Stage 3 — GPT-4o bullet rewrite (only when user clicks "1-Click ATS Fix")
 */

import { postLiveJson } from "@/lib/liveGenerate";
import { sanitizeAiText, sanitizeList } from "@/lib/ai/sanitizer";
import { compareDocumentTerms } from "@/lib/matchScore";

// ─── Types ────────────────────────────────────────────────────────────────────



export interface ATSSkillGap {
  keyword: string;
  /** Semantic category: 'technical' | 'soft' | 'tool' | 'domain' */
  category: "technical" | "soft" | "tool" | "domain";
  importance: "must_have" | "nice_to_have";
}

export interface FormattingError {
  issue: string;
  suggestion: string;
}

export interface ATSAnalysisResult {
  /** 0–100 composite ATS match score */
  matchScore: number;
  /** Matched keywords found in both JD and resume */
  matchedKeywords: string[];
  /** Keywords in JD missing from resume */
  hardSkillGaps: ATSSkillGap[];
  softSkillGaps: ATSSkillGap[];
  formattingErrors: FormattingError[];
  /** One-sentence summary of the match */
  summary: string;
  /** AI-generated narrative gaps (populated if AI mode used) */
  aiNarrative?: string;
  narrativeError?: string;
  fromAI: boolean;
}

export interface ATSFixResult {
  originalBullets: string[];
  rewrittenBullets: string[];
  keywordsInjected: string[];
  coverLetterOpener: string;
}

// ─── Keyword extraction (deterministic) ──────────────────────────────────────

const STOP_WORDS = new Set([
  "the","a","an","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","are","was","were","be","been","have","has","had",
  "do","does","did","will","would","could","should","may","might","must",
  "this","that","these","those","it","its","we","our","you","your",
  "they","their","he","she","him","her","who","what","when","where","how",
  "not","no","nor","so","yet","both","either","neither","whether",
  "if","then","than","as","such","also","about","above","after","before",
]);

const SOFT_SKILL_WORDS = new Set([
  "communication","leadership","teamwork","collaboration","problem-solving",
  "analytical","critical thinking","adaptability","creativity","initiative",
  "empathy","attention to detail","time management","organization","mentoring",
  "presentation","stakeholder","negotiation","decision-making","strategic",
  "proactive","self-motivated","results-driven","customer-focused",
]);

function extractKeywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-+#./]/gu, " ")
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w));
}

function extractPhrases(text: string): string[] {
  const lower = text.toLowerCase();
  // Common multi-word skills/tech phrases
  const phraseRegex =
    /\b(?:react\.?js?|node\.?js?|next\.?js?|vue\.?js?|type ?script|java ?script|python|c\+\+|c#|\.net|go ?lang|rust|kotlin|swift|aws|gcp|azure|ci\/cd|rest ?api|graph ?ql|postgre ?s?|mongo ?db|redis|docker|kubernetes|machine learning|deep learning|natural language|computer vision|data science|agile|scrum|devops|git\b|sql|nosql|spring boot|django|fastapi|flask|express\.?js|tailwind|sass|webpack|vite|jest|cypress|selenium|figma|sketch|adobe|jira|confluence|salesforce|hubspot|power ?bi|tableau|excel|word|powerpoint)\b/gi;

  return [...new Set((lower.match(phraseRegex) || []).map(p => p.trim()))];
}

// ─── Stage 1: deterministic scoring ──────────────────────────────────────────

function deterministicScore(resumeText: string, jdText: string): {
  score: number;
  matched: string[];
  missing: string[];
  softMissing: string[];
} {
  const overlap = compareDocumentTerms(jdText, resumeText);
  const matched = overlap.matched;
  const missing: string[] = [];
  const softMissing: string[] = [];
  for (const kw of overlap.missing) {
    if (SOFT_SKILL_WORDS.has(kw)) softMissing.push(kw);
    else missing.push(kw);
  }
  return { score: overlap.score, matched, missing, softMissing };
}

function detectFormattingErrors(resumeText: string): FormattingError[] {
  const errors: FormattingError[] = [];
  const lower = resumeText.toLowerCase();

  if (lower.length < 300)
    errors.push({ issue: "Resume appears too short", suggestion: "Aim for at least 400–600 words for an ATS-optimised resume." });

  if (!/\b(?:19|20)\d{2}\b/.test(resumeText))
    errors.push({ issue: "No dates detected", suggestion: "Add start/end dates (MM/YYYY) to each role." });

  if (!/\d+[%x×]|\$[\d,]+|[\d,]+ (?:users|customers|revenue|sales|growth)/.test(resumeText))
    errors.push({ issue: "No quantifiable achievements found", suggestion: "If you have real numbers from your work, include them. Do not add figures you cannot support." });

  if (/\b(?:tables?|columns?|images?|photos?|graphs?|charts?|icons?)\b/i.test(resumeText))
    errors.push({ issue: "Possible table or image content", suggestion: "ATS parsers often miss content in tables. Use plain bullet lists instead." });

  if (resumeText.split(/\n/).some(l => l.length > 200))
    errors.push({ issue: "Long unbroken text blocks detected", suggestion: "Break long paragraphs into concise bullet points (≤ 2 lines each)." });

  return errors;
}

// ─── Public: analyzeATSMatch ──────────────────────────────────────────────────

/**
 * Runs the deterministic Stage 1 analysis.
 * If `useAI` is true, also calls GPT-4o-mini for a narrative gap assessment.
 */
export async function analyzeATSMatch(
  resumeText: string,
  jdText: string,
  useAI = false,
): Promise<ATSAnalysisResult> {
  const { score, matched, missing, softMissing } = deterministicScore(
    resumeText,
    jdText,
  );

  const formattingErrors = detectFormattingErrors(resumeText);

  const hardSkillGaps: ATSSkillGap[] = missing.slice(0, 20).map(kw => ({
    keyword: kw,
    category: extractPhrases(kw).length ? "tool" : "technical",
    importance: score < 50 ? "must_have" : "nice_to_have",
  }));

  const softSkillGaps: ATSSkillGap[] = softMissing.slice(0, 8).map(kw => ({
    keyword: kw,
    category: "soft",
    importance: "nice_to_have",
  }));

  const summary =
    score >= 80
      ? "Strong match — resume aligns well with the job requirements."
      : score >= 60
        ? "Moderate match — a few key skills are missing. Consider tailoring your resume."
        : score >= 40
          ? "Weak match — significant keyword gaps detected. Use the 1-Click ATS Fix."
          : "Poor match — this role may require different skills or experience level.";

  let aiNarrative: string | undefined;
  let narrativeError: string | undefined;

  if (useAI && hardSkillGaps.length > 0) {
    try {
      const live = await postLiveJson<{ narrative?: string; aiNarrative?: string; error?: string }>("/api/ats-narrative", {
        existingCvText: resumeText,
        jobDescription: jdText,
      });
      const narrative = sanitizeAiText(String(live.data?.narrative || live.data?.aiNarrative || ""));
      if (live.ok && narrative.length >= 40) aiNarrative = narrative;
      else narrativeError = live.error || "The gap explanation did not finish. Please try again.";
    } catch {
      narrativeError = "The gap explanation did not finish. Please try again.";
    }
  }

  return {
    matchScore: score,
    matchedKeywords: matched.slice(0, 30),
    hardSkillGaps,
    softSkillGaps,
    formattingErrors,
    summary,
    aiNarrative,
    narrativeError,
    fromAI: useAI,
  };
}

// ─── Public: generateATSFix ───────────────────────────────────────────────────

/**
 * Calls GPT-4o to rewrite the candidate's bullet points,
 * naturally incorporating missing keywords WITHOUT fabricating experience.
 */
export async function generateATSFix(
  resumeText: string,
  jdText: string,
  gaps: ATSSkillGap[],
): Promise<ATSFixResult> {
  const live = await postLiveJson<ATSFixResult & { error?: string; success?: boolean }>("/api/generate-cv", {
    mode: "ats-fix",
    existingCvText: resumeText,
    jobDescription: jdText,
    gaps: gaps.map((gap) => gap.keyword).slice(0, 15),
  });
  const rewrittenBullets = sanitizeList(live.data?.rewrittenBullets);
  if (!live.ok || !rewrittenBullets.length) {
    throw new Error(live.error || "The resume rewrite did not finish. Please try again.");
  }
  return {
    originalBullets: sanitizeList(live.data?.originalBullets),
    rewrittenBullets,
    keywordsInjected: sanitizeList(live.data?.keywordsInjected),
    coverLetterOpener: sanitizeAiText(live.data?.coverLetterOpener || ""),
  };
}

// ─── Utility: score colour helpers ────────────────────────────────────────────

export function getATSScoreColor(score: number): string {
  if (score >= 80) return "text-emerald-400";
  if (score >= 60) return "text-yellow-400";
  if (score >= 40) return "text-amber-400";
  return "text-red-400";
}

export function getATSScoreBg(score: number): string {
  if (score >= 80) return "bg-emerald-500";
  if (score >= 60) return "bg-yellow-500";
  if (score >= 40) return "bg-amber-500";
  return "bg-red-500";
}
