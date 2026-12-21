/**
 * candidate.ts: Zod schemas for single-file multi-CV document analysis.
 *
 * Used by the multi-CV parser to validate AI-structured outputs. The analysis result of a document is an
 * evidence report (see src/lib/b2b/evidenceReport.ts), never a score, rank or recommendation.
 */

import { z } from 'zod';
import type { EvidenceReport } from '@/lib/b2b/evidenceReport';

// ── Candidate (extracted from single document) ────────────────────────────────

export const WorkHistoryItemSchema = z.object({
  role:       z.string().default(''),
  company:    z.string().default(''),
  period:     z.string().default(''),
  highlights: z.array(z.string()).default([]),
});

export const CandidateSchema = z.object({
  fullName:        z.string().default('Unknown Candidate'),
  title:           z.string().default('Professional'),
  email:           z.string().optional(),
  location:        z.string().optional(),
  experienceYears: z.number().min(0).default(0),
  photoUrl:        z.string().optional(),
  summary:         z.string().default(''),
  skills:          z.array(z.string()).default([]),
  workHistory:     z.array(WorkHistoryItemSchema).default([]),
  education:       z.string().optional(),
  /** Raw extracted text for this candidate's section */
  rawContent:      z.string().default(''),
});

// ── TypeScript types (inferred) ───────────────────────────────────────────────

export type CandidateProfile = z.infer<typeof CandidateSchema>;
export type WorkHistoryItem  = z.infer<typeof WorkHistoryItemSchema>;

/**
 * One document of a batch with its document report. There is deliberately no score, rank position, category or
 * recommendation here: a batch is a list of documents in the order they were found in the file.
 */
export type AnalyzedDocument = CandidateProfile & {
  id: string;
  batchId: string;
  report: EvidenceReport;
  /** 'ai' = extracted by the model and verified against the text; 'text_match' = built by searching the text only. */
  analysisSource: 'ai' | 'text_match';
};
