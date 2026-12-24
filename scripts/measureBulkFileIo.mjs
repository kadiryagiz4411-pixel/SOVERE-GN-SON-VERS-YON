/**
 * Isolated synthetic file I/O for bulk sizes. Writes non-sensitive text files
 * under the OS temp directory and deletes them afterward. No Production upload.
 */
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';

const sizes = [1, 100, 500, 1000, 2000, 2001];
const root = join(tmpdir(), 'sov-bulk-io');
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });

const results = [];
for (const size of sizes) {
  const dir = join(root, String(size));
  mkdirSync(dir, { recursive: true });
  const started = performance.now();
  for (let i = 1; i <= size; i += 1) {
    writeFileSync(join(dir, `synthetic-${i}.txt`), `Synthetic CV ${i}. PostgreSQL reporting. No personal data.\n`);
  }
  const writeMs = performance.now() - started;
  const readStart = performance.now();
  let bytes = 0;
  for (let i = 1; i <= size; i += 1) {
    bytes += readFileSync(join(dir, `synthetic-${i}.txt`)).length;
  }
  const readMs = performance.now() - readStart;
  const mem = process.memoryUsage();
  results.push({
    files: size,
    write_ms: Number(writeMs.toFixed(1)),
    read_ms: Number(readMs.toFixed(1)),
    bytes,
    rss_mb: Math.round(mem.rss / 1024 / 1024),
    heap_mb: Math.round(mem.heapUsed / 1024 / 1024),
  });
}
rmSync(root, { recursive: true, force: true });
console.log(JSON.stringify({ environment: 'local-isolated-temp', production_upload: false, results }, null, 2));
