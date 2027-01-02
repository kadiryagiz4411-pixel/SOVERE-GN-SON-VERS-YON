import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mixedPdf,
  multiPageScannedPdf,
  scannedPdf,
  textPdf,
} from './ocr-fixtures.mjs';

const extract = await import('../server/_lib/documentExtract.ts');
const shared = await import('../supabase/functions/_shared/documentExtract.ts');
const { createDocumentExtractHandler } = await import('../server/documents/extract.ts');

function asBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

test('a text PDF is extracted without OCR', async () => {
  const pdf = textPdf('Jordan Hale senior product designer with Figma research and shipping experience');
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/cv.pdf');
  assert.match(result.text, /Jordan Hale/);
  assert.equal(result.extraction.ocrUsed, false);
  assert.equal(result.extraction.pdfKind, 'text');
  assert.equal(result.extraction.method, 'pdf_text');
});

test('an English scanned PDF is recovered by the real OCR engine', async () => {
  const pdf = scannedPdf([
    'Jordan Hale Senior Product Designer',
    'Skills Figma Research Prototyping',
  ]);
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/scan.pdf');
  assert.match(result.text, /Jordan Hale/i);
  assert.match(result.text, /Product Designer/i);
  assert.equal(result.extraction.ocrUsed, true);
  assert.equal(result.extraction.ocrEngine, 'tesseract.js');
  assert.ok(result.extraction.languages.includes('eng'));
  assert.ok((result.extraction.confidence || 0) >= 60);
});

test('a Turkish scanned PDF is recovered by the real OCR engine', async () => {
  const pdf = scannedPdf([
    'Yazilim Muhendisi Istanbul deneyimi',
    'Beceriler React TypeScript ve iletisim',
  ]);
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/tr.pdf');
  assert.match(result.text, /Yazilim Muhendisi/i);
  assert.match(result.text, /Istanbul/i);
  assert.equal(result.extraction.ocrUsed, true);
  assert.ok(result.extraction.languages.includes('tur'));
});

test('a mixed PDF keeps extracted text and OCRs only the scanned page', async () => {
  const pdf = mixedPdf(
    'Amina Cole backend engineer with Go and PostgreSQL experience',
    ['Scanned page warehouse operations lead', 'Inventory planning and vendor coordination'],
  );
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/mixed.pdf');
  assert.match(result.text, /Amina Cole/);
  assert.match(result.text, /warehouse operations/i);
  assert.equal(result.extraction.pdfKind, 'mixed');
  assert.deepEqual(result.extraction.pagesRequiringOcr, [2]);
});

test('a rotated scanned page can still be read', async () => {
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer', 'Skills Figma Research Prototyping'], { rotate: 180 });
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/rotated.pdf');
  assert.equal(result.extraction.ocrUsed, true);
  assert.match(result.text, /Jordan Hale/i);
  assert.match(result.text, /Product Designer/i);
  assert.ok((result.extraction.confidence || 0) >= 60);
});

test('a sideways scanned page can still be read', async () => {
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer', 'Skills Figma Research Prototyping'], { rotate: 90, width: 900, height: 900 });
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/sideways.pdf');
  assert.equal(result.extraction.ocrUsed, true);
  assert.match(result.text, /Jordan Hale/i);
  assert.ok(result.text.length >= 20);
});

test('a multi-page scanned PDF keeps page order', async () => {
  const pdf = multiPageScannedPdf([
    ['First page Jordan Hale designer'],
    ['Second page portfolio research lead'],
  ]);
  const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/multi.pdf');
  assert.match(result.text, /First page/i);
  assert.match(result.text, /Second page/i);
  assert.ok(result.text.toLowerCase().indexOf('first page') < result.text.toLowerCase().indexOf('second page'));
  assert.equal(result.extraction.pageCount, 2);
});

test('shared Edge extraction asks for OCR on a scanned PDF and does not invent text', async () => {
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer']);
  await assert.rejects(() => shared.extractStoredDocument(asBuffer(pdf), 'org-1/job/scan.pdf'), /ocr_required/);
});

test('corrupted, empty, encrypted, oversized, and mismatched files fail closed', async () => {
  await assert.rejects(() => extract.extractStoredDocumentDetailed(asBuffer(Buffer.from('%PDF-1.4\nnot-a-pdf')), 'org/cv.pdf'), /corrupted_pdf|unreadable_pdf|empty_pdf|image_only_or_empty_pdf/);
  await assert.rejects(() => extract.extractStoredDocumentDetailed(asBuffer(Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n')), 'org/cv.pdf'), /corrupted_pdf|empty_pdf|unreadable_pdf/);
  await assert.rejects(() => extract.extractStoredDocumentDetailed(asBuffer(Buffer.from('%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n')), 'org/cv.pdf'), /password_protected_pdf/);
  await assert.rejects(() => extract.extractStoredDocumentDetailed(new Uint8Array(10 * 1024 * 1024 + 1).buffer, 'org/cv.txt'), /document_too_large/);
  await assert.rejects(() => extract.extractStoredDocumentDetailed(asBuffer(Buffer.from('not-a-pdf-file-with-enough-bytes')), 'org/cv.pdf'), /invalid_file_signature/);
  await assert.rejects(
    () => extract.extractPdfDocument(new Uint8Array(scannedPdf(['Jordan Hale Senior Product Designer'])), { maxOcrPages: 0 }),
    /ocr_page_limit/,
  );
});

test('OCR timeout fails closed without inventing text', async () => {
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer']);
  await assert.rejects(
    () => extract.extractPdfDocument(new Uint8Array(pdf), { ocrTimeoutMs: 1 }),
    /ocr_timeout/,
  );
});

test('low-confidence OCR is marked and is not treated as verified', async () => {
  const pdf = scannedPdf(['x'], { fontSize: 8, noise: 4000, quality: 20, width: 240, height: 80 });
  try {
    const result = await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/low.pdf');
    assert.ok(result.extraction.status === 'low_confidence' || result.extraction.status === 'partial' || result.extraction.warnings.length);
    assert.notEqual(result.extraction.status, 'complete');
  } catch (err) {
    assert.match(String(err && err.message), /image_only_or_empty_pdf|ocr_timeout/);
  }
});

test('OCR temporary directories are cleaned up', async () => {
  const before = new Set(await readdir(tmpdir()));
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer']);
  await extract.extractStoredDocumentDetailed(asBuffer(pdf), 'org-1/job/scan.pdf');
  const after = await readdir(tmpdir());
  const leaked = after.filter((name) => name.startsWith('sovereign-ocr-') && !before.has(name));
  assert.deepEqual(leaked, []);
});

test('extract API refuses unauthenticated, cross-org, and foreign documents', async () => {
  const handler = createDocumentExtractHandler({
    authenticate: async () => ({ kind: 'none' }),
  });
  const unauth = await handler(new Request('https://sovereignapp.pro/api/documents/extract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ evaluation_id: 'eval-1', org_id: 'org-1' }),
  }));
  assert.equal(unauth.status, 401);

  const authed = createDocumentExtractHandler({
    authenticate: async () => ({ kind: 'user', userId: 'user-1', email: 'hr@example.test', emailConfirmed: true, appMetadata: {} }),
    loadCallerProfile: async () => ({ org_id: 'org-1', b2b_access: true, plan_type: 'enterprise' }),
    loadEvaluation: async () => ({ cv_storage_path: 'org-2/job/cv.pdf' }),
    downloadDocument: async () => { throw new Error('should not download'); },
  });
  const token = 'Bearer aaa.bbb.ccc';
  const cross = await authed(new Request('https://sovereignapp.pro/api/documents/extract', {
    method: 'POST',
    headers: { authorization: 'Bearer aaaaaaaa.bbbbbbbb.cccccccc', 'content-type': 'application/json' },
    body: JSON.stringify({ evaluation_id: 'eval-1', org_id: 'org-1' }),
  }));
  assert.equal(cross.status, 409);

  const otherOrg = await authed(new Request('https://sovereignapp.pro/api/documents/extract', {
    method: 'POST',
    headers: { authorization: 'Bearer aaaaaaaa.bbbbbbbb.cccccccc', 'content-type': 'application/json' },
    body: JSON.stringify({ evaluation_id: 'eval-1', org_id: 'org-OTHER' }),
  }));
  assert.equal(otherOrg.status, 403);
});

test('extract API returns OCR text for an authorized stored scanned PDF', async () => {
  const pdf = scannedPdf(['Jordan Hale Senior Product Designer', 'Skills Figma Research Prototyping']);
  const handler = createDocumentExtractHandler({
    authenticate: async () => ({ kind: 'user', userId: 'user-1', email: 'hr@example.test', emailConfirmed: true, appMetadata: {} }),
    loadCallerProfile: async () => ({ org_id: 'org-1', b2b_access: true, plan_type: 'enterprise' }),
    loadEvaluation: async () => ({ cv_storage_path: 'org-1/job/scan.pdf' }),
    downloadDocument: async () => asBuffer(pdf),
  });
  const res = await handler(new Request('https://sovereignapp.pro/api/documents/extract', {
    method: 'POST',
    headers: { authorization: 'Bearer aaaaaaaa.bbbbbbbb.cccccccc', 'content-type': 'application/json' },
    body: JSON.stringify({ evaluation_id: 'eval-1', org_id: 'org-1' }),
  }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.text, /Jordan Hale/i);
  assert.equal(body.extraction.ocrUsed, true);
});
