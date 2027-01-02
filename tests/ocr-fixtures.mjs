import { createCanvas } from '@napi-rs/canvas';

function jpegPdf(pages) {
  const objects = [];
  const pageIds = [];
  let nextId = 3;
  for (const page of pages) {
    const imageId = nextId;
    const contentId = nextId + 1;
    const pageId = nextId + 2;
    nextId += 3;
    pageIds.push(pageId);
    const image = Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`),
      page.jpeg,
      Buffer.from('\nendstream'),
    ]);
    const content = page.textStream
      ? page.textStream
      : `q ${page.width} 0 0 ${page.height} 0 0 cm /Im0 Do Q`;
    objects.push({ id: imageId, body: image });
    objects.push({ id: contentId, body: `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream` });
    const resources = page.textStream
      ? '<< /Font << /F1 99 0 R >> >>'
      : `<< /XObject << /Im0 ${imageId} 0 R >> >>`;
    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources ${resources} /Contents ${contentId} 0 R >>`,
    });
  }
  objects.unshift({ id: 2, body: `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>` });
  objects.unshift({ id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' });
  if (pages.some((page) => page.textStream)) {
    objects.push({ id: 99, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' });
  }
  objects.sort((a, b) => a.id - b.id);
  const maxId = objects[objects.length - 1].id;
  let body = Buffer.from('%PDF-1.4\n');
  const offsets = Array(maxId + 1).fill(0);
  for (const obj of objects) {
    offsets[obj.id] = body.length;
    const chunk = Buffer.isBuffer(obj.body)
      ? Buffer.concat([Buffer.from(`${obj.id} 0 obj\n`), obj.body, Buffer.from('\nendobj\n')])
      : Buffer.from(`${obj.id} 0 obj\n${obj.body}\nendobj\n`);
    body = Buffer.concat([body, chunk]);
  }
  const xref = body.length;
  let table = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= maxId; i += 1) {
    table += `${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
  }
  table += `trailer << /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.concat([body, Buffer.from(table)]);
}

export function renderScanJpeg(lines, options = {}) {
  const width = options.width || 1400;
  const height = options.height || 420;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = options.background || '#ffffff';
  ctx.fillRect(0, 0, width, height);
  if (options.rotate) {
    ctx.translate(width / 2, height / 2);
    ctx.rotate((options.rotate * Math.PI) / 180);
    ctx.translate(-width / 2, -height / 2);
  }
  ctx.fillStyle = options.color || '#111111';
  ctx.font = `${options.fontSize || 42}px Arial`;
  lines.forEach((line, index) => ctx.fillText(line, 40, 90 + index * 70));
  if (options.noise) {
    for (let i = 0; i < options.noise; i += 1) {
      ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.25})`;
      ctx.fillRect(Math.random() * width, Math.random() * height, 2, 2);
    }
  }
  return { jpeg: canvas.toBuffer('image/jpeg', options.quality || 90), width, height };
}

export function scannedPdf(lines, options = {}) {
  return jpegPdf([renderScanJpeg(lines, options)]);
}

export function multiPageScannedPdf(pages) {
  return jpegPdf(pages.map((lines) => renderScanJpeg(lines)));
}

export function mixedPdf(text, scanLines) {
  const scan = renderScanJpeg(scanLines);
  const stream = `BT /F1 18 Tf 40 100 Td (${text}) Tj ET`;
  return jpegPdf([
    { width: 600, height: 200, jpeg: Buffer.alloc(0), textStream: stream },
    scan,
  ]);
}

export function textPdf(text) {
  const stream = `BT /F1 12 Tf 40 100 Td (${text}) Tj ET`;
  return jpegPdf([{ width: 700, height: 200, jpeg: Buffer.alloc(0), textStream: stream }]);
}
