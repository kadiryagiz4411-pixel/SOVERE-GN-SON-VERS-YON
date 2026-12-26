/**
 * Controlled Agency batch checks. Synthetic items only: no customer documents.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const bulk = await import('../src/lib/bulkQueueLimit.ts');
const batch = await import('../src/lib/bulkBatchRun.ts');
const compare = await import('../src/lib/b2b/evidenceCompare.ts');

function report(label, requirements) {
  return {
    schemaVersion: 'evidence-report-v1',
    documentLabel: label,
    source: 'text_match',
    requirementsUsed: requirements.map((row) => row.requirement),
    skills: [],
    experience: [],
    qualifications: [],
    requirements,
    ambiguities: [],
    notice: 'Document analysis only.',
  };
}

describe('2000-file queue limit and controlled batch run', () => {
  test('a queue accepts 2000 synthetic files and refuses the next one', () => {
    const files = Array.from({ length: 2001 }, (_, i) => `synthetic-${i}.txt`);
    const admitted = bulk.admitBulkFiles(0, files);
    assert.equal(admitted.accepted.length, 2000);
    assert.equal(admitted.rejected, 1);
  });

  test('2000 synthetic items finish with concurrency, partial failure, timeout, and retry', async () => {
    const items = Array.from({ length: 2000 }, (_, i) => ({
      id: `doc-${i}`,
      fail: i % 100 === 0,
      delayMs: i === 7 ? 30 : 0,
    }));
    const first = await batch.runSyntheticBatch(items, { concurrency: 3, chunkSize: 25, timeoutMs: 20 });
    assert.equal(first.length, 2000);
    const failed = first.filter((row) => row.status === 'error');
    const done = first.filter((row) => row.status === 'done');
    assert.equal(done.length + failed.length, 2000);
    assert.ok(failed.length > 0);
    assert.ok(failed.some((row) => row.reason === 'timeout'));
    assert.ok(done.length > 1900);

    const retryItems = failed.map((row) => ({ id: row.id }));
    const retried = await batch.runSyntheticBatch(retryItems, { concurrency: 3, chunkSize: 25, timeoutMs: 50 });
    assert.equal(retried.every((row) => row.status === 'done'), true);

    const merged = new Map(first.map((row) => [row.id, row]));
    for (const row of retried) merged.set(row.id, row);
    assert.equal([...merged.values()].filter((row) => row.status === 'done').length, 2000);
  });

  test('the uploader can retry failed files and reports partial results honestly', () => {
    const src = read('src/components/b2b/BulkCVUploader.tsx');
    assert.match(src, /retryFailed/);
    assert.match(src, /failed and can be retried/);
    assert.match(src, /concurrency: 3/);
    assert.match(src, /PROCESS_CHUNK = 25/);
  });
});

describe('document report comparison stays evidence-only', () => {
  test('two reports are compared by requirement evidence, without a score', () => {
    const left = report('left.txt', [
      { requirement: 'TypeScript', status: 'evidence_found', evidence: [{ statement: 'TypeScript is listed.', excerpt: 'TypeScript' }], note: '' },
      { requirement: 'Payroll', status: 'no_evidence_found', evidence: [], note: '' },
    ]);
    const right = report('right.txt', [
      { requirement: 'TypeScript', status: 'partial_evidence', evidence: [{ statement: 'TypeScript is mentioned once.', excerpt: 'TypeScript basics' }], note: '' },
    ]);
    const rows = compare.compareEvidenceReports(left, right);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].leftStatus, 'evidence_found');
    assert.equal(rows[0].rightStatus, 'partial_evidence');
    assert.equal(rows[1].rightStatus, 'not_in_report');
    assert.equal(JSON.stringify(rows).includes('score'), false);
    assert.equal(compare.reportHasRequirementStatus(left, 'no_evidence_found'), true);
  });

  test('the document list compares reports and does not rank people', () => {
    const src = read('src/components/b2b/DocumentReportList.tsx');
    assert.match(src, /compareEvidenceReports/);
    assert.match(src, /This is not a ranking/);
    assert.match(read('src/components/b2b/TeamManager.tsx'), /org\?\.max_seats/);
    assert.match(read('src/components/b2b/TeamManager.tsx'), /setMemberRole/);
    assert.match(read('src/lib/sharing/shareLinks.ts'), /does not send the column/);
  });
});
