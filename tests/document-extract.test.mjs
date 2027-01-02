import test from 'node:test';
import assert from 'node:assert/strict';

const extract = await import('../supabase/functions/_shared/documentExtract.ts');

function pdfWithText(text) {
  const stream = `BT /F1 12 Tf 40 100 Td (${text}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n`,
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ];
  let body = '%PDF-1.1\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }
  const xrefStart = body.length;
  body += `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i += 1) body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  body += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

test('plain text and HTML documents extract readable content', async () => {
  const txt = await extract.extractStoredDocument(new TextEncoder().encode('Senior designer with Figma and research experience across product teams.'), 'org/cv.txt');
  assert.match(txt, /Senior designer/);
  const html = await extract.extractStoredDocument(new TextEncoder().encode('<html><body><p>Product designer with accessibility experience and portfolio work.</p></body></html>'), 'org/cv.html');
  assert.match(html, /Product designer/);
});

test('a text PDF extracts the visible TJ/Tj strings', async () => {
  const bytes = pdfWithText('Jordan Hale senior product designer with Figma research and shipping experience');
  const text = await extract.extractStoredDocument(bytes.buffer, 'org-1/job/cv.pdf');
  assert.match(text, /Jordan Hale/);
  assert.match(text, /product designer/);
});

test('a real multi-page PDF extracts readable text rather than binary font data', async () => {
  const fs = await import('node:fs');
  const bytes = fs.readFileSync(new URL('../public/enterprise-agency-pricing.pdf', import.meta.url));
  const text = await extract.extractStoredDocument(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 'org-1/job/pricing.pdf');
  assert.match(text, /Sovereign Enterprise/);
  assert.match(text, /informational pricing/i);
  const letters = (text.match(/[A-Za-z]/g) || []).length;
  assert.ok(letters / text.length > 0.45);
});

test('encrypted, empty, oversized, and unsupported documents fail closed', async () => {
  const encrypted = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Encrypt 2 0 R >> endobj\n');
  await assert.rejects(() => extract.extractStoredDocument(encrypted.buffer, 'org/cv.pdf'), /password_protected_pdf/);
  const emptyPdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n');
  await assert.rejects(() => extract.extractStoredDocument(emptyPdf.buffer, 'org/cv.pdf'), /image_only_or_empty_pdf|unreadable_pdf|corrupted_pdf|empty_pdf|ocr_required/);
  await assert.rejects(() => extract.extractStoredDocument(new Uint8Array(10 * 1024 * 1024 + 1).buffer, 'org/cv.txt'), /document_too_large/);
  await assert.rejects(() => extract.extractStoredDocument(new TextEncoder().encode('abc').buffer, 'org/cv.exe'), /unsupported_document|unreadable_text/);
});

test('a stored DOCX extracts document.xml text and a corrupted DOCX fails closed', async () => {
  const xml = '<?xml version="1.0"?><w:document><w:p><w:r><w:t>Jordan Hale senior product designer with Figma research experience</w:t></w:r></w:p></w:document>';
  const name = new TextEncoder().encode('word/document.xml');
  const data = new TextEncoder().encode(xml);
  const header = new Uint8Array(30 + name.length + data.length);
  header[0] = 0x50; header[1] = 0x4b; header[2] = 0x03; header[3] = 0x04;
  header[8] = 0; header[9] = 0;
  header[18] = data.length & 255;
  header[19] = (data.length >> 8) & 255;
  header[26] = name.length & 255;
  header.set(name, 30);
  header.set(data, 30 + name.length);
  const text = await extract.extractStoredDocument(header.buffer, 'org-1/job/cv.docx');
  assert.match(text, /Jordan Hale/);
  await assert.rejects(
    () => extract.extractStoredDocument(new TextEncoder().encode('not-a-docx').buffer, 'org-1/job/cv.docx'),
    /unreadable_docx/,
  );
});

test('organization path checks reject traversal and foreign prefixes', () => {
  assert.equal(extract.pathBelongsToOrganization('org-1/job/cv.pdf', 'org-1'), true);
  assert.equal(extract.pathBelongsToOrganization('org-2/job/cv.pdf', 'org-1'), false);
  assert.equal(extract.pathBelongsToOrganization('org-1/../secret.pdf', 'org-1'), false);
});
