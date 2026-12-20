/**
 * ghostActions.ts — One-click outreach, interview invite, and auto-fill payloads.
 * Vite SPA equivalent of POST /api/actions/outreach and /api/actions/auto-fill-payload.
 */

import { getActiveApiKey } from '@/lib/apiKeyResolver';
import { getOpenAIApiKey, isOpenAIApiKeyConfigured } from '@/lib/ai/openai';
import { parseLLMJson } from '@/utils/llmJson';
import { sanitizeAiText } from '@/lib/ai/sanitizer';
import { HUMAN_SAMPLING } from '@/lib/ai/humanVoice';
import { memoryToPrompt, type SovereignMemory } from '@/lib/memory/contextEngine';
import type { RankedCandidate } from '@/lib/schemas/candidate';
import type { RankedJob, JobPosting } from '@/lib/schemas/job';
import type { SkillProfile } from '@/lib/ai/proposalEngine';
import { runPaidProposal } from '@/lib/paidOperations';

const OPENAI_BASE = 'https://api.openai.com/v1/chat/completions';

async function chat(system: string, user: string, maxTokens = 400): Promise<string> {
  const key = getActiveApiKey() || getOpenAIApiKey();
  if (!isOpenAIApiKeyConfigured(key)) throw new Error('AI engine is currently updating. Please try again in a few moments.');
  const res = await fetch(OPENAI_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: HUMAN_SAMPLING.temperature,
      top_p: HUMAN_SAMPLING.top_p,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const data = await res.json();
  return String(data.choices?.[0]?.message?.content ?? '');
}

export interface OutreachResult {
  subject: string;
  body: string;
}

/** Personalized interview invitation referencing a real project from the CV. */
export async function generateOutreachEmail(
  candidate: RankedCandidate,
  memory?: SovereignMemory | null,
): Promise<OutreachResult> {
  const project = candidate.workHistory?.[0];
  const raw = await chat(
    `Write a short interview invite email. Sound like a busy hiring manager.
3-6 sentences. Reference one real project or skill. No fluff.${memoryToPrompt(memory)}
Return JSON: { "subject": "...", "body": "..." }`,
    `Candidate: ${candidate.fullName}
Title: ${candidate.title}
Skills: ${candidate.skills.slice(0, 8).join(', ')}
Recent work: ${project ? `${project.role} at ${project.company} (${project.period})` : candidate.summary.slice(0, 220)}
Score: ${candidate.overallScore}
Why: ${candidate.whyThisCandidate}`,
    350,
  );

  try {
    const parsed = parseLLMJson<{ subject?: string; body?: string }>(raw);
    return {
      subject: sanitizeAiText(parsed.subject || `Quick chat — ${candidate.fullName}`),
      body: sanitizeAiText(parsed.body || fallbackInvite(candidate)),
    };
  } catch {
    return {
      subject: `Quick chat — ${candidate.fullName}`,
      body: sanitizeAiText(fallbackInvite(candidate)),
    };
  }
}

function fallbackInvite(c: RankedCandidate): string {
  const project = c.workHistory?.[0];
  const hook = project
    ? `Your ${project.role} work at ${project.company} stood out.`
    : `Your ${c.skills.slice(0, 2).join(' and ') || c.title} background stood out.`;
  return `Hi ${c.fullName.split(' ')[0]},\n\n${hook} We'd like a 20-minute interview this week. Reply with two times that work.\n\nThanks`;
}

/** Direct 3-sentence solution proposal + paste-ready auto-fill payload. */
export async function generateAutoFillPayload(
  job: RankedJob | JobPosting,
  profile: SkillProfile,
  memory?: SovereignMemory | null,
): Promise<{ proposal: string; payload: string }> {
  void memory;
  // A proposal is a paid operation: one request to the verified /api/proposal.
  // If it fails, the error propagates to the caller. There is no browser-side
  // OpenAI call and no canned text standing in for the generated proposal.
  const { text } = await runPaidProposal({
    jobDescription: [job.title, job.painPoint, job.summary].filter(Boolean).join('\n'),
    userProfile: {
      skills: profile.skills,
      experience: profile.experience || profile.bio,
    },
  });
  const proposal = sanitizeAiText(text);
  return { proposal, payload: proposal };
}

export async function generateRejectionNote(candidate: RankedCandidate): Promise<string> {
  const raw = await chat(
    'Write a 2-sentence rejection that is respectful and specific. No "unfortunately at this time" cliches. Plain text only.',
    `${candidate.fullName} — ${candidate.title}. Gaps: ${candidate.missingSkills.slice(0, 3).join(', ') || 'not the closest match'}.`,
    180,
  );
  return sanitizeAiText(raw) || `Thanks ${candidate.fullName.split(' ')[0]} — we are moving forward with people whose recent work maps closer to this brief.`;
}
