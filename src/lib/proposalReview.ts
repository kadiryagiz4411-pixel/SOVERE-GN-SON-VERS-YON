/**
 * Deterministic proposal review. It reads only the text the user pasted.
 * It does not call a model, spend credits, or invent experience, skills, or results.
 */

export const PROPOSAL_LIMITS = {
  minChars: 40,
  maxChars: 8000,
  jobMinChars: 40,
  jobMaxChars: 8000,
} as const;

export type ProposalIssueId =
  | 'weak_opening'
  | 'generic_wording'
  | 'missing_requirements'
  | 'unclear_value'
  | 'unsupported_claims';

export interface ProposalIssue {
  id: ProposalIssueId;
  title: string;
  detail: string;
  evidence: string[];
}

export interface ProposalReview {
  issues: ProposalIssue[];
  improvements: string[];
  revisedDraft: string;
  notes: string[];
  checkedRequirements: string[];
  missingRequirements: string[];
}

export type ProposalValidation = {
  ok: boolean;
  error?: string;
  proposal?: string;
  job?: string;
};

const GENERIC_PHRASES = [
  'i am excited to apply',
  'i am writing to apply',
  'i hope this message finds you',
  'i hope this email finds you',
  'dear sir or madam',
  'dear hiring manager',
  'to whom it may concern',
  'i am a hardworking',
  'i am a passionate',
  'i am the best fit',
  'results-driven',
  'team player',
  'go-getter',
  'think outside the box',
  'i have extensive experience',
  'please find my proposal',
  'i would love the opportunity',
];

const WEAK_OPENING = [
  /^i am (excited|writing|happy|pleased) to\b/i,
  /^i hope this\b/i,
  /^dear (sir|madam|hiring manager|client)\b/i,
  /^to whom it may concern\b/i,
  /^please find\b/i,
  /^my name is\b/i,
];

const UNSUPPORTED = [
  /\bguarantee[sd]?\b/i,
  /\b100\s*%\b/,
  /\bbest in the world\b/i,
  /\bnever fail(?:ed|s)?\b/i,
  /\b#\s*1\b/,
  /\bnumber one\b/i,
  /\balways deliver\b/i,
];

const VALUE_MARKERS = [
  /\bi will\b/i,
  /\bi can\b/i,
  /\bdeliver\b/i,
  /\bbuild\b/i,
  /\bdesign\b/i,
  /\bwrite\b/i,
  /\breview\b/i,
  /\bfix\b/i,
  /\bmilestone\b/i,
  /\btimeline\b/i,
  /\bapproach\b/i,
  /\bplan\b/i,
  /\bweek\b/i,
  /\bdays?\b/i,
];

const STOPWORDS = new Set([
  'about', 'after', 'also', 'been', 'being', 'client', 'could', 'from', 'have', 'into',
  'looking', 'must', 'need', 'needs', 'only', 'project', 'required', 'requirement',
  'requirements', 'should', 'that', 'their', 'there', 'these', 'they', 'this', 'those',
  'with', 'work', 'would', 'your', 'you', 'will', 'able', 'using', 'used', 'role',
  'job', 'please', 'include', 'including', 'experience', 'years', 'year',
]);

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
}

function hasMalformedText(text: string): boolean {
  if (text.includes('\u0000')) return true;
  let controls = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 32 && char !== '\n' && char !== '\t' && char !== '\r') controls += 1;
  }
  return controls > 0;
}

function lettersOnly(text: string): string {
  return text.replace(/[^A-Za-zÀ-ÿ]/g, '');
}

export function validateProposalInput(proposalRaw: unknown, jobRaw: unknown = ''): ProposalValidation {
  if (typeof proposalRaw !== 'string' || (jobRaw != null && typeof jobRaw !== 'string')) {
    return { ok: false, error: 'Paste the proposal as plain text.' };
  }
  const proposal = normalize(proposalRaw);
  const job = normalize(typeof jobRaw === 'string' ? jobRaw : '');
  if (!proposal) return { ok: false, error: 'Paste your proposal draft before checking it.' };
  if (hasMalformedText(proposal) || (job && hasMalformedText(job))) {
    return { ok: false, error: 'The text contains characters that cannot be reviewed. Paste plain text only.' };
  }
  if (proposal.length > PROPOSAL_LIMITS.maxChars) {
    return { ok: false, error: `The proposal is longer than ${PROPOSAL_LIMITS.maxChars} characters. Shorten it and try again.` };
  }
  if (job.length > PROPOSAL_LIMITS.jobMaxChars) {
    return { ok: false, error: `The job description is longer than ${PROPOSAL_LIMITS.jobMaxChars} characters. Shorten it and try again.` };
  }
  if (proposal.length < PROPOSAL_LIMITS.minChars || lettersOnly(proposal).length < 24) {
    return { ok: false, error: 'The proposal is too short to review. Paste at least a few complete sentences.' };
  }
  if (job && (job.length < PROPOSAL_LIMITS.jobMinChars || lettersOnly(job).length < 24)) {
    return { ok: false, error: 'The job description is too short to compare. Paste the brief, or leave that field empty.' };
  }
  return { ok: true, proposal, job };
}

function firstSentence(text: string): string {
  const match = text.match(/^[^.!?\n]+[.!?]?/);
  return (match ? match[0] : text).trim();
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length >= 4 && !STOPWORDS.has(token));
}

export function extractJobRequirements(job: string): string[] {
  const lines = job.split('\n').map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean);
  const candidates = [
    ...lines.filter((line) => /\b(require|must|need|looking for|experience|skill|proficien)/i.test(line) || line.length < 80),
    ...sentences(job).filter((sentence) => /\b(require|must|need|looking for|experience with|proficien)/i.test(sentence)),
  ];
  const found: string[] = [];
  for (const candidate of candidates) {
    const keys = tokens(candidate).slice(0, 4);
    if (keys.length === 0) continue;
    const label = keys.join(' ');
    if (!found.includes(label)) found.push(label);
    if (found.length >= 8) break;
  }
  return found;
}

function requirementCovered(requirement: string, proposal: string): boolean {
  const proposalText = proposal.toLowerCase();
  const keys = requirement.split(' ').filter(Boolean);
  const hits = keys.filter((key) => proposalText.includes(key));
  return hits.length >= Math.min(2, keys.length);
}

function dropGenericOpening(proposal: string): { draft: string; removed: string | null } {
  const opening = firstSentence(proposal);
  const weak = WEAK_OPENING.some((pattern) => pattern.test(opening));
  if (!weak) return { draft: proposal, removed: null };
  const rest = proposal.slice(opening.length).trim();
  if (rest.length < PROPOSAL_LIMITS.minChars) return { draft: proposal, removed: null };
  return { draft: rest, removed: opening };
}

export function reviewProposal(proposalRaw: string, jobRaw = ''): ProposalReview {
  const checked = validateProposalInput(proposalRaw, jobRaw);
  if (!checked.ok) {
    throw new Error(checked.error || 'The proposal could not be checked.');
  }
  const proposal = checked.proposal || '';
  const job = checked.job || '';
  const issues: ProposalIssue[] = [];
  const improvements: string[] = [];
  const notes: string[] = [];

  const opening = firstSentence(proposal);
  if (WEAK_OPENING.some((pattern) => pattern.test(opening))) {
    issues.push({
      id: 'weak_opening',
      title: 'Weak opening',
      detail: 'The first sentence is a generic greeting or self-introduction. A reader still does not know which problem you are answering.',
      evidence: [opening],
    });
    improvements.push('Replace the opening with one sentence that names the client’s stated need, using only facts you can support.');
  }

  const lower = proposal.toLowerCase();
  const genericHits = GENERIC_PHRASES.filter((phrase) => lower.includes(phrase));
  if (genericHits.length > 0) {
    issues.push({
      id: 'generic_wording',
      title: 'Generic wording',
      detail: 'These phrases could be pasted into almost any application. They do not show that this draft answers this brief.',
      evidence: genericHits,
    });
    improvements.push('Delete stock phrases and keep the sentences that describe the actual work.');
  }

  const checkedRequirements = job ? extractJobRequirements(job) : [];
  const missingRequirements = checkedRequirements.filter((requirement) => !requirementCovered(requirement, proposal));
  if (job && missingRequirements.length > 0) {
    issues.push({
      id: 'missing_requirements',
      title: 'Missing requirements',
      detail: 'The job text mentions these points, and this draft does not. Add your own evidence only if you actually have it.',
      evidence: missingRequirements,
    });
    improvements.push('For each missing point, add a sentence from your real experience, or say clearly that you will confirm it with the client. Do not invent a past project.');
  } else if (!job) {
    notes.push('No job description was pasted, so missing requirements were not checked.');
  }

  const valueHits = VALUE_MARKERS.filter((pattern) => pattern.test(proposal));
  if (valueHits.length < 2) {
    issues.push({
      id: 'unclear_value',
      title: 'Unclear value',
      detail: 'The draft does not clearly say what you will do, how you will do it, or what the client receives.',
      evidence: [],
    });
    improvements.push('Add a short plan in your own words: the first step, what you will deliver, and any question you still need answered.');
  }

  const claimHits = UNSUPPORTED.flatMap((pattern) => {
    const match = proposal.match(pattern);
    return match ? [match[0]] : [];
  });
  if (claimHits.length > 0) {
    issues.push({
      id: 'unsupported_claims',
      title: 'Unsupported claims',
      detail: 'Absolute promises are hard to support in a proposal and can make the draft less credible.',
      evidence: claimHits,
    });
    improvements.push('Remove guarantees and absolute rankings. Describe the work you can actually do.');
  }

  const opened = dropGenericOpening(proposal);
  const revisedDraft = opened.draft.replace(/\n{3,}/g, '\n\n');
  if (opened.removed) {
    notes.push(`Removed a generic opening so the draft starts with your own next sentence: “${opened.removed}”`);
    notes.push('Write a new first sentence yourself. This checker will not invent one.');
  }
  if (missingRequirements.length > 0) {
    notes.push(`Still unaddressed in your draft: ${missingRequirements.join('; ')}.`);
  }
  notes.push('The revised draft uses only sentences already in your text. It does not add skills, clients, or results.');

  if (issues.length === 0) {
    improvements.push('No stock problems were detected. Read the draft once more against the brief before you send it.');
  }

  return {
    issues,
    improvements,
    revisedDraft,
    notes,
    checkedRequirements,
    missingRequirements,
  };
}
