import type { LocalCareerPreferences } from '@/lib/careerProfile';

function asSkillList(value: string[] | null | undefined): string[] {
  return Array.isArray(value) ? value.map((item) => String(item || '').trim()).filter(Boolean) : [];
}

export interface CareerChangeGuidance {
  currentDirection: string;
  targetDirection: string;
  transferableSkills: string[];
  suggestedDevelopment: string[];
  missingFromProfile: string[];
  opportunityQuery: string;
  progress: { filled: number; total: number; label: string };
  notes: string[];
}

function tokens(value: string): string[] {
  return String(value || '')
    .toLowerCase()
    .split(/[^a-z0-9+#.]/i)
    .map((item) => item.trim())
    .filter((item) => item.length >= 3);
}

export function buildCareerChangeGuidance(input: {
  profession?: string | null;
  skills?: string[] | null;
  experience?: string | null;
  preferences: LocalCareerPreferences;
}): CareerChangeGuidance {
  const skills = asSkillList(input.skills);
  const currentDirection = String(input.profession || '').trim();
  const targetDirection = String(input.preferences.careerDirection || input.preferences.targetTitles[0] || input.preferences.targetRoles[0] || '').trim();
  const targetTokens = new Set(tokens(`${targetDirection} ${input.preferences.targetTitles.join(' ')} ${input.preferences.skillsToDevelop.join(' ')}`));
  const transferableSkills = skills.filter((skill) => {
    const skillTokens = tokens(skill);
    return skillTokens.some((token) => targetTokens.has(token)) || !targetDirection;
  });
  const suggestedDevelopment = input.preferences.skillsToDevelop.filter((skill) =>
    !skills.some((owned) => owned.toLowerCase() === skill.toLowerCase()),
  );
  const missingFromProfile = [
    !currentDirection ? 'Add a current profession or headline.' : '',
    !targetDirection ? 'Add a career-change direction or target title.' : '',
    skills.length < 2 ? 'Add more current skills so transferable strengths can be identified.' : '',
  ].filter(Boolean);

  const notes = [
    'Transferable skills are taken only from skills already saved on the profile.',
    'Suggested development areas are items you asked to develop. They are not treated as existing qualifications.',
    'This guidance is not a hiring prediction and does not invent certificates or experience.',
  ];

  const filled = 3 - missingFromProfile.length;
  return {
    currentDirection,
    targetDirection,
    transferableSkills: transferableSkills.length ? transferableSkills : skills,
    suggestedDevelopment,
    missingFromProfile,
    opportunityQuery: targetDirection || input.preferences.targetTitles[0] || currentDirection,
    progress: {
      filled,
      total: 3,
      label: missingFromProfile.length
        ? `Transition setup is partial (${filled}/3). Add the missing profile items before treating this as a complete plan.`
        : 'Current direction, target direction, and saved skills are present. This is setup progress, not a hiring outcome.',
    },
    notes,
  };
}
