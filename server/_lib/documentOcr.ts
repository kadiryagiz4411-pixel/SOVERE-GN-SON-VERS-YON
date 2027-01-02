/**
 * Server-side OCR for scanned PDF pages.
 * Uses Tesseract (Apache-2.0) with English and Turkish language data.
 * Documents are processed in memory and are not sent to an external OCR vendor.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

export const OCR_LANGUAGES = 'eng+tur';
export const OCR_ENGINE = 'tesseract.js';
export const MIN_OCR_CONFIDENCE = 60;
export const DEFAULT_OCR_TIMEOUT_MS = 25_000;
const ROTATIONS = [0, 180, 90, 270];

export interface OcrPageResult {
  text: string;
  confidence: number;
  timedOut: boolean;
}

function tessdataPath(): string | undefined {
  const candidates = [
    join(process.cwd(), 'public', 'tessdata'),
    join(process.cwd(), 'server', '_lib', 'tessdata'),
  ];
  return candidates.find((dir) => existsSync(join(dir, 'eng.traineddata.gz')) && existsSync(join(dir, 'tur.traineddata.gz')));
}

function letterCount(text: string): number {
  return (text.match(/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]/g) || []).length;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => /[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]{3,}/.test(word)).length;
}

function ocrQuality(result: OcrPageResult): number {
  return result.confidence + wordCount(result.text) * 8 + Math.min(letterCount(result.text), 80) / 10;
}

function looksReadable(result: OcrPageResult): boolean {
  return result.confidence >= MIN_OCR_CONFIDENCE && wordCount(result.text) >= 3 && letterCount(result.text) >= 24;
}

function betterResult(current: OcrPageResult | null, next: OcrPageResult): boolean {
  if (!current) return true;
  return ocrQuality(next) > ocrQuality(current);
}

async function rotatePng(image: Buffer, degrees: number): Promise<Buffer> {
  if (!degrees) return image;
  const decoded = await loadImage(image);
  const swap = degrees % 180 !== 0;
  const canvas = createCanvas(swap ? decoded.height : decoded.width, swap ? decoded.width : decoded.height);
  const context = canvas.getContext('2d');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((degrees * Math.PI) / 180);
  context.drawImage(decoded, -decoded.width / 2, -decoded.height / 2);
  return canvas.toBuffer('image/png');
}

export async function recognizeImage(
  image: Buffer,
  options: { timeoutMs?: number } = {},
): Promise<OcrPageResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_OCR_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const cacheDir = await mkdtemp(join(tmpdir(), 'sovereign-ocr-'));
  const { createWorker } = await import('tesseract.js');
  let worker: { recognize: (input: Buffer) => Promise<{ data: { text?: string; confidence?: number } }>; terminate: () => Promise<unknown> } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const langPath = tessdataPath();
    worker = await createWorker(OCR_LANGUAGES, 1, {
      cachePath: cacheDir,
      gzip: true,
      ...(langPath ? { langPath } : {}),
    });
    let best: OcrPageResult | null = null;
    for (const degrees of ROTATIONS) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        if (!best) return { text: '', confidence: 0, timedOut: true };
        break;
      }
      const prepared = await rotatePng(image, degrees);
      try {
        const recognized = await Promise.race([
          worker.recognize(prepared),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('ocr_timeout')), remaining);
          }),
        ]);
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        const text = String(recognized.data.text || '').replace(/\s+\n/g, '\n').trim();
        const confidence = Number(recognized.data.confidence);
        const result = {
          text,
          confidence: Number.isFinite(confidence) ? confidence : 0,
          timedOut: false,
        };
        if (betterResult(best, result)) best = result;
        if (looksReadable(result)) break;
      } catch (err) {
        if (err instanceof Error && err.message === 'ocr_timeout') {
          if (!best) return { text: '', confidence: 0, timedOut: true };
          break;
        }
        throw err;
      }
    }
    return best || { text: '', confidence: 0, timedOut: false };
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) await worker.terminate().catch(() => undefined);
    await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
