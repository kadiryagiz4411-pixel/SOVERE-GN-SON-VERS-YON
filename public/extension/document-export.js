/**
 * Real PDF and DOCX writers for text generated in the extension.
 * PDF export embeds Noto Sans so Turkish and other European characters stay intact.
 */
(function (root) {
  let fontBytesPromise = null;

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc ^= bytes[i];
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function u16(value) {
    return [value & 255, (value >>> 8) & 255];
  }

  function u32(value) {
    return [value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255];
  }

  function concat(parts) {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  function encode(text) {
    return new TextEncoder().encode(String(text || ''));
  }

  function viewOf(bytes) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  function readTables(bytes) {
    const view = viewOf(bytes);
    const count = view.getUint16(4);
    const tables = {};
    for (let i = 0; i < count; i += 1) {
      const entry = 12 + i * 16;
      const tag = String.fromCharCode(bytes[entry], bytes[entry + 1], bytes[entry + 2], bytes[entry + 3]);
      tables[tag] = { offset: view.getUint32(entry + 8), length: view.getUint32(entry + 12) };
    }
    return tables;
  }

  function parseCmap(bytes, tables) {
    const table = tables.cmap;
    if (!table) throw new Error('Unicode font is missing a character map.');
    const view = viewOf(bytes);
    const base = table.offset;
    const count = view.getUint16(base + 2);
    let chosen = 0;
    let chosenScore = -1;
    for (let i = 0; i < count; i += 1) {
      const rec = base + 4 + i * 8;
      const platform = view.getUint16(rec);
      const encoding = view.getUint16(rec + 2);
      const offset = view.getUint32(rec + 4);
      const format = view.getUint16(base + offset);
      let score = -1;
      if (platform === 3 && encoding === 10 && format === 12) score = 4;
      else if (platform === 0 && format === 12) score = 3;
      else if (platform === 3 && encoding === 1 && format === 4) score = 2;
      else if (platform === 0 && format === 4) score = 1;
      if (score > chosenScore) {
        chosenScore = score;
        chosen = base + offset;
      }
    }
    if (chosenScore < 0) throw new Error('Unicode font has no usable character map.');
    const format = view.getUint16(chosen);
    const map = new Map();
    if (format === 12) {
      const groups = view.getUint32(chosen + 12);
      for (let i = 0; i < groups; i += 1) {
        const group = chosen + 16 + i * 12;
        const start = view.getUint32(group);
        const end = view.getUint32(group + 4);
        const glyph = view.getUint32(group + 8);
        for (let code = start; code <= end; code += 1) map.set(code, glyph + (code - start));
      }
    } else {
      const segCount = view.getUint16(chosen + 6) / 2;
      const endCodes = chosen + 14;
      const startCodes = endCodes + segCount * 2 + 2;
      const deltas = startCodes + segCount * 2;
      const rangeOffsets = deltas + segCount * 2;
      for (let i = 0; i < segCount; i += 1) {
        const end = view.getUint16(endCodes + i * 2);
        const start = view.getUint16(startCodes + i * 2);
        const delta = view.getInt16(deltas + i * 2);
        const rangeOffset = view.getUint16(rangeOffsets + i * 2);
        for (let code = start; code <= end; code += 1) {
          let glyph = 0;
          if (rangeOffset === 0) glyph = (code + delta) & 0xffff;
          else {
            const glyphOffset = rangeOffsets + i * 2 + rangeOffset + (code - start) * 2;
            const raw = view.getUint16(glyphOffset);
            glyph = raw === 0 ? 0 : (raw + delta) & 0xffff;
          }
          if (glyph) map.set(code, glyph);
        }
      }
    }
    return map;
  }

  function parseFont(bytes) {
    const tables = readTables(bytes);
    const view = viewOf(bytes);
    const head = tables.head?.offset;
    const hhea = tables.hhea?.offset;
    const hmtx = tables.hmtx?.offset;
    const maxp = tables.maxp?.offset;
    if (head == null || hhea == null || hmtx == null || maxp == null) {
      throw new Error('Unicode font is missing required tables.');
    }
    const unitsPerEm = view.getUint16(head + 18) || 1000;
    const glyphCount = view.getUint16(maxp + 4);
    const metricCount = view.getUint16(hhea + 34);
    const advances = new Array(glyphCount);
    let lastAdvance = 500;
    for (let i = 0; i < glyphCount; i += 1) {
      if (i < metricCount) lastAdvance = view.getUint16(hmtx + i * 4);
      advances[i] = lastAdvance;
    }
    return {
      bytes,
      cmap: parseCmap(bytes, tables),
      unitsPerEm,
      advances,
      ascent: Math.round((view.getInt16(hhea + 4) * 1000) / unitsPerEm),
      descent: Math.round((view.getInt16(hhea + 6) * 1000) / unitsPerEm),
      bbox: [
        Math.round((view.getInt16(head + 36) * 1000) / unitsPerEm),
        Math.round((view.getInt16(head + 38) * 1000) / unitsPerEm),
        Math.round((view.getInt16(head + 40) * 1000) / unitsPerEm),
        Math.round((view.getInt16(head + 42) * 1000) / unitsPerEm),
      ],
    };
  }

  function glyphFor(font, code) {
    return font.cmap.get(code) || 0;
  }

  function encodeText(font, text) {
    const glyphs = [];
    const missing = [];
    for (const char of String(text || '')) {
      const code = char.codePointAt(0);
      if (code === 9) {
        glyphs.push(glyphFor(font, 32) || 0);
        continue;
      }
      const glyph = glyphFor(font, code);
      if (!glyph && code !== 32) {
        missing.push(code);
        const marker = `[U+${code.toString(16).toUpperCase()}]`;
        for (const mark of marker) glyphs.push(glyphFor(font, mark.codePointAt(0)) || 0);
        continue;
      }
      glyphs.push(glyph);
    }
    return { glyphs, missing };
  }

  function hexGlyphs(glyphs) {
    return glyphs.map((glyph) => glyph.toString(16).padStart(4, '0')).join('');
  }

  function measure(font, text, size) {
    const encoded = encodeText(font, text);
    let width = 0;
    for (const glyph of encoded.glyphs) width += ((font.advances[glyph] || 0) * size) / font.unitsPerEm;
    return width;
  }

  function wrapLines(font, text, size, maxWidth) {
    const lines = [];
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      if (!raw.trim()) {
        lines.push('');
        continue;
      }
      const words = raw.split(/(\s+)/).filter((part) => part.length);
      let current = '';
      for (const word of words) {
        const next = current + word;
        if (measure(font, next, size) <= maxWidth || !current.trim()) {
          if (measure(font, next, size) <= maxWidth) {
            current = next;
            continue;
          }
          let chunk = '';
          for (const char of word) {
            if (measure(font, chunk + char, size) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = char;
            } else chunk += char;
          }
          current = chunk;
          continue;
        }
        lines.push(current.trimEnd());
        current = word.trimStart();
      }
      lines.push(current.trimEnd());
    }
    return lines;
  }

  async function loadBundledFont() {
    if (fontBytesPromise) return fontBytesPromise;
    fontBytesPromise = (async () => {
      if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
        const response = await fetch(chrome.runtime.getURL('fonts/NotoSans-Regular.ttf'));
        if (!response.ok) throw new Error('Unicode font could not be loaded.');
        return new Uint8Array(await response.arrayBuffer());
      }
      throw new Error('Unicode font bytes were not provided.');
    })();
    return fontBytesPromise;
  }

  function toUnicodeMap(font, used) {
    const pairs = [];
    for (const [code, glyph] of font.cmap.entries()) {
      if (!used.has(glyph)) continue;
      const hex = code <= 0xffff
        ? code.toString(16).padStart(4, '0')
        : (() => {
          const value = code - 0x10000;
          const high = 0xd800 + (value >> 10);
          const low = 0xdc00 + (value & 0x3ff);
          return high.toString(16).padStart(4, '0') + low.toString(16).padStart(4, '0');
        })();
      pairs.push(`<${glyph.toString(16).padStart(4, '0')}> <${hex}>`);
    }
    const chunks = [];
    for (let i = 0; i < pairs.length; i += 100) {
      const slice = pairs.slice(i, i + 100);
      chunks.push(`${slice.length} beginbfchar\n${slice.join('\n')}\nendbfchar`);
    }
    return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${chunks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  }

  async function buildPdf(text, options) {
    const font = parseFont(options?.fontBytes || await loadBundledFont());
    const watermark = options?.watermark !== false;
    const size = 11;
    const lineHeight = 15;
    const left = 50;
    const top = 750;
    const bottom = 52;
    const maxWidth = 512;
    const lines = wrapLines(font, text, size, maxWidth);
    if (watermark) lines.push('', 'Sovereign');
    if (!lines.length) lines.push('');
    const pages = [];
    let current = [];
    let y = top;
    for (const line of lines) {
      if (y < bottom) {
        pages.push(current);
        current = [];
        y = top;
      }
      current.push(line);
      y -= lineHeight;
    }
    if (current.length) pages.push(current);

    const used = new Set([0]);
    const pageStreams = pages.map((pageLines) => {
      const commands = ['BT', `/F1 ${size} Tf`, `${left} ${top} Td`, `${lineHeight} TL`];
      pageLines.forEach((line, index) => {
        const encoded = encodeText(font, line);
        encoded.glyphs.forEach((glyph) => used.add(glyph));
        commands.push(`${index ? 'T* ' : ''}<${hexGlyphs(encoded.glyphs)}> Tj`);
      });
      commands.push('ET');
      return encode(commands.join('\n'));
    });

    const pageCount = pages.length;
    const pageIds = pages.map((_, index) => 3 + index * 2);
    const fontId = 3 + pageCount * 2;
    const cidId = fontId + 1;
    const descriptorId = fontId + 2;
    const fileId = fontId + 3;
    const toUnicodeId = fontId + 4;
    const widths = [...used].sort((a, b) => a - b).map((glyph) => {
      const width = Math.round(((font.advances[glyph] || 0) * 1000) / font.unitsPerEm);
      return `${glyph} [${width}]`;
    }).join(' ');

    const objects = [];
    objects[1] = encode('<< /Type /Catalog /Pages 2 0 R >>');
    objects[2] = encode(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`);
    pages.forEach((_, index) => {
      const pageId = pageIds[index];
      const contentId = pageId + 1;
      objects[pageId] = encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`);
      objects[contentId] = concat([
        encode(`<< /Length ${pageStreams[index].length} >>\nstream\n`),
        pageStreams[index],
        encode('\nendstream'),
      ]);
    });
    objects[fontId] = encode(`<< /Type /Font /Subtype /Type0 /BaseFont /NotoSans /Encoding /Identity-H /DescendantFonts [${cidId} 0 R] /ToUnicode ${toUnicodeId} 0 R >>`);
    objects[cidId] = encode(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /DW 500 /W [${widths}] /CIDToGIDMap /Identity >>`);
    objects[descriptorId] = encode(`<< /Type /FontDescriptor /FontName /NotoSans /Flags 32 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.ascent} /StemV 80 /FontFile2 ${fileId} 0 R >>`);
    objects[fileId] = concat([
      encode(`<< /Length ${font.bytes.length} /Length1 ${font.bytes.length} >>\nstream\n`),
      font.bytes,
      encode('\nendstream'),
    ]);
    const cmap = encode(toUnicodeMap(font, used));
    objects[toUnicodeId] = concat([
      encode(`<< /Length ${cmap.length} >>\nstream\n`),
      cmap,
      encode('\nendstream'),
    ]);

    const parts = [encode('%PDF-1.4\n')];
    const offsets = [0];
    let position = parts[0].length;
    for (let id = 1; id < objects.length; id += 1) {
      offsets[id] = position;
      const chunk = concat([encode(`${id} 0 obj\n`), objects[id], encode('\nendobj\n')]);
      parts.push(chunk);
      position += chunk.length;
    }
    const xrefAt = position;
    let xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < objects.length; id += 1) xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    xref += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
    parts.push(encode(xref));
    return concat(parts);
  }

  function zipStore(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const file of files) {
      const name = encode(file.name);
      const data = file.data;
      const crc = crc32(data);
      const local = concat([
        Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        Uint8Array.from(u32(crc)),
        Uint8Array.from(u32(data.length)),
        Uint8Array.from(u32(data.length)),
        Uint8Array.from(u16(name.length)),
        Uint8Array.from(u16(0)),
        name,
        data,
      ]);
      const central = concat([
        Uint8Array.from([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
        Uint8Array.from(u32(crc)),
        Uint8Array.from(u32(data.length)),
        Uint8Array.from(u32(data.length)),
        Uint8Array.from(u16(name.length)),
        Uint8Array.from(u16(0)),
        Uint8Array.from(u16(0)),
        Uint8Array.from(u16(0)),
        Uint8Array.from(u16(0)),
        Uint8Array.from(u32(0)),
        Uint8Array.from(u32(offset)),
        name,
      ]);
      locals.push(local);
      centrals.push(central);
      offset += local.length;
    }
    const centralDir = concat(centrals);
    const end = concat([
      Uint8Array.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]),
      Uint8Array.from(u16(files.length)),
      Uint8Array.from(u16(files.length)),
      Uint8Array.from(u32(centralDir.length)),
      Uint8Array.from(u32(offset)),
      Uint8Array.from(u16(0)),
    ]);
    return concat([...locals, centralDir, end]);
  }

  function xmlEscape(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function buildDocx(text, options) {
    const watermark = options?.watermark !== false;
    const paragraphs = String(text || '').replace(/\r/g, '').split('\n').map((line) => (
      `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`
    ));
    if (watermark) paragraphs.push('<w:p><w:r><w:t>Sovereign</w:t></w:r></w:p>');
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join('')}<w:sectPr/></w:body></w:document>`;
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
    const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    return zipStore([
      { name: '[Content_Types].xml', data: encode(contentTypes) },
      { name: '_rels/.rels', data: encode(rels) },
      { name: 'word/document.xml', data: encode(documentXml) },
      { name: 'word/_rels/document.xml.rels', data: encode(documentRels) },
    ]);
  }

  function downloadBytes(bytes, filename, mime) {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const api = { buildPdf, buildDocx, downloadBytes, loadBundledFont };
  root.SovereignDocumentExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
