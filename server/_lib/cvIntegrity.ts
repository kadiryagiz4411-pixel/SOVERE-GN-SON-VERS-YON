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

export function finalizeGeneratedCv(raw: string): { ok: true; cv: string } | { ok: false; reason: string } {
  const repaired = repairGeneratedCv(raw);
  if (!repaired || repaired.length < 40) {
    return { ok: false, reason: 'The CV was incomplete after removing unsupported details. Please try again.' };
  }
  if (cvHasPlaceholder(repaired)) {
    return { ok: false, reason: 'The CV included placeholder details that were not in your background. Please try again.' };
  }
  return { ok: true, cv: repaired };
}
