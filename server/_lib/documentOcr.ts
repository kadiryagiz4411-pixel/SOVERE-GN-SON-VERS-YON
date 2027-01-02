/**
 * Server-side OCR for scanned PDF pages.
 * Uses Tesseract (Apache-2.0) with English and Turkish language data.
 * Documents are processed in memory and are not sent to an external OCR vendor.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const OCR_LANGUAGES = 'eng+tur';
export const OCR_ENGINE = 'tesseract.js';
export const MIN_OCR_CONFIDENCE = 60;
export const DEFAULT_OCR_TIMEOUT_MS = 25_000;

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

export async function recognizeImage(
  image: Buffer,
  options: { timeoutMs?: number } = {},
): Promise<OcrPageResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_OCR_TIMEOUT_MS;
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
    const recognized = await Promise.race([
      worker.recognize(image),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('ocr_timeout')), timeoutMs);
      }),
    ]);
    const text = String(recognized.data.text || '').replace(/\s+\n/g, '\n').trim();
    const confidence = Number(recognized.data.confidence);
    return {
      text,
      confidence: Number.isFinite(confidence) ? confidence : 0,
      timedOut: false,
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'ocr_timeout') {
      return { text: '', confidence: 0, timedOut: true };
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) await worker.terminate().catch(() => undefined);
    await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
