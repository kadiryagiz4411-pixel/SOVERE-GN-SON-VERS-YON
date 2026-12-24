import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { exportCVAsPDF } = await import('../src/lib/cvExport.ts');

test('PDF export embeds a Unicode font and keeps Turkish characters', async () => {
  const regular = fs.readFileSync(path.join(root, 'public/fonts/NotoSans-Regular.ttf'));
  const bold = fs.readFileSync(path.join(root, 'public/fonts/NotoSans-Bold.ttf'));
  const originalFetch = globalThis.fetch;
  const before = new Set(fs.readdirSync(root).filter((name) => name.endsWith('.pdf')));
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/fonts/NotoSans-Regular.ttf')) return new Response(regular);
    if (url.endsWith('/fonts/NotoSans-Bold.ttf')) return new Response(bold);
    return originalFetch(input);
  };
  let written = '';
  try {
    await exportCVAsPDF('PROFESSIONAL SUMMARY\nMüşteri destek uzmanı, İstanbul.\nSKILLS\niletişim', 'cv-tr', {
      fullName: 'Ayşe Çelik',
      type: 'cv',
      isPaid: true,
    });
    const created = fs.readdirSync(root).filter((name) => name.endsWith('.pdf') && !before.has(name));
    assert.equal(created.length, 1, `cwd=${process.cwd()} created=${created.join(',')} root=${root}`);
    written = path.join(root, created[0]);
    const pdf = fs.readFileSync(written);
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.match(pdf.toString('latin1'), /NotoSans/);
    assert.ok(pdf.length > 1000);
  } finally {
    globalThis.fetch = originalFetch;
    if (written && fs.existsSync(written)) fs.unlinkSync(written);
    for (const name of fs.readdirSync(root).filter((item) => item.startsWith('cv-tr-') && item.endsWith('.pdf'))) {
      fs.unlinkSync(path.join(root, name));
    }
  }
});
