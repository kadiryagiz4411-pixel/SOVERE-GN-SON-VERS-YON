/**
 * openaiService.ts
 *
 * Browser code must not call OpenAI. Paid generation and document analysis
 * run on the verified server routes. These helpers fail closed.
 */

import { getOpenAIApiKey } from '@/lib/ai/openai';

export { getOpenAIApiKey };

export async function testOpenAIConnection(): Promise<
  | { success: true; status: 200; message: string; modelCount: number }
  | { success: false; error: string }
> {
  return {
    success: false,
    error: 'OpenAI is checked on the server. The browser does not call the model provider.',
  };
}

export async function generateProposal(_userData: unknown): Promise<Record<string, unknown>> {
  throw new Error('Proposal generation uses the verified server route.');
}
