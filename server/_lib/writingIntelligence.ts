/**
 * Writing Intelligence — deterministic quality, evidence and voice rules.
 * Identical copy: server/_lib/writingIntelligence.ts
 *
 * This evaluator assesses usefulness, specificity, naturalness and evidence.
 * It is not an AI detector and does not claim to identify generated text.
 */

export type VoiceMode =
  | 'direct_confident'
  | 'friendly_natural'
  | 'professional_concise'
  | 'technical_detailed'
  | 'persuasive_consultative';

export const VOICE_MODE_LABELS: Record<VoiceMode, string> = {
  direct_confident: 'Direct and confident',
  friendly_natural: 'Friendly and natural',
  professional_concise: 'Professional and concise',
  technical_detailed: 'Technical and detailed',
  persuasive_consultative: 'Persuasive and consultative',
};

export const VOICE_MODE_INSTRUCTIONS: Record<VoiceMode, string> = {
  direct_confident: 'VOICE: Direct and confident. Short sentences. Name the employer need in the first line. No hedging, no throat-clearing.',
  friendly_natural: 'VOICE: Friendly and natural. Conversational contractions. Warm but specific. No slang, no corporate stiffness.',
  professional_concise: 'VOICE: Professional and concise. Neutral register. Tight paragraphs. No flourish.',
  technical_detailed: 'VOICE: Technical and detailed. Name the actual tools, constraints and sequence of work from the evidence. No vague claims.',
  persuasive_consultative: 'VOICE: Persuasive and consultative. Frame the employer problem, the relevant evidence, and a practical next step. Do not overclaim.',
};

export const WRITING_FEEDBACK_ACTIONS: Record<string, string> = {
  too_generic: 'Rewrite with the employer’s actual need and one documented fact from the user profile.',
  sounds_robotic: 'Shorten sentences, drop stock transitions, and keep the user’s usual directness.',
  too_formal: 'Use a plainer register and remove ceremonial greetings or closings.',
  too_casual: 'Raise the register slightly while keeping the same facts.',
  too_long: 'Cut repeated skill lists and keep only job-specific evidence.',
  not_specific: 'Add the employer’s deliverable, constraint or question from the listing.',
  not_like_me: 'Match the selected voice mode and the user’s documented wording.',
  incorrect_information: 'Remove any claim that is not in the evidence context.',
  missing_detail: 'Add only a documented job detail, or ask the user for the missing fact.',
};

const GENERIC_OPENINGS = [
  /i am excited to apply/i,
  /i am writing to express/i,
  /i hope this (?:email|message|letter) finds you/i,
  /dear hiring manager/i,
  /i am the perfect candidate/i,
  /i am passionate about delivering high-quality/i,
];

const GENERIC_FILLER = [
  /passionate professional/i,
  /results-driven/i,
  /detail-oriented/i,
  /team player/i,
  /fast-paced world/i,
  /leverage(?:d|s|ing)?/i,
  /synergy/i,
  /cutting-edge/i,
  /delve/i,
];

export interface EvidenceContext {
  verifiedFacts: string[];
  extractedFacts: string[];
  approvedInferred: string[];
  missing: string[];
  sourceText: string;
}

export interface WritingQualityReport {
  issues: string[];
  dimensions: {
    evidenceIntegrity: number;
    jobRelevance: number;
    specificity: number;
    naturalness: number;
    readability: number;
    conciseness: number;
    toneConsistency: number;
    actionability: number;
  };
  generic: boolean;
  unsupportedClaims: string[];
  repeatedPhrases: string[];
  revisionRecommended: boolean;
}

export function resolveVoiceMode(raw: unknown): VoiceMode {
  const value = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (value in VOICE_MODE_INSTRUCTIONS) return value as VoiceMode;
  if (/direct|confident/.test(value)) return 'direct_confident';
  if (/friend|natural|warm/.test(value)) return 'friendly_natural';
  if (/technical|detail/.test(value)) return 'technical_detailed';
  if (/persuasi|consult/.test(value)) return 'persuasive_consultative';
  return 'professional_concise';
}

export function voiceInstruction(raw: unknown): string {
  return VOICE_MODE_INSTRUCTIONS[resolveVoiceMode(raw)];
}

export function buildEvidenceContext(input: {
  cvText?: string;
  skills?: string[];
  experience?: string;
  profession?: string;
}): EvidenceContext {
  const skills = (input.skills || []).map((item) => String(item).trim()).filter(Boolean);
  const experience = String(input.experience || '').trim();
  const cvText = String(input.cvText || '').trim();
  const profession = String(input.profession || '').trim();
  const verifiedFacts = [profession, ...skills, experience].filter(Boolean);
  const extractedFacts = cvText ? [cvText.slice(0, 4000)] : [];
  const missing: string[] = [];
  if (!cvText && !experience) missing.push('employment history');
  if (!skills.length) missing.push('skills');
  return {
    verifiedFacts,
    extractedFacts,
    approvedInferred: [],
    missing,
    sourceText: [profession, skills.join(', '), experience, cvText].filter(Boolean).join('\n'),
  };
}

function sentences(text: string): string[] {
  return String(text || '').split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean);
}

function repeatedPhrases(text: string): string[] {
  const counts = new Map<string, number>();
  for (const sentence of sentences(text)) {
    const key = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
    if (key.length < 24) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > 1).map(([phrase]) => phrase).slice(0, 6);
}

function unsupportedClaims(text: string, evidence: EvidenceContext): string[] {
  const source = evidence.sourceText.toLowerCase();
  const claims: string[] = [];
  const metric = String(text || '').match(/\b\d+(?:\.\d+)?\s?%|\$\d[\d,]*(?:\.\d+)?|\b\d+\+?\s+years?\b/gi) || [];
  for (const item of metric) {
    if (!source.includes(item.toLowerCase().replace(/\s+/g, ' '))) claims.push(item);
  }
  const named = String(text || '').match(/\b(?:worked (?:at|with)|client(?:s)?|certified in)\s+[A-Z][A-Za-z0-9&.\- ]{2,40}/g) || [];
  for (const item of named) {
    const token = item.replace(/^(?:worked (?:at|with)|client(?:s)?|certified in)\s+/i, '').trim().toLowerCase();
    if (token && !source.includes(token)) claims.push(item);
  }
  return [...new Set(claims)].slice(0, 8);
}

export function evaluateWritingQuality(input: {
  text: string;
  jobText?: string;
  evidence?: EvidenceContext;
  voiceMode?: VoiceMode | string;
}): WritingQualityReport {
  const text = String(input.text || '').trim();
  const job = String(input.jobText || '');
  const evidence = input.evidence || buildEvidenceContext({});
  const issues: string[] = [];
  const first = sentences(text)[0] || '';

  if (GENERIC_OPENINGS.some((re) => re.test(first) || re.test(text.slice(0, 180)))) {
    issues.push('generic_opening');
  }
  if (GENERIC_FILLER.filter((re) => re.test(text)).length >= 2) issues.push('generic_filler');
  const repeats = repeatedPhrases(text);
  if (repeats.length) issues.push('repeated_phrases');
  if (text.length > 2200) issues.push('too_long');
  if (text.length > 0 && text.length < 80) issues.push('too_short');

  const jobTokens = job.toLowerCase().split(/[^a-z0-9+#.]+/).filter((token) => token.length >= 5).slice(0, 24);
  const jobHits = jobTokens.filter((token) => text.toLowerCase().includes(token)).length;
  if (job && jobTokens.length >= 4 && jobHits < 2) issues.push('low_job_relevance');

  const unsupported = unsupportedClaims(text, evidence);
  if (unsupported.length) issues.push('unsupported_claims');

  const skillListHits = (text.match(/\b(?:figma|react|python|excel|photoshop)\b/gi) || []).length;
  if (skillListHits >= 8) issues.push('repeated_skill_list');

  const voice = resolveVoiceMode(input.voiceMode);
  if (voice === 'professional_concise' && /!{2,}|gonna|wanna/i.test(text)) issues.push('tone_mismatch');
  if (voice === 'friendly_natural' && /esteemed|hereby|aforementioned/i.test(text)) issues.push('tone_mismatch');

  const evidenceIntegrity = unsupported.length ? 35 : evidence.sourceText ? 85 : 50;
  const jobRelevance = job ? Math.min(100, 30 + jobHits * 12) : 50;
  const specificity = Math.max(20, 90 - issues.filter((item) => item.startsWith('generic') || item === 'low_job_relevance').length * 25);
  const naturalness = Math.max(20, 90 - (issues.includes('generic_filler') ? 30 : 0) - (issues.includes('repeated_phrases') ? 20 : 0));
  const conciseness = text.length > 2200 ? 40 : text.length > 1400 ? 65 : 85;
  const readability = sentences(text).some((item) => item.length > 240) ? 55 : 85;
  const toneConsistency = issues.includes('tone_mismatch') ? 40 : 85;
  const actionability = /\b(?:next|call|draft|first|question|deliver)\b/i.test(text) ? 80 : 55;

  return {
    issues,
    dimensions: {
      evidenceIntegrity,
      jobRelevance,
      specificity,
      naturalness,
      readability,
      conciseness,
      toneConsistency,
      actionability,
    },
    generic: issues.includes('generic_opening') || issues.includes('generic_filler'),
    unsupportedClaims: unsupported,
    repeatedPhrases: repeats,
    revisionRecommended: issues.length > 0,
  };
}

export interface VoiceProfile {
  enabled: boolean;
  mode: VoiceMode;
  sampleText: string;
  dimensions: {
    directness: number;
    formality: number;
    sentenceLength: number;
    vocabulary: string;
    conciseness: number;
    warmth: number;
    technicalDetail: number;
    confidence: number;
    persuasiveness: number;
    naturalPhrasing: number;
  };
}

export function defaultVoiceProfile(mode: VoiceMode = 'professional_concise'): VoiceProfile {
  return {
    enabled: true,
    mode,
    sampleText: '',
    dimensions: deriveVoiceDimensions('', mode),
  };
}

export function deriveVoiceDimensions(sampleText: string, mode: VoiceMode): VoiceProfile['dimensions'] {
  const text = String(sampleText || '').trim();
  const words = text.split(/\s+/).filter(Boolean);
  const sentenceParts = text ? sentences(text) : [];
  const avgLen = sentenceParts.length ? words.length / sentenceParts.length : 16;
  const contractions = (text.match(/\b(?:I'm|I've|I'd|don't|can't|won't|it's|that's)\b/gi) || []).length;
  const formalHits = (text.match(/\b(?:hereby|therefore|regarding|furthermore|esteemed)\b/gi) || []).length;
  const technicalHits = (text.match(/\b(?:api|schema|constraint|figma|react|sql|pipeline)\b/gi) || []).length;
  const modeBias: Record<VoiceMode, Partial<VoiceProfile['dimensions']>> = {
    direct_confident: { directness: 85, formality: 45, warmth: 40, confidence: 85, persuasiveness: 55 },
    friendly_natural: { directness: 55, formality: 30, warmth: 85, confidence: 60, naturalPhrasing: 85 },
    professional_concise: { directness: 65, formality: 70, warmth: 45, conciseness: 85, confidence: 70 },
    technical_detailed: { directness: 60, formality: 65, technicalDetail: 90, sentenceLength: 70, conciseness: 40 },
    persuasive_consultative: { directness: 60, formality: 60, warmth: 55, persuasiveness: 90, confidence: 75 },
  };
  const bias = modeBias[mode];
  return {
    directness: bias.directness ?? 60,
    formality: Math.max(20, Math.min(95, (bias.formality ?? 60) + formalHits * 8 - contractions * 4)),
    sentenceLength: Math.max(20, Math.min(95, Math.round(avgLen * 4))),
    vocabulary: technicalHits >= 2 ? 'technical' : formalHits >= 2 ? 'formal' : contractions ? 'conversational' : 'plain',
    conciseness: bias.conciseness ?? (avgLen > 22 ? 40 : 70),
    warmth: bias.warmth ?? 50,
    technicalDetail: Math.max(bias.technicalDetail ?? 40, Math.min(95, 35 + technicalHits * 12)),
    confidence: bias.confidence ?? 65,
    persuasiveness: bias.persuasiveness ?? 50,
    naturalPhrasing: bias.naturalPhrasing ?? (contractions ? 80 : 60),
  };
}

export function applyVoiceShape(text: string, mode: VoiceMode): string {
  const facts = String(text || '').trim();
  if (!facts) return facts;
  const body = sentences(facts);
  if (mode === 'direct_confident') {
    return body.map((sentence) => sentence.replace(/\b(?:I think|perhaps|maybe|I hope)\b/gi, '').replace(/\s+/g, ' ').trim()).join(' ');
  }
  if (mode === 'friendly_natural') {
    return facts.replace(/\bI am\b/g, "I'm").replace(/\bdo not\b/g, "don't").replace(/\bcannot\b/g, "can't");
  }
  if (mode === 'professional_concise') {
    return facts.replace(/\bI'm\b/g, 'I am').replace(/\bdon't\b/g, 'do not').replace(/\bcan't\b/g, 'cannot');
  }
  if (mode === 'technical_detailed') {
    return facts.replace(/\bI'm\b/g, 'I am');
  }
  if (mode === 'persuasive_consultative') {
    return facts.replace(/\bI'm\b/g, 'I am').replace(/\bI can help\b/gi, 'I can help with the stated deliverable');
  }
  return facts;
}

function jobRequirementHints(jobText: string): string[] {
  const text = String(jobText || '');
  const hints: string[] = [];
  const patterns = [
    /\b(?:figma|react|python|excel|shopify|portfolio|typescript|sql|photoshop|illustrator)\b/gi,
    /\b(?:must have|required|need(?:ed)?)\s+([a-z0-9+.#\- ]{3,40})/gi,
  ];
  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const value = String(match[1] || match[0] || '').trim();
      if (value) hints.push(value);
    }
  }
  return [...new Set(hints.map((item) => item.replace(/\s+/g, ' ')))].slice(0, 8);
}

function supportedJobDetail(jobText: string, evidence: EvidenceContext | undefined, draft: string): string | null {
  const source = String(evidence?.sourceText || '').toLowerCase();
  if (!source) return null;
  for (const hint of jobRequirementHints(jobText)) {
    const token = hint.toLowerCase();
    if (token.length < 3) continue;
    if (source.includes(token) && !draft.toLowerCase().includes(token)) return hint;
  }
  const facts = [...(evidence?.verifiedFacts || []), ...(evidence?.extractedFacts || [])]
    .map((item) => String(item).trim())
    .filter((item) => item.length >= 4 && item.length <= 80);
  for (const fact of facts) {
    const token = fact.toLowerCase();
    if (source.includes(token) && !draft.toLowerCase().includes(token.slice(0, 24))) return fact;
  }
  return null;
}

function missingDetailRevision(draft: string, jobText: string, evidence?: EvidenceContext): string {
  const supported = supportedJobDetail(jobText, evidence, draft);
  if (supported) {
    return `${draft} Documented evidence supports ${supported} for this role.`.trim();
  }
  const missing = jobRequirementHints(jobText).find((hint) => !draft.toLowerCase().includes(hint.toLowerCase()));
  if (missing) {
    return `${draft} [Add a documented detail about ${missing} only if this is true for you.]`.trim();
  }
  return `${draft} [Add the missing job-specific detail only if you can support it from your own evidence.]`.trim();
}

export function applyFeedbackRevision(input: {
  text: string;
  code: string;
  evidence?: EvidenceContext;
  jobText?: string;
  voiceMode?: VoiceMode | string;
}): string {
  const original = String(input.text || '').trim();
  if (!original) return original;
  const code = String(input.code || '');
  const jobHint = sentences(String(input.jobText || ''))[0] || '';
  if (code === 'incorrect_information') {
    if (!input.evidence) return `${original} [Remove any claim that is not in your approved CV or profile.]`.trim();
    return stripUnsupportedSentences(original, input.evidence) || original;
  }
  if (code === 'too_long') {
    const shortened = sentences(original).slice(0, 6).join(' ');
    return shortened === original ? sentences(original).slice(0, Math.max(1, sentences(original).length - 1)).join(' ') : shortened;
  }
  if (code === 'too_generic' || code === 'not_specific') {
    const stripped = original.replace(/^(?:I am excited to apply[^.]*\.\s*|I am writing to express[^.]*\.\s*)/i, '').trim() || original;
    const hint = jobHint.replace(/\.$/, '').trim().slice(0, 180);
    if (hint && !stripped.toLowerCase().includes(hint.toLowerCase())) return `${hint}. ${stripped}`.trim();
    if (hint) return stripped;
    return `${stripped} This draft needs the employer's stated deliverable before it is specific.`.trim();
  }
  if (code === 'sounds_robotic' || code === 'too_formal') {
    const cleaned = original.replace(/\b(?:I am writing to express|passionate professional|results-driven|hereby|esteemed)\b[^.]*\.?/gi, '').trim() || original;
    const voiced = applyVoiceShape(cleaned, 'friendly_natural');
    return voiced === original ? applyVoiceShape(`${original}`.replace(/\bI am\b/g, "I'm"), 'friendly_natural') : voiced;
  }
  if (code === 'too_casual') {
    const voiced = applyVoiceShape(original, 'professional_concise');
    return voiced === original ? original.replace(/\bI'm\b/g, 'I am').replace(/\bgonna\b/gi, 'going to') : voiced;
  }
  if (code === 'not_like_me') {
    const voiced = applyVoiceShape(original, resolveVoiceMode(input.voiceMode));
    return voiced === original ? applyVoiceShape(original, resolveVoiceMode(input.voiceMode) === 'friendly_natural' ? 'professional_concise' : 'friendly_natural') : voiced;
  }
  if (code === 'missing_detail') {
    return missingDetailRevision(original, String(input.jobText || ''), input.evidence);
  }
  return original;
}

export function stripUnsupportedSentences(text: string, evidence: EvidenceContext): string {
  const original = String(text || '').trim();
  const unsupported = unsupportedClaims(original, evidence);
  if (!unsupported.length) return original;
  const kept = sentences(original)
    .filter((sentence) => !unsupported.some((claim) => sentence.toLowerCase().includes(claim.toLowerCase())))
    .join(' ')
    .trim();
  // Heuristic stripping is not semantic understanding. If a long draft would collapse, keep the original and let quality review flag it.
  if (!kept) return original;
  if (original.length >= 120 && kept.length < 60) return original;
  return kept;
}

export function documentsShareFacts(a: string, b: string, facts: string[]): string[] {
  const left = String(a || '').toLowerCase();
  const right = String(b || '').toLowerCase();
  return facts.filter((fact) => {
    const token = fact.toLowerCase();
    if (token.length < 3) return false;
    return left.includes(token) !== right.includes(token);
  });
}

export function feedbackAction(code: string): string {
  return WRITING_FEEDBACK_ACTIONS[code] || 'Revise using only documented evidence and the selected voice.';
}
