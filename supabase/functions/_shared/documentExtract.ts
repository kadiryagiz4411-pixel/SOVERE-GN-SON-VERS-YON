/**
 * Extract text from a stored organization CV.
 * The caller supplies the file bytes. Request-supplied CV text is not used here.
 */

const MAX_CHARS = 12000;

function clip(text: string): string {
  return String(text || "")
    .split(String.fromCharCode(0)).join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_CHARS);
}

function extensionOf(path: string): string {
  const name = String(path || "").split("/").pop() || "";
  const parts = name.toLowerCase().split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

function decodePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "")
    .replace(/\\t/g, " ")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2 || clean.length % 2 !== 0) return "";
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  return new TextDecoder("latin1").decode(bytes);
}

function pullPdfStrings(text: string): string {
  const parts: string[] = [];
  const blocks = text.match(/BT[\s\S]*?ET/g) || [text];
  for (const block of blocks) {
    const literal = /\((?:\\\)|\\.|[^\\)])*\)\s*Tj|\[(?:[^\]]*)\]\s*TJ/g;
    let match: RegExpExecArray | null;
    while ((match = literal.exec(block))) {
      const token = match[0];
      const strings = token.match(/\((?:\\\)|\\.|[^\\)])*\)/g) || [];
      const hexes = token.match(/<([0-9A-Fa-f\s]+)>/g) || [];
      for (const item of strings) {
        const decoded = decodePdfLiteral(item.slice(1, -1)).trim();
        if (decoded) parts.push(decoded);
      }
      for (const item of hexes) {
        const decoded = decodePdfHex(item.slice(1, -1)).trim();
        if (decoded) parts.push(decoded);
      }
    }
    if (!parts.length) {
      const fallback = /\((?:\\\)|\\.|[^\\)]){2,}\)/g;
      let loose: RegExpExecArray | null;
      while ((loose = fallback.exec(block))) {
        const decoded = decodePdfLiteral(loose[0].slice(1, -1));
        if (/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]{3}/.test(decoded)) parts.push(decoded);
      }
    }
  }
  return parts.join(" ");
}

function findAscii(bytes: Uint8Array, needle: number[], from: number): number {
  outer: for (let i = from; i <= bytes.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (bytes[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function inflate(bytes: Uint8Array, format: "deflate" | "deflate-raw"): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

function readableLetterRatio(text: string): number {
  const letters = (text.match(/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]/g) || []).length;
  return text.length ? letters / text.length : 0;
}

function assertReadablePdfText(text: string): string {
  const clipped = clip(text);
  if (clipped.length < 40) throw new Error("image_only_or_empty_pdf");
  if (readableLetterRatio(clipped) < 0.45) throw new Error("unreadable_pdf");
  return clipped;
}

async function loadPdfJs(): Promise<{ getDocument: (src: Record<string, unknown>) => { promise: Promise<{
  numPages: number;
  getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }>;
}> } }> {
  try {
    return await import("pdfjs-dist/legacy/build/pdf.mjs") as never;
  } catch {
    return await import("npm:pdfjs-dist@6.5.438/legacy/build/pdf.mjs") as never;
  }
}

function letterCount(text: string): number {
  return (text.match(/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]/g) || []).length;
}

async function extractPdfWithPdfJs(bytes: Uint8Array): Promise<string> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({
    data: bytes,
    disableWorker: true,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  if (!doc.numPages) throw new Error("empty_pdf");
  if (doc.numPages > 20) throw new Error("pdf_too_many_pages");
  const pages: string[] = [];
  let pagesNeedingOcr = 0;
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items.map((item) => String(item.str || "")).join(" ").replace(/\s+/g, " ").trim();
    if (letterCount(line) < 24) pagesNeedingOcr += 1;
    if (line) pages.push(line);
  }
  if (pagesNeedingOcr > 0) throw new Error("ocr_required");
  return assertReadablePdfText(pages.join("\n"));
}

async function extractPdf(bytes: Uint8Array): Promise<string> {
  const header = new TextDecoder("latin1").decode(bytes.slice(0, Math.min(bytes.length, 2048)));
  if (!header.startsWith("%PDF")) throw new Error("unreadable_pdf");
  const catalog = new TextDecoder("latin1").decode(bytes);
  if (/\/Encrypt\b/.test(catalog)) throw new Error("password_protected_pdf");
  try {
    return await extractPdfWithPdfJs(bytes);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/password/i.test(message) || message === "pdf_too_many_pages" || message === "ocr_required" || message === "empty_pdf") {
      throw new Error(/password/i.test(message) ? "password_protected_pdf" : message);
    }
  }
  const chunks: string[] = [];
  let cursor = 0;
  const streamMark = [115, 116, 114, 101, 97, 109];
  const endMark = [101, 110, 100, 115, 116, 114, 101, 97, 109];
  while (cursor < bytes.length) {
    const at = findAscii(bytes, streamMark, cursor);
    if (at < 0) break;
    let dataStart = at + streamMark.length;
    if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2;
    else if (bytes[dataStart] === 10 || bytes[dataStart] === 13) dataStart += 1;
    const end = findAscii(bytes, endMark, dataStart);
    if (end < 0) break;
    const slice = bytes.slice(dataStart, end);
    const head = new TextDecoder("latin1").decode(bytes.slice(Math.max(0, at - 180), at));
    let text = "";
    if (/FlateDecode/.test(head)) {
      try { text = await inflate(slice, "deflate"); } catch { text = ""; }
    } else {
      text = new TextDecoder("latin1").decode(slice);
    }
    const pulled = pullPdfStrings(text);
    if (pulled) chunks.push(pulled);
    cursor = end + endMark.length;
  }
  const joined = clip(chunks.join("\n"));
  if (joined.length < 40) throw new Error(chunks.length ? "unreadable_pdf" : "image_only_or_empty_pdf");
  return assertReadablePdfText(joined);
}

async function extractDocx(bytes: Uint8Array): Promise<string> {
  let xml = "";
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
    const name = new TextDecoder("utf-8").decode(bytes.slice(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    if (!compSize || dataStart + compSize > bytes.length) {
      offset = Math.max(dataStart, offset + 4);
      continue;
    }
    if (name === "word/document.xml") {
      const slice = bytes.slice(dataStart, dataStart + compSize);
      xml = method === 0 ? new TextDecoder("utf-8").decode(slice) : await inflate(slice, "deflate-raw");
      break;
    }
    offset = dataStart + compSize;
  }
  if (!xml) throw new Error("unreadable_docx");
  const text = clip(xml
    .replace(/<w:p[^>]*>/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]{2,}/g, " "));
  if (text.length < 20) throw new Error("unreadable_docx");
  return text;
}

export function normalizeDocumentText(text: string): string {
  return String(text || "").replace(/\s+/g, " ").trim();
}

export function requestTextMatchesDocument(requestText: string, documentText: string): boolean {
  const request = normalizeDocumentText(requestText);
  const document = normalizeDocumentText(documentText);
  if (!request) return true;
  if (!document) return false;
  if (request === document) return true;
  const shorter = request.length <= document.length ? request : document;
  const longer = request.length <= document.length ? document : request;
  return shorter.length >= 40 && longer.includes(shorter.slice(0, Math.min(shorter.length, 400)));
}

export async function extractStoredDocument(bytes: ArrayBuffer, path: string): Promise<string> {
  if (bytes.byteLength > 10 * 1024 * 1024) throw new Error("document_too_large");
  const view = new Uint8Array(bytes);
  const ext = extensionOf(path);
  if (ext === "txt" || ext === "csv" || ext === "json" || ext === "") {
    const text = clip(new TextDecoder("utf-8", { fatal: false }).decode(view));
    if (text.length < 20) throw new Error("unreadable_text");
    return text;
  }
  if (ext === "html" || ext === "htm") {
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(view);
    const text = clip(raw.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));
    if (text.length < 20) throw new Error("unreadable_html");
    return text;
  }
  if (ext === "docx") return extractDocx(view);
  if (ext === "pdf") {
    if (view.length < 4 || view[0] !== 0x25 || view[1] !== 0x50 || view[2] !== 0x44 || view[3] !== 0x46) {
      throw new Error("invalid_file_signature");
    }
    return extractPdf(view);
  }
  if (ext === "docx" && (view.length < 2 || view[0] !== 0x50 || view[1] !== 0x4b)) {
    throw new Error("invalid_file_signature");
  }
  throw new Error("unsupported_document");
}

export function pathBelongsToOrganization(path: string, organizationId: string): boolean {
  if (!path || !organizationId) return false;
  const parts = path.split("/");
  return parts.length >= 2 && parts[0] === organizationId && !parts.includes("..") && !parts.includes("");
}
