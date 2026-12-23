/**
 * Builds the informational Enterprise / Agency pricing PDF from the Markdown source.
 * Uses the existing jspdf dependency. Does not contact Paddle or any remote system.
 *
 *   node scripts/generateEnterprisePricingPdf.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'docs/product/ENTERPRISE_AGENCY_PRICING.md'), 'utf8');
const lines = source
  .split(/\r?\n/)
  .map((line) => line.replace(/^#+\s*/, '').replace(/^\|\s*/, '').replace(/\s*\|/g, '  ').replace(/\*\*/g, '').trimEnd());

const doc = new jsPDF({ unit: 'pt', format: 'a4' });
const margin = 48;
const width = doc.internal.pageSize.getWidth() - margin * 2;
let y = 56;

const fontCandidates = [
  'C:/Windows/Fonts/segoeui.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
];
const fontPath = fontCandidates.find((candidate) => {
  try { readFileSync(candidate); return true; } catch { return false; }
});
if (!fontPath) {
  throw new Error('A Unicode font is required so the seller address is not stripped from the pricing PDF.');
}
doc.addFileToVFS('seller-unicode.ttf', readFileSync(fontPath).toString('base64'));
doc.addFont('seller-unicode.ttf', 'SellerUnicode', 'normal');
doc.setFont('SellerUnicode', 'normal');
doc.setFontSize(10);

for (const raw of lines) {
  const text = raw || ' ';
  if (text.startsWith('---') || text.startsWith('|---') || /^-+$/.test(text.replace(/\s/g, ''))) continue;
  const wrapped = doc.splitTextToSize(text, width);
  for (const part of wrapped) {
    if (y > doc.internal.pageSize.getHeight() - 48) {
      doc.addPage();
      y = 56;
    }
    doc.text(part, margin, y);
    y += 14;
  }
}

const out = join(ROOT, 'public/enterprise-agency-pricing.pdf');
writeFileSync(out, Buffer.from(doc.output('arraybuffer')));
console.log(`wrote ${out}`);
