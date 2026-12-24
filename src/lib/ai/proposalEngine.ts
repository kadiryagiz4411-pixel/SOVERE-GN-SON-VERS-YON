/**
 * proposalEngine.ts — Rank job postings against the user's skill profile.
 */

import {
  type JobPosting,
  type RankedJob,
} from '@/lib/schemas/job';
import { scoreOpportunity } from '@/lib/matchScore';
import { sanitizeAiText } from '@/lib/ai/sanitizer';
import { type SovereignMemory } from '@/lib/memory/contextEngine';
import { supabase } from '@/integrations/supabase/client';
import { logActivity } from '@/lib/memory/activityLogger';

export interface SkillProfile {
  name?: string;
  skills: string[];
  experience?: string;
  bio?: string;
}

export interface RankJobsOptions {
  jobs: JobPosting[];
  profile: SkillProfile;
  memory?: SovereignMemory | null;
  batchId?: string;
  userId?: string;
  onProgress?: (progress: number, done: number, total: number) => void;
  onItem?: (job: RankedJob) => void;
}

export async function evaluateJobsBatch(opts: RankJobsOptions): Promise<{ rankedJobs: RankedJob[] }> {
  const { jobs, profile, onProgress, onItem } = opts;
  void opts.memory;
  if (jobs.length === 0) return { rankedJobs: [] };

  // Comparison stays local. A stored browser key must not send job text to a model
  // or bypass the server plan check on the paid proposal route.
  const rankedJobs = jobs
    .map((j) => ({
      job: j,
      score: heuristicJobScore(j, profile),
      why: sanitizeAiText(`${j.title} lines up with ${profile.skills.slice(0, 3).join(', ') || 'your core skills'}.`),
      fits: j.skills.slice(0, 3),
      gaps: [] as string[],
      rec: 'Worth a Look' as const,
    }))
    .sort((a, b) => b.score - a.score)
    .map((item, rank) => {
      const ranked: RankedJob = {
        ...item.job,
        id: crypto.randomUUID(),
        batchId: opts.batchId ?? '',
        rankPosition: rank + 1,
        compatibilityScore: item.score,
        whyApply: item.why,
        keyFits: item.fits,
        gaps: item.gaps,
        recommendation: item.rec,
      };
      onItem?.(ranked);
      return ranked;
    });
  onProgress?.(1, rankedJobs.length, jobs.length);
  return { rankedJobs };
}

function heuristicJobScore(job: JobPosting, profile: SkillProfile): number {
  return scoreOpportunity(
    { skills: profile.skills, experience: profile.experience, profession: profile.name },
    job.title,
    `${job.summary || ''} ${job.rawContent || ''} ${(job.skills || []).join(' ')}`,
    job.budget,
    job.skills,
  ).matchScore;
}

export async function persistJobBatch(opts: {
  userId: string;
  fileName: string;
  rankedJobs: RankedJob[];
}): Promise<string> {
  const { data: batch, error } = await supabase
    .from('batch_uploads')
    .insert({
      user_id: opts.userId,
      file_name: opts.fileName,
      file_type: 'job_feed',
      total_candidates: opts.rankedJobs.length,
      status: 'completed',
    })
    .select('id')
    .single();

  if (error || !batch) throw new Error(error?.message || 'Failed to save job batch');
  const batchId = batch.id as string;

  const { error: jobErr } = await supabase.from('job_proposals').insert(
    opts.rankedJobs.map(j => ({
      batch_id: batchId,
      user_id: opts.userId,
      job_title: j.title,
      client_name: j.clientName ?? null,
      compatibility_score: j.compatibilityScore,
      rank_position: j.rankPosition,
      why_apply_rationale: j.whyApply,
      generated_proposal: j.generatedProposal ?? null,
      auto_fill_payload: j.autoFillPayload ?? null,
      raw_data: { skills: j.skills, painPoint: j.painPoint, summary: j.summary },
    })),
  );
  if (jobErr) console.warn('[ProposalEngine] job_proposals insert failed:', jobErr.message);

  void logActivity({
    userId: opts.userId,
    activityType: 'PROPOSAL_GENERATED',
    entityName: opts.fileName,
    entityId: batchId,
    summary: `${opts.rankedJobs.length} job postings compared from ${opts.fileName}`,
    metadata: { count: opts.rankedJobs.length },
  });

  return batchId;
}
