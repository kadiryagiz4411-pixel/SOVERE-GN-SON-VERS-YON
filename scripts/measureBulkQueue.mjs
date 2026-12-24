/**
 * Isolated bulk-queue measurement. Creates synthetic in-memory file descriptors only.
 * Does not upload to Production and does not call the AI provider.
 * Run with: node --import ./tests/register-ts-loader.mjs scripts/measureBulkQueue.mjs
 */
import { performance } from 'node:perf_hooks';
import { admitBulkFiles } from '../src/lib/bulkQueueLimit.ts';
import { MAX_BULK_UPLOAD_FILES } from '../src/config/b2bLimits.ts';

const sizes = [1, 100, 500, 1000, 2000, 2001];

function synthetic(count) {
  return Array.from({ length: count }, (_, i) => ({
    name: `synthetic-cv-${String(i + 1).padStart(4, '0')}.txt`,
    size: 512,
    type: 'text/plain',
    text: `Synthetic candidate ${i + 1}. PostgreSQL reporting. No personal data.`,
  }));
}

const results = [];
for (const size of sizes) {
  const files = synthetic(size);
  const before = process.memoryUsage();
  const started = performance.now();
  const admitted = admitBulkFiles(0, files, MAX_BULK_UPLOAD_FILES);
  const elapsedMs = performance.now() - started;
  const after = process.memoryUsage();
  results.push({
    requested: size,
    accepted: admitted.accepted.length,
    rejected: admitted.rejected,
    elapsed_ms: Number(elapsedMs.toFixed(3)),
    heap_used_delta_kb: Math.round((after.heapUsed - before.heapUsed) / 1024),
    rss_mb: Math.round(after.rss / 1024 / 1024),
  });
}

const duplicate = admitBulkFiles(0, synthetic(2000));
const secondPass = admitBulkFiles(duplicate.accepted.length, synthetic(1));

console.log(JSON.stringify({
  environment: 'local-isolated',
  limit: MAX_BULK_UPLOAD_FILES,
  ai_processing: 'not_run',
  production_upload: false,
  results,
  full_queue_then_one_more: {
    accepted: secondPass.accepted.length,
    rejected: secondPass.rejected,
  },
}, null, 2));
