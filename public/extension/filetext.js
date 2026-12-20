/** Reads PDF, DOCX, TXT, and HTML files inside the side panel. */

function pullPdfStrings(text) {
  const parts = [];
  const literal = /\((?:\\\)|\\.|[^\\)]){2,}\)/g;
  let match;
  while ((match = literal.exec(text))) {
    const raw = match[0].slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '')
      .replace(/\\t/g, ' ')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\');
    if (/[A-Za-zÀ-ÿĞğÜüŞşİıÖöÇç]{3}/.test(raw)) parts.push(raw);
  }
  return parts.join(' ');
}

async function inflatePdfStream(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

function findAscii(bytes, needle, from) {
  const start = from || 0;
  outer: for (let i = start; i <= bytes.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (bytes[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

async function extractPdfText(buffer) {
  const bytes = new Uint8Array(buffer);
  const streamMark = [115, 116, 114, 101, 97, 109];
  const endMark = [101, 110, 100, 115, 116, 114, 101, 97, 109];
  const chunks = [];
  let cursor = 0;
  while (cursor < bytes.length) {
    const at = findAscii(bytes, streamMark, cursor);
    if (at < 0) break;
    let dataStart = at + streamMark.length;
    if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2;
    else if (bytes[dataStart] === 10 || bytes[dataStart] === 13) dataStart += 1;
    const end = findAscii(bytes, endMark, dataStart);
    if (end < 0) break;
    const slice = bytes.slice(dataStart, end);
    const head = new TextDecoder('latin1').decode(bytes.slice(Math.max(0, at - 180), at));
    let text = '';
    if (/FlateDecode/.test(head)) {
      try { text = await inflatePdfStream(slice); } catch { text = ''; }
    } else {
      text = new TextDecoder('latin1').decode(slice);
    }
    const pulled = pullPdfStrings(text);
    if (pulled) chunks.push(pulled);
    cursor = end + endMark.length;
  }
  const joined = chunks.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (joined.length < 40) {
    throw new Error('Could not read text from this PDF. Export it as TXT or use a text-based PDF.');
  }
  return joined.slice(0, 12000);
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser cannot unpack DOCX. Save the file as TXT or PDF.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder('utf-8').decode(buf);
}

async function extractDocxText(buffer) {
  const bytes = new Uint8Array(buffer);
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
      xml = method === 0 ? new TextDecoder('utf-8').decode(slice) : await inflateRaw(slice);
      break;
    }
    offset = dataStart + compSize;
  }
  if (!xml) throw new Error('Could not read text from this DOCX. Export it as TXT or PDF.');
  const text = xml
    .replace(/<w:p[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length < 20) throw new Error('That DOCX file has no readable text.');
  return text.slice(0, 12000);
}

function sanitizeUploadText(text) {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12000);
}

async function extractDroppedFile(file) {
  const name = String(file?.name || 'file');
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const type = String(file?.type || '');
  try {
    if (ext === 'txt' || type.startsWith('text/plain')) {
      const text = sanitizeUploadText(await file.text());
      if (text.length < 20) throw new Error('That text file is too short to analyze.');
      return text;
    }
    if (ext === 'html' || ext === 'htm' || type === 'text/html') {
      const raw = await file.text();
      const doc = new DOMParser().parseFromString(raw, 'text/html');
      doc.querySelectorAll('script, style, noscript').forEach((node) => node.remove());
      const text = sanitizeUploadText(String(doc.body?.innerText || '').replace(/[ \t]{2,}/g, ' '));
      if (text.length < 20) throw new Error('That HTML file has no readable text.');
      return text;
    }
    if (ext === 'docx' || type.includes('wordprocessingml')) {
      return extractDocxText(await file.arrayBuffer());
    }
    if (ext === 'pdf' || type === 'application/pdf') {
      return sanitizeUploadText(await extractPdfText(await file.arrayBuffer()));
    }
  } catch (err) {
    if (err instanceof Error && err.message) throw err;
    throw new Error('Could not read that file. Paste the text instead.');
  }
  throw new Error('Use a PDF, DOCX, TXT, or HTML file.');
}
