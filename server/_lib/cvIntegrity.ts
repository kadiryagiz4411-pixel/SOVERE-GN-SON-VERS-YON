/**
 * Generated CVs must stay factual. Bracket placeholders such as
 * "[Your Degree]" are treated as invented content and are removed.
 * Empty sections left behind are dropped. If the remaining text is
 * unusable, the caller must fail the generation instead of charging.
 */

const PLACEHOLDER = /\[[^\]\n]{1,80}\]/;
const PLACEHOLDER_ONLY = /^\s*(?:[-•*]\s*)?\[[^\]\n]{1,80}\]\s*$/;
const SECTION_HEADER = /^[A-Z][A-Z0-9 /&+-]{1,54}$/;

export function cvHasPlaceholder(text: string): boolean {
  return PLACEHOLDER.test(String(text || ''));
}

function isSectionHeader(line: string): boolean {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length < 2 || trimmed.length > 56) return false;
  if (/^\s*(?:[-•*]|\d+[.)])\s+/.test(line)) return false;
  return SECTION_HEADER.test(trimmed);
}

function dropEmptySections(lines: string[]): string[] {
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!isSectionHeader(line)) {
      out.push(line);
      index += 1;
      continue;
    }
    const body: string[] = [];
    let cursor = index + 1;
    while (cursor < lines.length && !isSectionHeader(lines[cursor])) {
      body.push(lines[cursor]);
      cursor += 1;
    }
    if (body.some((item) => item.trim())) {
      out.push(line, ...body);
    }
    index = cursor;
  }
  return out;
}

export function repairGeneratedCv(raw: string): string {
  const kept: string[] = [];
  for (const line of String(raw || '').split('\n')) {
    if (PLACEHOLDER_ONLY.test(line)) continue;
    const cleaned = line.replace(new RegExp(PLACEHOLDER.source, 'g'), '').replace(/[ \t]+$/g, '');
    kept.push(cleaned);
  }
  return dropEmptySections(kept)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const CLOSE_LINE = /\b(?:hop on|quick call|happy to (?:talk|start)|this week)\b/i;

/** Keep a proposal close after the plan bullets when the model writes them out of order. */
export function orderProposalDraft(raw: string): string {
  const lines = String(raw || '').split('\n');
  const firstBullet = lines.findIndex((line) => /^\s*(?:[-•*]|\d+[.)])\s+/.test(line));
  if (firstBullet < 1) return String(raw || '').trim();
  const closeIndex = lines.findIndex((line, index) => (
    index < firstBullet
    && CLOSE_LINE.test(line)
    && !/^\s*(?:[-•*]|\d+[.)])\s+/.test(line)
  ));
  if (closeIndex < 0) return String(raw || '').trim();
  const [close] = lines.splice(closeIndex, 1);
  let lastBullet = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*(?:[-•*]|\d+[.)])\s+/.test(lines[index])) lastBullet = index;
  }
  lines.splice(lastBullet + 1, 0, '', close.trim());
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const METRIC = /(?:[$€£]\s?\d[\d,]*(?:\.\d+)?)|(?:\b\d+(?:\.\d+)?\s?%)|(?:\b\d+(?:\.\d+)?x\b)|(?:\b\d[\d,]{1,}\+)/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL = /https?:\/\/[^\s)>\]]+/gi;
const YEAR = /\b(?:19|20)\d{2}\b/g;
const GUARANTEE = /\b(?:guarantee|guaranteed)\b[\s\S]{0,48}\b(?:hire|hired|interview|accept(?:ed|ance)?|job offer)\b/i;

function compact(value: string): string {
  return String(value || '').toLowerCase().replace(/,/g, '').replace(/\s+/g, '');
}

function sourceSupports(source: string, token: string, kind: 'metric' | 'exact'): boolean {
  const needle = compact(token);
  if (!needle) return true;
  const haystack = compact(source);
  if (haystack.includes(needle)) return true;
  if (kind === 'exact') return false;
  const digits = needle.replace(/[^\d]/g, '');
  if (!digits) return false;
  if (/%|percent/.test(token) && new RegExp(`${digits}\\s*(%|percent)`, 'i').test(source)) return true;
  return haystack.includes(digits);
}

function inventedTokens(generated: string, source: string, pattern: RegExp, kind: 'metric' | 'exact'): string[] {
  const found = String(generated || '').match(new RegExp(pattern.source, pattern.flags)) || [];
  return [...new Set(found.map((item) => item.trim()).filter((item) => item && !sourceSupports(source, item, kind)))];
}

function digitRuns(text: string): string[] {
  return [...String(text || '').matchAll(/\d[\d\s().-]{6,}\d/g)].map((match) => match[0].replace(/\D/g, '')).filter((item) => item.length >= 7);
}

function dedupeBullets(text: string): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const line of String(text || '').split('\n')) {
    if (/^\s*(?:[-•*]|\d+[.)])\s+/.test(line)) {
      const key = line.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
    }
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function hasDuplicateSection(text: string): boolean {
  const seen = new Set<string>();
  for (const line of String(text || '').split('\n')) {
    if (!isSectionHeader(line)) continue;
    const key = line.trim();
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

const ORG_AFTER_AT = /\b(?:at|for)\s+([A-Z][\w&.''-]+(?:\s+[A-Z][\w&.''-]+){0,4})/g;
const INSTITUTION = /\b([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,5})\s+(University|College|Institute|School)\b/g;
const HISTORY_CLAIM = /\b(?:worked|employed|employment|experience|previously|former|graduated|studied|degree|hired|role|position)\b/i;

function sourceHas(source: string, phrase: string): boolean {
  return compact(source).includes(compact(phrase));
}

function sentenceAround(text: string, index: number): string {
  const start = Math.max(0, text.lastIndexOf('.', index - 1) + 1, text.lastIndexOf('\n', index - 1) + 1);
  const endCandidates = [text.indexOf('.', index), text.indexOf('\n', index)].filter((item) => item >= 0);
  const end = endCandidates.length ? Math.min(...endCandidates) : text.length;
  return text.slice(start, end);
}

function inventedNamedFacts(generated: string, source: string, context = ''): boolean {
  const text = String(generated || '');
  const clientSource = context ? `${source}\n${context}` : source;
  const employers = [...text.matchAll(new RegExp(ORG_AFTER_AT.source, ORG_AFTER_AT.flags))]
    .map((match) => ({ name: match[1].trim(), index: match.index ?? 0 }))
    .filter((item) => item.name.length >= 3 && !/^(The|This|That|Our|Your|January|February|March|April|May|June|July|August|September|October|November|December)$/i.test(item.name));
  if (employers.some((item) => {
    // A job post may name the buyer. It is not evidence of the candidate's own employment.
    const pool = HISTORY_CLAIM.test(sentenceAround(text, item.index)) ? source : clientSource;
    return !sourceHas(pool, item.name);
  })) return true;

  const schools = [...text.matchAll(new RegExp(INSTITUTION.source, INSTITUTION.flags))]
    .map((match) => `${match[1]} ${match[2]}`.trim());
  if (schools.some((name) => !sourceHas(source, name) && !sourceHas(source, name.replace(/\s+(University|College|Institute|School)$/i, '')))) {
    return true;
  }

  const skillsBlock = String(generated || '').split(/\n(?=[A-Z][A-Z0-9 /&+-]{1,54}\s*$)/m).find((block) => /^SKILLS\b/i.test(block.trim()));
  if (skillsBlock) {
    const skills = skillsBlock
      .replace(/^SKILLS\b/i, '')
      .split(/[\n,|•]+/)
      .map((item) => item.replace(/^\s*[-*]\s*/, '').trim())
      .filter((item) => item.length >= 3 && item.length <= 40);
    if (skills.some((skill) => !sourceHas(source, skill))) return true;
  }
  return false;
}

function factualBreak(generated: string, source: string, context = ''): string | null {
  const namedSource = context ? `${source}\n${context}` : source;
  if (String(namedSource || '').trim() && inventedNamedFacts(generated, source, context)) {
    return 'The draft included an employer, school, or skill that was not in the source details. Please try again.';
  }
  const contactSource = `${source}\n${context}`;
  if (inventedTokens(generated, source, METRIC, 'metric').length) {
    return 'The draft included a figure that was not in the source details. Please try again.';
  }
  if (inventedTokens(generated, source, EMAIL, 'exact').length) {
    return 'The draft included an email address that was not in the source details. Please try again.';
  }
  if (inventedTokens(generated, contactSource, URL, 'exact').length) {
    return 'The draft included a link that was not in the source details. Please try again.';
  }
  const sourceYears = new Set(String(contactSource).match(new RegExp(YEAR.source, YEAR.flags)) || []);
  const inventedYear = (String(generated).match(new RegExp(YEAR.source, YEAR.flags)) || []).find((year) => !sourceYears.has(year));
  if (inventedYear) {
    return 'The draft included a year that was not in the source details. Please try again.';
  }
  const sourceDigits = String(source).replace(/\D/g, '');
  if (digitRuns(generated).some((run) => !sourceDigits.includes(run))) {
    return 'The draft included a phone number that was not in the source details. Please try again.';
  }
  return null;
}

export function finalizeGeneratedCv(raw: string, sourceText = ''): { ok: true; cv: string } | { ok: false; reason: string } {
  if (!String(sourceText || '').trim()) {
    return { ok: false, reason: 'The CV could not be checked against your background. Please try again.' };
  }
  const repaired = dedupeBullets(repairGeneratedCv(raw));
  if (!repaired || repaired.length < 40) {
    return { ok: false, reason: 'The CV was incomplete after removing unsupported details. Please try again.' };
  }
  if (cvHasPlaceholder(repaired)) {
    return { ok: false, reason: 'The CV included placeholder details that were not in your background. Please try again.' };
  }
  if (hasDuplicateSection(repaired)) {
    return { ok: false, reason: 'The CV repeated a section. Please try again.' };
  }
  const factual = factualBreak(repaired, sourceText);
  if (factual) return { ok: false, reason: factual.replace('draft', 'CV').replace('source details', 'your background') };
  return { ok: true, cv: repaired };
}

export function finalizeGeneratedProposal(
  raw: string,
  sourceText = '',
  contextText = '',
): { ok: true; proposal: string } | { ok: false; reason: string } {
  const repaired = dedupeBullets(orderProposalDraft(String(raw || '')));
  if (!repaired || repaired.length < 80) {
    return { ok: false, reason: 'The proposal was incomplete. Please try again.' };
  }
  if (cvHasPlaceholder(repaired)) {
    return { ok: false, reason: 'The proposal included placeholder details. Please try again.' };
  }
  if (GUARANTEE.test(repaired)) {
    return { ok: false, reason: 'The proposal promised an outcome that cannot be guaranteed. Please try again.' };
  }
  const sentences = repaired.split(/(?<=[.!?])\s+/).map((item) => item.replace(/\s+/g, ' ').trim().toLowerCase()).filter((item) => item.length > 48);
  if (new Set(sentences).size !== sentences.length) {
    return { ok: false, reason: 'The proposal repeated the same sentence. Please try again.' };
  }
  const factual = factualBreak(repaired, sourceText, contextText);
  if (factual) return { ok: false, reason: factual.replace('draft', 'proposal') };
  return { ok: true, proposal: repaired };
}

/** True when a short draft stays inside the supplied facts. Empty text is allowed. */
export function generatedDraftFactsOk(text: string, sourceText = '', contextText = ''): boolean {
  const draft = String(text || '').trim();
  if (!draft) return true;
  return factualBreak(draft, sourceText, contextText) === null;
}
