/** Read CV and job files in the browser. Does not invent missing text. */

const MAX_BYTES = 10 * 1024 * 1024;

export function fileExtension(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function isSupportedDocument(file: File): boolean {
  const ext = fileExtension(file.name);
  return ext === 'pdf' || ext === 'docx' || ext === 'txt' || ext === 'csv' || ext === 'json';
}

export async function readDocumentText(file: File): Promise<string> {
  if (file.size > MAX_BYTES) {
    throw new Error('File is larger than 10 MB.');
  }
  const ext = fileExtension(file.name);
  if (ext === 'txt' || ext === 'csv' || ext === 'json' || file.type.startsWith('text/')) {
    const text = (await file.text()).trim();
    if (text.length < 20) throw new Error('This file does not contain enough text.');
    return text;
  }
  if (ext === 'docx') return readDocx(file);
  if (ext === 'pdf') return readPdf(file);
  throw new Error('Use a PDF, DOCX, or TXT file.');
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

async function readPdf(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  if (pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  if (doc.numPages > 20) {
    throw new Error('This PDF has more than 20 pages. Split the file or paste the text so nothing is left out.');
  }
  const pages: string[] = [];
  const limit = doc.numPages;
  for (let i = 1; i <= limit; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (line) pages.push(line);
  }
  const text = pages.join('\n\n').trim();
  if (text.length < 20) {
    throw new Error('This PDF has no selectable text. Export it as DOCX or paste the text.');
  }
  return text;
}
