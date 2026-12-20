/**
 * Whether a /api/generate-followup response carries canned template text
 * instead of a model result. The server marks template responses with
 * `fallback: true`, `source: 'template'` and `aiGenerated: false`; any one of
 * those markers is enough, so canned text is never shown as AI output.
 */
export function isTemplateFollowup(
  data: { fallback?: boolean; source?: string; aiGenerated?: boolean } | null | undefined,
): boolean {
  if (!data) return false;
  return data.fallback === true || data.source === 'template' || data.aiGenerated === false;
}
