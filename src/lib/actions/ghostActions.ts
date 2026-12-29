/**
 * ghostActions.ts — Auto-fill proposal payloads for the freelance proposal engine.
 * Vite SPA equivalent of POST /api/actions/auto-fill-payload.
 *
 * Earlier versions also drafted interview invitations and rejection notes from candidate scores. Those actions were
 * removed together with the candidate scores: Sovereign Agency does not draft or send decisions about people.
 */

import { sanitizeAiText } from '@/lib/ai/sanitizer';
import { type SovereignMemory } from '@/lib/memory/contextEngine';
import type { RankedJob, JobPosting } from '@/lib/schemas/job';
import type { SkillProfile } from '@/lib/ai/proposalEngine';
import { runPaidProposal } from '@/lib/paidOperations';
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
  // The only caller that uses the Elite multi-job route: the server checks the plan before it reserves any credit.
  const brief = [job.title, job.painPoint, job.summary].filter(Boolean).join('\n');
  const jobDescription = (job.rawContent || brief).slice(0, 8000);
  const { text } = await runPaidProposal({
    jobDescription,
    userProfile: {
      skills: profile.skills,
      experience: profile.experience || profile.bio,
    },
  }, { route: 'multi-job' });
  const proposal = sanitizeAiText(text);
  return { proposal, payload: proposal };
}
