/**
 * Persona-aware onboarding step filtering.
 *
 * Full-time employment seekers should not be forced through freelancer-specific
 * questions (`platform`: Upwork/Fiverr/Freelancer and `rate`: hourly freelance rate).
 */

const FREELANCER_ONLY_QUESTION_IDS = new Set(['platform', 'rate']);

export function filterOnboardingQuestions<T extends { id: string }>(
  questions: readonly T[],
  selectedRole: string | undefined,
): T[] {
  if (selectedRole !== 'fulltime') return [...questions];
  return questions.filter((q) => !FREELANCER_ONLY_QUESTION_IDS.has(q.id));
}
