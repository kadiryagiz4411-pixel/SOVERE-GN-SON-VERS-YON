import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('batch upload: PDF / DOCX are really read, failures are reported', () => {
  const src = read('src/pages/BatchUpload.tsx');

  test('files go through the document reader, not file.text() on binary PDF / DOCX bytes', () => {
    assert.match(src, /readDocumentText\(file\)/);
    assert.doesNotMatch(src, /async function readFileText/);
    assert.doesNotMatch(src, /return file\.name/, 'a file name is never scored as if it were the CV text');
  });

  test('only formats the reader supports are accepted (no legacy .doc)', () => {
    const accept = /accept="([^"]+)"/.exec(src)[1];
    assert.match(accept, /\.pdf/);
    assert.match(accept, /\.docx/);
    assert.doesNotMatch(accept, /\.doc(,|$)/);
    assert.doesNotMatch(accept, /msword/);
  });

  test('empty requirements are refused instead of producing empty reports', () => {
    assert.match(src, /requirements\.length === 0/);
    assert.match(src, /txt\.needReq/);
  });

  test('unreadable files are listed and not analyzed; the success message counts them', () => {
    assert.match(src, /data-testid="batch-failed-files"/);
    assert.match(src, /failed\.push\(/);
    assert.match(src, /txt\.done\(next\.length, failed\.length\)/);
    assert.match(src, /txt\.noneReadable/);
  });

  test('the report is described honestly: browser-side text matching, no assessment of the person', () => {
    assert.match(src, /data-testid="batch-score-note"/);
    assert.match(src, /does not assess, score or rank the person/);
    assert.match(src, /files are not uploaded/);
  });
});

describe('batch upload (single file): persistence is honest', () => {
  const evaluator = read('src/lib/ai/evaluator.ts');
  const upload = read('src/components/upload/UniversalBatchUpload.tsx');
  const parser = read('src/lib/parsers/multiCvParser.ts');

  test('a half-saved batch is removed and the failure is thrown, never reported as saved', () => {
    assert.match(evaluator, /from\('batch_uploads'\)\.delete\(\)\.eq\('id', batchId\)/);
    assert.match(evaluator, /throw new Error\(`Failed to save documents:/);
    assert.match(evaluator, /await removeBatch\(batchId\);\s*throw new Error/);
    assert.doesNotMatch(evaluator, /batch_evaluations/);
  });

  test('when saving fails the user is told the results are not in the history', () => {
    assert.match(upload, /persistFailed = true/);
    assert.match(upload, /could not be saved to your history/);
  });

  test('DOCX is accepted and read, and an unstructured file is explained without a browser model call', () => {
    assert.match(upload, /'docx'/);
    assert.match(parser, /readDocumentText\(file\)/);
    assert.match(parser, /aiSkipped/);
    assert.doesNotMatch(parser, /api\.openai\.com/);
    assert.match(upload, /parseResult\.aiSkipped/);
    assert.match(upload, /one CV per page or separated by a divider/);
    assert.doesNotMatch(upload, /Add your key in Settings/);
  });
});

describe('B2B dashboard and talent pool: no invented organization', () => {
  const dash = read('src/pages/B2BDashboard.tsx');
  const pool = read('src/components/b2b/TalentPool.tsx');

  test('the placeholder organization is for the owner account only', () => {
    assert.match(dash, /\(!profile\.org_id && adminUnlock\)/);
    assert.doesNotMatch(dash, /\(!profile\.org_id && \(adminUnlock \|\| hasB2BAccess\)\)/);
  });

  test('a paying B2B user without an organization gets the connect screen, never a blank page', () => {
    assert.match(dash, /<OrganizationConnect/);
    assert.match(dash, /data-testid="b2b-needs-org"/);
    assert.match(dash, /data-testid="b2b-load-error"/);
    assert.doesNotMatch(dash, /if \(!org\) return null;/);
  });

  test('no user id or e-mail is written to the console', () => {
    assert.doesNotMatch(dash, /console\.log\('\[Auth Check\]'/);
  });

  test('the candidate pool search without an organization says why it is empty', () => {
    assert.match(pool, /Connect your account to an organization first/);
  });
});
