import { extractRequiredSkills, textContainsSkill } from '@/lib/matchScore';
import { readDocumentText } from '@/lib/documentText';

export type ArmorResult = {
  original: string;
  armored: string;
  keywordsEmbedded: string[];
  missingBefore: string[];
};

function cleanResume(raw: string): string {
  return String(raw || '')
    // eslint-disable-next-line no-control-regex -- strips NUL bytes on purpose
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function armorResume(resumeText: string, jobText: string): ArmorResult {
  const original = cleanResume(resumeText);
  const job = String(jobText || '');
  const required = extractRequiredSkills(job);
  const present = required.filter((skill) => textContainsSkill(original, skill));
  const missingBefore = required.filter((skill) => !textContainsSkill(original, skill)).slice(0, 10);
  const alignment = [
    present.length ? `Already evidenced in this resume: ${present.slice(0, 8).join(', ')}.` : 'No listing skills from the catalog were found in this resume.',
    missingBefore.length ? `Not evidenced yet: ${missingBefore.slice(0, 8).join(', ')}. Add these only if they are true.` : '',
  ].filter(Boolean).join(' ');
  const armored = [
    original || 'No resume text yet.',
    '',
    '## Listing alignment',
    alignment,
  ].join('\n');

  return {
    original: original || 'No resume text yet.',
    armored,
    keywordsEmbedded: present,
    missingBefore,
  };
}

export async function extractResumeFile(file: File): Promise<string> {
  return cleanResume(await readDocumentText(file));
}
