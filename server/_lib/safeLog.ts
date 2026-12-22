/**
 * Error text that is safe to write to the logs. A failed `fetch` reports the full request URL in its message,
 * and a misconfigured environment value can contain pasted keys, so URLs, JWT-like tokens and long key-like
 * strings are replaced before anything is logged.
 */
export function safeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return raw
    .replace(/https?:\/\/\S+/gi, '<url>')
    .replace(/eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){0,2}/g, '<token>')
    .replace(/\b(pdl_(?:live|sdbx)_|live_|test_|pdl_ntfset_|sk-)[A-Za-z0-9_-]{6,}/g, '<secret>')
    // Providers echo a masked key in their 401 text ("sk-proj-****abcd"): hide that too.
    .replace(/\bsk-[A-Za-z0-9_*.-]{3,}/g, '<secret>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}
