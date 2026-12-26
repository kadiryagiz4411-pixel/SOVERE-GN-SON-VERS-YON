/**
 * Controlled bulk-queue runner used by tests. It processes synthetic items only:
 * no customer documents, no storage, and no network.
 */

export interface SyntheticBatchItem {
  id: string;
  fail?: boolean;
  delayMs?: number;
}

export interface SyntheticBatchResult {
  id: string;
  status: 'done' | 'error';
  reason?: 'failed' | 'timeout';
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runSyntheticBatch(
  items: SyntheticBatchItem[],
  options: { concurrency: number; chunkSize: number; timeoutMs: number },
): Promise<SyntheticBatchResult[]> {
  const results = new Map<string, SyntheticBatchResult>();
  const concurrency = Math.max(1, options.concurrency);
  const chunkSize = Math.max(1, options.chunkSize);

  for (let offset = 0; offset < items.length; offset += chunkSize) {
    const chunk = items.slice(offset, offset + chunkSize);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, chunk.length) }, async () => {
      while (cursor < chunk.length) {
        const index = cursor;
        cursor += 1;
        const item = chunk[index];
        try {
          await withTimeout((async () => {
            if (item.delayMs) await new Promise((resolve) => setTimeout(resolve, item.delayMs));
            if (item.fail) throw new Error('failed');
          })(), options.timeoutMs);
          results.set(item.id, { id: item.id, status: 'done' });
        } catch (error) {
          const reason = error instanceof Error && error.message === 'timeout' ? 'timeout' : 'failed';
          results.set(item.id, { id: item.id, status: 'error', reason });
        }
      }
    });
    await Promise.all(workers);
  }

  return items.map((item) => results.get(item.id) ?? { id: item.id, status: 'error', reason: 'failed' });
}
