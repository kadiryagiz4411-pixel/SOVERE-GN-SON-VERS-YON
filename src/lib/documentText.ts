/** Read CV and job files in the browser. Does not invent missing text. */

const MAX_BYTES = 10 * 1024 * 1024;
const PAGE_TEXT_MIN = 24;

export interface DocumentExtraction {
  text: string;
  method: 'plain' | 'docx' | 'pdf_text' | 'pdf_ocr' | 'pdf_mixed';
  ocrUsed: boolean;
  pageCount: number;
  pagesRequiringOcr: number[];
  confidence: number | null;
  warnings: string[];
}

export function fileExtension(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function isSupportedDocument(file: File): boolean {
  const ext = fileExtension(file.name);
  return ext === 'pdf' || ext === 'docx' || ext === 'txt' || ext === 'csv' || ext === 'json';
}

function letterCount(text: string): number {
  return (text.match(/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]/g) || []).length;
}

async function signatureOf(file: File): Promise<'pdf' | 'zip' | 'text' | 'unknown'> {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
  return bytes.some((value) => value === 0) ? 'unknown' : 'text';
}

export async function readDocument(file: File): Promise<DocumentExtraction> {
  if (file.size > MAX_BYTES) {
    throw new Error('File is larger than 10 MB.');
  }
  const ext = fileExtension(file.name);
  const signature = await signatureOf(file);
  if (ext === 'pdf' && signature !== 'pdf') throw new Error('This file is not a valid PDF.');
  if (ext === 'docx' && signature !== 'zip') throw new Error('This file is not a valid DOCX.');
  if (ext === 'txt' || ext === 'csv' || ext === 'json' || file.type.startsWith('text/')) {
    const text = (await file.text()).trim();
    if (text.length < 20) throw new Error('This file does not contain enough text.');
    return { text, method: 'plain', ocrUsed: false, pageCount: 1, pagesRequiringOcr: [], confidence: null, warnings: [] };
  }
  if (ext === 'docx') {
    const text = await readDocx(file);
    return { text, method: 'docx', ocrUsed: false, pageCount: 1, pagesRequiringOcr: [], confidence: null, warnings: [] };
  }
  if (ext === 'pdf') return readPdf(file);
  throw new Error('Use a PDF, DOCX, or TXT file.');
}

export async function readDocumentText(file: File): Promise<string> {
  return (await readDocument(file)).text;
}

async function readDocx(file: File): Promise<string> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This DOCX has no readable document.');
  const text = xml
    .replace(/<w:p[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length < 20) throw new Error('Could not read text from this DOCX.');
  return text;
}

function rotateCanvas(source: HTMLCanvasElement, degrees: number): HTMLCanvasElement {
  if (!degrees) return source;
  const swap = degrees % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? source.height : source.width;
  canvas.height = swap ? source.width : source.height;
  const context = canvas.getContext('2d');
  if (!context) return source;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((degrees * Math.PI) / 180);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

async function ocrCanvas(canvas: HTMLCanvasElement): Promise<{ text: string; confidence: number }> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng+tur', 1, {
    langPath: `${window.location.origin}/tessdata`,
    gzip: true,
  });
  try {
    let best = { text: '', confidence: 0 };
    for (const degrees of [0, 180, 90, 270]) {
      const result = await worker.recognize(rotateCanvas(canvas, degrees));
      const text = String(result.data.text || '').trim();
      const confidence = Number(result.data.confidence) || 0;
      const words = text.split(/\s+/).filter((word) => /[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]{3,}/.test(word)).length;
      const bestWords = best.text.split(/\s+/).filter((word) => /[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]{3,}/.test(word)).length;
      if (confidence + words * 8 > best.confidence + bestWords * 8) {
        best = { text, confidence };
      }
      if (best.confidence >= 60 && bestWords >= 3 && letterCount(best.text) >= 24) break;
    }
    return best;
  } finally {
    await worker.terminate();
  }
}

async function readPdf(file: File): Promise<DocumentExtraction> {
  const pdfjs = await import('pdfjs-dist');
  if (pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
  }
  const data = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await pdfjs.getDocument({ data }).promise;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/password/i.test(message)) throw new Error('This PDF is password-protected.');
    throw new Error('This PDF could not be read.');
  }
  if (doc.numPages > 20) {
    throw new Error('This PDF has more than 20 pages. Split the file or paste the text so nothing is left out.');
  }
  const pages: string[] = [];
  const pagesRequiringOcr: number[] = [];
  const confidences: number[] = [];
  const warnings: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let line = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (letterCount(line) < PAGE_TEXT_MIN) {
      pagesRequiringOcr.push(i);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This PDF page could not be prepared for reading.');
      await page.render({ canvasContext: context, viewport, canvas }).promise;
      const ocr = await ocrCanvas(canvas);
      confidences.push(ocr.confidence);
      if (ocr.confidence < 60) warnings.push('Some scanned pages were read with low confidence. Review the extracted text before using it.');
      if (letterCount(ocr.text) >= PAGE_TEXT_MIN) line = ocr.text;
      else warnings.push(`Page ${i} could not be read clearly.`);
    }
    if (line) pages.push(line);
  }
  const text = pages.join('\n\n').trim();
  if (text.length < 20) {
    throw new Error('This PDF has no selectable text and OCR could not recover readable text. Export it as DOCX or paste the text.');
  }
  const ocrUsed = pagesRequiringOcr.length > 0;
  if (ocrUsed) warnings.unshift('This PDF needed OCR. Review the extracted text before using it.');
  return {
    text,
    method: !ocrUsed ? 'pdf_text' : pagesRequiringOcr.length === doc.numPages ? 'pdf_ocr' : 'pdf_mixed',
    ocrUsed,
    pageCount: doc.numPages,
    pagesRequiringOcr,
    confidence: confidences.length ? Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) : null,
    warnings: [...new Set(warnings)],
  };
}
