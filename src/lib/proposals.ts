import { supabase } from '@/integrations/supabase/client';
import { runPaidProposal } from '@/lib/paidOperations';

interface GenerateProposalParams {
  jobDescription: string;
  userProfile?: {
    skills?: string[] | null;
    experience?: string | null;
    hourly_rate?: number | null;
  };
}

interface GenerateProposalResponse {
  proposal: string;
  usage: {
    used: number;
    limit: number;
    remaining: number;
  };
}

export const generateProposal = async (
  params: GenerateProposalParams
): Promise<GenerateProposalResponse> => {
  // The verified Vercel API only. Any failure throws a PaidOperationError;
  // there is no Edge Function fallback.
  const { text } = await runPaidProposal(params as unknown as Record<string, unknown>);
  return {
    proposal: text,
    usage: { used: 0, limit: 0, remaining: 0 },
  };
};

export const saveProposal = async (
  userId: string,
  jobDescription: string,
  generatedProposal: string
) => {
  const { data, error } = await supabase
    .from('proposals')
    .insert({
      user_id: userId,
      job_description: jobDescription,
      generated_proposal: generatedProposal,
      status: 'approved',
    })
    .select()
    .single();

  if (error) {
    throw error;
  }

  return data;
};

export const getRecentProposals = async (userId: string, limit = 10) => {
  const { data, error } = await supabase
    .from('proposals')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw error;
  }

  return data;
};
