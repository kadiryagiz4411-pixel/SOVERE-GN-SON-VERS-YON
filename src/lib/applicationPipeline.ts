/**
 * Application Pipeline helpers. Statuses are user-managed.
 * Clicking an external apply link never marks an application as submitted.
 */

export const PIPELINE_STATUSES = [
  'saved',
  'preparing',
  'ready_to_apply',
  'applied',
  'waiting',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
  'closed',
] as const;

export type PipelineStatus = typeof PIPELINE_STATUSES[number];

export const PIPELINE_STATUS_LABELS: Record<PipelineStatus, { en: string; tr: string }> = {
  saved: { en: 'Saved', tr: 'Kaydedildi' },
  preparing: { en: 'Preparing', tr: 'Hazırlanıyor' },
  ready_to_apply: { en: 'Ready to apply', tr: 'Başvuruya hazır' },
  applied: { en: 'Applied', tr: 'Başvuruldu' },
  waiting: { en: 'Waiting for response', tr: 'Yanıt bekleniyor' },
  interview: { en: 'Interview', tr: 'Mülakat' },
  offer: { en: 'Offer', tr: 'Teklif' },
  rejected: { en: 'Rejected', tr: 'Reddedildi' },
  withdrawn: { en: 'Withdrawn', tr: 'Geri çekildi' },
  closed: { en: 'Closed', tr: 'Kapandı' },
};

const LEGACY_STATUS_MAP: Record<string, PipelineStatus> = {
  awaiting: 'waiting',
  won: 'offer',
  lost: 'rejected',
};

export function normalizePipelineStatus(raw: string | null | undefined): PipelineStatus {
  const value = String(raw || '').trim().toLowerCase();
  if ((PIPELINE_STATUSES as readonly string[]).includes(value)) return value as PipelineStatus;
  return LEGACY_STATUS_MAP[value] || 'applied';
}

export interface PipelineRecord {
  id: string;
  status: string;
  job_title?: string;
  company?: string;
  job_url?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  follow_up_at?: string | null;
  follow_up_done?: boolean | null;
}

export interface PipelineMeta {
  followUpDate?: string;
  followUpDone?: boolean;
  outcome?: string;
  cvSnapshot?: string;
  proposalSnapshot?: string;
  coverLetterSnapshot?: string;
  savedAt?: string;
  preparedAt?: string;
  appliedAt?: string;
}

const META_PREFIX = '[[sovereign-pipeline]]';

export function readPipelineMeta(notes: string | null | undefined): { userNotes: string; meta: PipelineMeta } {
  const raw = String(notes || '');
  const index = raw.indexOf(META_PREFIX);
  if (index < 0) return { userNotes: raw, meta: {} };
  const userNotes = raw.slice(0, index).trim();
  try {
    const parsed = JSON.parse(raw.slice(index + META_PREFIX.length)) as PipelineMeta;
    return { userNotes, meta: parsed && typeof parsed === 'object' ? parsed : {} };
  } catch {
    return { userNotes: raw, meta: {} };
  }
}

export function writePipelineMeta(userNotes: string, meta: PipelineMeta): string {
  const cleanNotes = String(userNotes || '').trim();
  return `${cleanNotes}${cleanNotes ? '\n' : ''}${META_PREFIX}${JSON.stringify(meta)}`;
}

export function followUpFromRecord(record: {
  notes?: string | null;
  follow_up_at?: string | null;
  follow_up_done?: boolean | null;
}): { followUpDate: string; followUpDone: boolean } {
  const meta = readPipelineMeta(record.notes).meta;
  const structured = String(record.follow_up_at || '').slice(0, 10);
  return {
    followUpDate: structured || meta.followUpDate || '',
    followUpDone: Boolean(record.follow_up_done ?? meta.followUpDone),
  };
}

export function pipelineWritePayload(input: {
  notes: string;
  followUpDate?: string;
  followUpDone?: boolean;
  sourceUrl?: string;
  proposalSnapshot?: string;
}): { notes: string; follow_up_at?: string | null; follow_up_done?: boolean; source_url?: string; proposal_snapshot?: string } {
  const parsed = readPipelineMeta(input.notes);
  const meta = {
    ...parsed.meta,
    followUpDate: input.followUpDate ?? parsed.meta.followUpDate,
    followUpDone: input.followUpDone ?? parsed.meta.followUpDone,
    proposalSnapshot: input.proposalSnapshot ?? parsed.meta.proposalSnapshot,
  };
  const payload: {
    notes: string;
    follow_up_at?: string | null;
    follow_up_done?: boolean;
    source_url?: string;
    proposal_snapshot?: string;
  } = { notes: writePipelineMeta(parsed.userNotes, meta) };
  if (input.followUpDate !== undefined) payload.follow_up_at = input.followUpDate ? `${input.followUpDate}T12:00:00.000Z` : null;
  if (input.followUpDone !== undefined) payload.follow_up_done = input.followUpDone;
  if (input.sourceUrl) payload.source_url = input.sourceUrl;
  if (input.proposalSnapshot) payload.proposal_snapshot = input.proposalSnapshot;
  return payload;
}

export function pipelineStats(records: PipelineRecord[]) {
  const normalized = records.map((row) => ({ ...row, status: normalizePipelineStatus(row.status), followUp: followUpFromRecord(row) }));
  const today = new Date().toISOString().slice(0, 10);
  return {
    total: normalized.length,
    saved: normalized.filter((row) => row.status === 'saved').length,
    prepared: normalized.filter((row) => row.status === 'preparing' || row.status === 'ready_to_apply').length,
    submitted: normalized.filter((row) => ['applied', 'waiting', 'interview', 'offer', 'rejected'].includes(row.status)).length,
    waiting: normalized.filter((row) => row.status === 'waiting' || row.status === 'applied').length,
    interviews: normalized.filter((row) => row.status === 'interview').length,
    offers: normalized.filter((row) => row.status === 'offer').length,
    rejections: normalized.filter((row) => row.status === 'rejected').length,
    followUpsDue: normalized.filter((row) => row.followUp.followUpDate && row.followUp.followUpDate <= today && !row.followUp.followUpDone).length,
  };
}

export function userReportedOutcomeMetrics(records: PipelineRecord[]) {
  const normalized = records.map((row) => normalizePipelineStatus(row.status));
  const submitted = normalized.filter((status) => ['applied', 'waiting', 'interview', 'offer', 'rejected', 'withdrawn'].includes(status)).length;
  if (submitted < 5) {
    return {
      ready: false,
      submitted,
      message: 'Outcome rates stay hidden until at least 5 applications have a user-recorded status. Sovereign does not infer a rejection from silence.',
    };
  }
  const interviews = normalized.filter((status) => status === 'interview' || status === 'offer').length;
  const offers = normalized.filter((status) => status === 'offer').length;
  const rejections = normalized.filter((status) => status === 'rejected').length;
  return {
    ready: true,
    submitted,
    interviews,
    offers,
    rejections,
    message: 'These figures use only statuses you recorded. They are not employer-verified outcomes and they do not prove cause.',
  };
}

export function learningObservations(records: PipelineRecord[], profile: { portfolioUrl?: string; skills?: string[] }): string[] {
  const observations: string[] = [];
  const titles = records.map((row) => String(row.job_title || '').toLowerCase()).filter(Boolean);
  if (titles.length >= 3) {
    const counts = new Map<string, number>();
    for (const title of titles) counts.set(title, (counts.get(title) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] >= 2) observations.push(`Your recent applications frequently used the title “${top[0]}”.`);
  }
  const portfolioAsked = records.filter((row) => /portfolio/i.test(`${row.job_title || ''} ${row.notes || ''}`)).length;
  if (portfolioAsked >= 2 && !String(profile.portfolioUrl || '').trim()) {
    observations.push('Your recent applications frequently requested portfolio examples. Your profile currently has no portfolio URL.');
  }
  const rejected = records.filter((row) => normalizePipelineStatus(row.status) === 'rejected').length;
  if (rejected) {
    observations.push('Rejected applications can be reviewed as documents. Sovereign does not know the employer’s reason unless you recorded it.');
  }
  return observations.slice(0, 5);
}

export function rejectionReviewObservations(input: {
  jobText: string;
  cvText: string;
  proposalText: string;
  portfolioUrl?: string;
}): string[] {
  const observations: string[] = [];
  const job = String(input.jobText || '');
  const cv = String(input.cvText || '');
  const proposal = String(input.proposalText || '');
  if (/e-?commerce|shopify/i.test(job) && !/e-?commerce|shopify/i.test(cv)) {
    observations.push('The opportunity requested e-commerce experience, but this is not visible in the CV used for this application.');
  }
  if (/portfolio/i.test(job) && !String(input.portfolioUrl || '').trim() && !/portfolio/i.test(`${cv}\n${proposal}`)) {
    observations.push('No portfolio URL was included in the application materials that were saved.');
  }
  if (proposal && job) {
    const first = proposal.split(/\n/)[0] || '';
    const jobToken = job.split(/\s+/).find((token) => token.length >= 6) || '';
    if (jobToken && !first.toLowerCase().includes(jobToken.toLowerCase()) && /excited to apply|dear hiring/i.test(first)) {
      observations.push('The proposal opening did not directly address the requested work in the listing.');
    }
  }
  if (!observations.length) {
    observations.push('No document-based improvement observation stood out from the saved materials. This is not an employer rejection reason.');
  }
  return observations.map((item) => `${item} This is a document-based observation, not a confirmed employer reason.`);
}

export function interviewPrepFromEvidence(input: { jobText: string; cvText: string }): {
  questions: string[];
  topics: string[];
  questionsForEmployer: string[];
  clarifications: string[];
} {
  const job = String(input.jobText || '');
  const cv = String(input.cvText || '');
  const questions = [
    'Walk through a recent piece of work that is closest to this role, using only what your CV already documents.',
    'Which requirement in this listing can you evidence directly, and which one needs clarification?',
  ];
  if (/figma|design/i.test(job)) questions.push('How did you handle feedback on a documented design project?');
  if (/react|python|api/i.test(job)) questions.push('Describe a technical constraint you actually handled in documented work.');
  const topics = [...new Set((job.match(/\b[A-Za-z][A-Za-z+.#]{2,}\b/g) || []).slice(0, 8))];
  const clarifications: string[] = [];
  if (/portfolio/i.test(job) && !/portfolio|http/i.test(cv)) clarifications.push('The listing mentions a portfolio, which is not documented in the saved CV.');
  return {
    questions,
    topics,
    questionsForEmployer: [
      'What does success look like in the first 30 days?',
      'Which requirement is mandatory versus preferred?',
    ],
    clarifications,
  };
}

export function nextBestActions(input: {
  hasRole: boolean;
  opportunityCount: number;
  followUpsDue: number;
  interviews: number;
  portfolioMissing: boolean;
  unanswered: number;
}): Array<{ label: string; href: string }> {
  const actions: Array<{ label: string; href: string }> = [];
  if (!input.hasRole) actions.push({ label: 'Add your target role or skills so opportunity matching can use your real profile.', href: '/profile' });
  if (input.opportunityCount > 0) actions.push({ label: `Review ${Math.min(input.opportunityCount, 3)} opportunit${input.opportunityCount === 1 ? 'y' : 'ies'} currently in your queue.`, href: '/apply-queue' });
  if (input.followUpsDue > 0) actions.push({ label: `You have ${input.followUpsDue} follow-up${input.followUpsDue === 1 ? '' : 's'} due.`, href: '/pipeline' });
  if (input.interviews > 0) actions.push({ label: 'Prepare for an application you marked as interview.', href: '/pipeline' });
  if (input.portfolioMissing) actions.push({ label: 'Add a portfolio URL if your target roles ask for work samples.', href: '/profile' });
  if (input.unanswered > 0) actions.push({ label: 'Review applications that have not received a recorded response.', href: '/pipeline' });
  return actions.slice(0, 4);
}
