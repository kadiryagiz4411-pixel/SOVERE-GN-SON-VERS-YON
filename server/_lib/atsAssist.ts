/**
 * ATS rewrite and narrative. The browser never calls the model provider.
 * Narrative runs on the uncharged /api/ats-narrative route. Rewrite runs on
 * the paid CV route after the credit gate.
 */
import { jsonNoStore } from './cors.js';
import { completeChatDetailed, parseJsonObject } from './complete.js';
import { sanitizeAiText } from './sanitize.js';
import { CV_WRITER_RULES, HUMAN_SAMPLING } from './tone.js';
import { AI_BUSY_MESSAGE } from './openai.js';
import { generatedDraftFactsOk } from './cvIntegrity.js';

function textOf(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => sanitizeAiText(String(item || '')).trim()).filter(Boolean).slice(0, max);
}

function resumeSupports(resume: string, bullet: string): boolean {
  const source = resume.toLowerCase();
  const words = bullet.toLowerCase().match(/\p{L}[\p{L}\p{N}+#.]{3,}/gu) || [];
  const invented = words.filter((word) => !source.includes(word) && !/^(with|from|that|this|have|were|been|their|about|into|over|under|after|before)$/.test(word));
  return invented.length === 0;
}

export async function handleAtsAssist(
  apiKey: string,
  body: Record<string, unknown>,
  mode: 'ats-fix' | 'ats-narrative',
): Promise<Response> {
  const resume = textOf(body.existingCvText || body.resumeText, 8000);
  const jobDescription = textOf(body.jobDescription, 5000);
  if (resume.length < 50 || jobDescription.length < 50) {
    return jsonNoStore({ success: false, error: 'Paste a resume and a job description of at least 50 characters.' }, 400);
  }

  if (mode === 'ats-narrative') {
    const generated = await completeChatDetailed(apiKey, {
      system: 'Explain document gaps only. Do not invent experience, employers, skills, or metrics. Two or three sentences. No bullet points.',
      user: `RESUME:\n${resume}\n\nJOB DESCRIPTION:\n${jobDescription}`,
      temperature: HUMAN_SAMPLING.temperature,
      top_p: HUMAN_SAMPLING.top_p,
      maxTokens: 220,
    });
    if (generated.finishReason === 'length') {
      return jsonNoStore({ success: false, error: 'The analysis was cut off before it finished. Please try again.' }, 502);
    }
    const narrative = sanitizeAiText(generated.text);
    if (narrative.length < 40) {
      return jsonNoStore({ success: false, error: AI_BUSY_MESSAGE }, 502);
    }
    return jsonNoStore({ success: true, narrative, aiNarrative: narrative });
  }

  const gaps = Array.isArray(body.gaps)
    ? body.gaps.map((item) => textOf(typeof item === 'string' ? item : (item as { keyword?: unknown })?.keyword, 40)).filter(Boolean).slice(0, 15)
    : [];
  const generated = await completeChatDetailed(apiKey, {
    system: `Rewrite experience bullets as the candidate. Keep every claim factual. ${CV_WRITER_RULES}
Return JSON: { "originalBullets": [], "rewrittenBullets": [], "keywordsInjected": [], "coverLetterOpener": "" }.`,
    user: `Rewrite up to 6 bullets. Use a missing keyword only where the resume already shows that work.
KEYWORDS TO CONSIDER ONLY IF ALREADY EVIDENCED: ${gaps.join(', ') || 'none'}

RESUME:
${resume}

JOB DESCRIPTION:
${jobDescription}`,
    json: true,
    temperature: HUMAN_SAMPLING.temperature,
    top_p: HUMAN_SAMPLING.top_p,
    maxTokens: 900,
  });
  if (generated.finishReason === 'length') {
    return jsonNoStore({ success: false, error: 'The resume rewrite was cut off before it finished. Please try again.' }, 502);
  }
  const parsed = parseJsonObject(generated.text);
  const rewrittenBullets = stringList(parsed.rewrittenBullets, 6);
  if (!rewrittenBullets.length || rewrittenBullets.some((bullet) => !resumeSupports(resume, bullet))) {
    return jsonNoStore({ success: false, error: 'The resume rewrite did not finish. Please try again.' }, 502);
  }
  const opener = sanitizeAiText(String(parsed.coverLetterOpener || ''));
  return jsonNoStore({
    success: true,
    originalBullets: stringList(parsed.originalBullets, 6),
    rewrittenBullets,
    keywordsInjected: stringList(parsed.keywordsInjected, 15).filter((keyword) => resume.toLowerCase().includes(keyword.toLowerCase())),
    coverLetterOpener: opener && generatedDraftFactsOk(opener, resume, jobDescription) ? opener : '',
  });
}
