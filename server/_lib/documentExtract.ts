/**
 * Node document extraction for stored organization files.
 * Text PDFs are read with pdfjs. Pages without usable text are rendered and OCRed.
 */
import { createCanvas } from '@napi-rs/canvas';
import { MIN_OCR_CONFIDENCE, OCR_ENGINE, recognizeImage } from './documentOcr.js';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 20;
const MAX_OCR_PAGES = 12;
const MAX_CHARS = 12_000;
const MAX_RENDER_EDGE = 2400;
const PAGE_TEXT_MIN = 24;

export type PdfKind = 'text' | 'scanned' | 'mixed' | 'empty' | 'corrupted' | 'password_protected' | 'unsupported';

export interface ExtractionMetadata {
  method: 'plain' | 'docx' | 'pdf_text' | 'pdf_ocr' | 'pdf_mixed';
  ocrUsed: boolean;
  ocrEngine: string | null;
  languages: string[];
  pageCount: number;
  pagesRequiringOcr: number[];
  pdfKind: PdfKind | null;
  confidence: number | null;
  warnings: string[];
  status: 'complete' | 'partial' | 'low_confidence' | 'failed';
}

export interface ExtractedDocument {
  text: string;
  extraction: ExtractionMetadata;
}

function clip(text: string): string {
  return String(text || '')
    .split(String.fromCharCode(0)).join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);
}

function extensionOf(path: string): string {
  const name = String(path || '').split('/').pop() || '';
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function letterCount(text: string): number {
  return (text.match(/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]/g) || []).length;
}

function readableLetterRatio(text: string): number {
  return text.length ? letterCount(text) / text.length : 0;
}

export function detectFileSignature(bytes: Uint8Array): 'pdf' | 'zip' | 'text' | 'unknown' {
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
  const sample = bytes.slice(0, Math.min(bytes.length, 512));
  const binary = sample.some((value) => value === 0);
  return binary ? 'unknown' : 'text';
}

async function inflate(bytes: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
  if (detectFileSignature(bytes) !== 'zip') throw new Error('unreadable_docx');
  let xml = '';
  for (let offset = 0; offset + 30 < bytes.length;) {
    if (bytes[offset] !== 0x50 || bytes[offset + 1] !== 0x4b || bytes[offset + 2] !== 0x03 || bytes[offset + 3] !== 0x04) {
      offset += 1;
      continue;
    }
    const method = bytes[offset + 8] | (bytes[offset + 9] << 8);
    const compSize = bytes[offset + 18] | (bytes[offset + 19] << 8) | (bytes[offset + 20] << 16) | (bytes[offset + 21] << 24);
    const nameLen = bytes[offset + 26] | (bytes[offset + 27] << 8);
    const extraLen = bytes[offset + 28] | (bytes[offset + 29] << 8);
    const nameStart = offset + 30;
    const name = new TextDecoder('utf-8').decode(bytes.slice(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    if (!compSize || dataStart + compSize > bytes.length) {
      offset = Math.max(dataStart, offset + 4);
      continue;
    }
    if (name === 'word/document.xml') {
      const slice = bytes.slice(dataStart, dataStart + compSize);
      xml = method === 0 ? new TextDecoder('utf-8').decode(slice) : await inflate(slice, 'deflate-raw');
      break;
    }
    offset = dataStart + compSize;
  }
  if (!xml) throw new Error('unreadable_docx');
  const text = clip(xml
    .replace(/<w:p[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]{2,}/g, ' '));
  if (text.length < 20) throw new Error('unreadable_docx');
  return text;
}

async function loadPdfJs() {
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

function classifyPages(pageTexts: string[]): { kind: PdfKind; pagesRequiringOcr: number[] } {
  const pagesRequiringOcr = pageTexts
    .map((text, index) => (letterCount(text) < PAGE_TEXT_MIN ? index + 1 : 0))
    .filter(Boolean);
  if (!pageTexts.length) return { kind: 'empty', pagesRequiringOcr: [] };
  if (!pagesRequiringOcr.length) return { kind: 'text', pagesRequiringOcr: [] };
  if (pagesRequiringOcr.length === pageTexts.length) return { kind: 'scanned', pagesRequiringOcr };
  return { kind: 'mixed', pagesRequiringOcr };
}

async function renderPagePng(page: { getViewport: (opts: { scale: number }) => { width: number; height: number }; render: (opts: Record<string, unknown>) => { promise: Promise<void> } }): Promise<Buffer> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, MAX_RENDER_EDGE / Math.max(base.width, base.height, 1));
  const viewport = page.getViewport({ scale: Math.max(scale, 1) });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const context = canvas.getContext('2d');
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  return canvas.toBuffer('image/png');
}

export async function extractPdfDocument(
  bytes: Uint8Array,
  options: { ocrTimeoutMs?: number; maxOcrPages?: number } = {},
): Promise<ExtractedDocument> {
  if (detectFileSignature(bytes) !== 'pdf') throw new Error('unreadable_pdf');
  const catalog = new TextDecoder('latin1').decode(bytes.slice(0, Math.min(bytes.length, 64_000)));
  if (/\/Encrypt\b/.test(catalog)) throw new Error('password_protected_pdf');

  let pdfjs: Awaited<ReturnType<typeof loadPdfJs>>;
  try {
    pdfjs = await loadPdfJs();
  } catch {
    throw new Error('unreadable_pdf');
  }

  let doc: {
    numPages: number;
    getPage: (n: number) => Promise<{
      getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
      getViewport: (opts: { scale: number }) => { width: number; height: number };
      render: (opts: Record<string, unknown>) => { promise: Promise<void> };
    }>;
  };
  try {
    doc = await pdfjs.getDocument({
      data: bytes,
      disableWorker: true,
      isEvalSupported: false,
      useSystemFonts: true,
    } as never).promise as typeof doc;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/password/i.test(message)) throw new Error('password_protected_pdf');
    throw new Error('corrupted_pdf');
  }

  if (!doc.numPages) throw new Error('empty_pdf');
  if (doc.numPages > MAX_PAGES) throw new Error('pdf_too_many_pages');

  const pageTexts: string[] = [];
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    pages.push(page);
    const content = await page.getTextContent();
    pageTexts.push(content.items.map((item) => String(item.str || '')).join(' ').replace(/\s+/g, ' ').trim());
  }

  const classified = classifyPages(pageTexts);
  const warnings: string[] = [];
  const confidences: number[] = [];
  const maxOcrPages = options.maxOcrPages ?? MAX_OCR_PAGES;
  let ocrUsed = false;
  let partial = false;

  if (classified.pagesRequiringOcr.length > maxOcrPages) {
    throw new Error('ocr_page_limit');
  }

  for (const pageNumber of classified.pagesRequiringOcr) {
    ocrUsed = true;
    try {
      const png = await renderPagePng(pages[pageNumber - 1]);
      const ocr = await recognizeImage(png, { timeoutMs: options.ocrTimeoutMs });
      if (ocr.timedOut) throw new Error('ocr_timeout');
      confidences.push(ocr.confidence);
      if (ocr.confidence < MIN_OCR_CONFIDENCE) warnings.push(`low_confidence_ocr_page_${pageNumber}`);
      if (letterCount(ocr.text) >= PAGE_TEXT_MIN) {
        pageTexts[pageNumber - 1] = ocr.text;
      } else {
        partial = true;
        warnings.push(`ocr_page_${pageNumber}_unreadable`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'ocr_timeout') throw new Error('ocr_timeout');
      partial = true;
      warnings.push(`ocr_page_${pageNumber}_failed`);
    }
  }

  const text = clip(pageTexts.filter(Boolean).join('\n\n'));
  if (text.length < 20 || readableLetterRatio(text) < 0.35) {
    throw new Error(classified.kind === 'empty' ? 'empty_pdf' : 'image_only_or_empty_pdf');
  }

  const confidence = confidences.length
    ? Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length)
    : null;
  const lowConfidence = confidence !== null && confidence < MIN_OCR_CONFIDENCE;
  if (lowConfidence) warnings.push('low_confidence_ocr');

  return {
    text,
    extraction: {
      method: classified.kind === 'text' ? 'pdf_text' : classified.kind === 'mixed' ? 'pdf_mixed' : 'pdf_ocr',
      ocrUsed,
      ocrEngine: ocrUsed ? OCR_ENGINE : null,
      languages: ocrUsed ? ['eng', 'tur'] : [],
      pageCount: doc.numPages,
      pagesRequiringOcr: classified.pagesRequiringOcr,
      pdfKind: classified.kind,
      confidence,
      warnings,
      status: partial ? 'partial' : lowConfidence ? 'low_confidence' : 'complete',
    },
  };
}

export async function extractStoredDocumentDetailed(
  bytes: ArrayBuffer,
  path: string,
  options: { ocrTimeoutMs?: number; maxOcrPages?: number } = {},
): Promise<ExtractedDocument> {
  if (bytes.byteLength > MAX_BYTES) throw new Error('document_too_large');
  const view = new Uint8Array(bytes);
  const ext = extensionOf(path);
  const signature = detectFileSignature(view);

  if (ext === 'pdf' && signature !== 'pdf') throw new Error('invalid_file_signature');
  if (ext === 'docx' && signature !== 'zip') throw new Error('invalid_file_signature');

  if (ext === 'txt' || ext === 'csv' || ext === 'json' || ext === '') {
    const text = clip(new TextDecoder('utf-8', { fatal: false }).decode(view));
    if (text.length < 20) throw new Error('unreadable_text');
    return {
      text,
      extraction: {
        method: 'plain',
        ocrUsed: false,
        ocrEngine: null,
        languages: [],
        pageCount: 1,
        pagesRequiringOcr: [],
        pdfKind: null,
        confidence: null,
        warnings: [],
        status: 'complete',
      },
    };
  }
  if (ext === 'docx') {
    return {
      text: await extractDocx(view),
      extraction: {
        method: 'docx',
        ocrUsed: false,
        ocrEngine: null,
        languages: [],
        pageCount: 1,
        pagesRequiringOcr: [],
        pdfKind: null,
        confidence: null,
        warnings: [],
        status: 'complete',
      },
    };
  }
  if (ext === 'pdf') return extractPdfDocument(view, options);
  throw new Error('unsupported_document');
}

export async function extractStoredDocument(bytes: ArrayBuffer, path: string): Promise<string> {
  return (await extractStoredDocumentDetailed(bytes, path)).text;
}

export function pathBelongsToOrganization(path: string, organizationId: string): boolean {
  if (!path || !organizationId) return false;
  const parts = path.split('/');
  return parts.length >= 2 && parts[0] === organizationId && !parts.includes('..') && !parts.includes('');
}
