import jsPDFImport from 'jspdf';
import type { jsPDF as JsPdfDocument } from 'jspdf';
import { parseDocumentSections, type DocumentSection } from '@/lib/documentParse';

const JsPdfCtor = (typeof jsPDFImport === 'function'
  ? jsPDFImport
  : (jsPDFImport as unknown as { jsPDF: new () => JsPdfDocument }).jsPDF) as new () => JsPdfDocument;

interface ExportOptions {
  fileName?: string;
  photoDataUrl?: string | null;
  fullName?: string;
  isPaid?: boolean;
  type?: 'cv' | 'proposal';
  email?: string;
  phone?: string;
  location?: string;
}

const GOLD = { r: 245, g: 158, b: 11 };
const DARK = { r: 11, g: 15, b: 23 };
const CHARCOAL = { r: 15, g: 23, b: 42 };
const WHITE = { r: 248, g: 250, b: 252 };
const GRAY = { r: 148, g: 163, b: 184 };
const BODY = { r: 226, g: 232, b: 240 };
const MARGIN = 18;
const INK = { r: 17, g: 17, b: 17 };
let paperExport = false;
const FONT_DISPLAY = 'NotoSans';
const FONT_LABEL = 'NotoSans';
let fontCache: { regular: string; bold: string } | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function loadUnicodeFonts(): Promise<{ regular: string; bold: string }> {
  if (fontCache) return fontCache;
  const [regular, bold] = await Promise.all([
    fetch('/fonts/NotoSans-Regular.ttf').then((response) => {
      if (!response.ok) throw new Error('PDF font unavailable');
      return response.arrayBuffer();
    }),
    fetch('/fonts/NotoSans-Bold.ttf').then((response) => {
      if (!response.ok) throw new Error('PDF font unavailable');
      return response.arrayBuffer();
    }),
  ]);
  fontCache = {
    regular: bytesToBase64(new Uint8Array(regular)),
    bold: bytesToBase64(new Uint8Array(bold)),
  };
  return fontCache;
}

async function registerUnicodeFonts(doc: JsPdfDocument): Promise<void> {
  const fonts = await loadUnicodeFonts();
  doc.addFileToVFS('NotoSans-Regular.ttf', fonts.regular);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.addFileToVFS('NotoSans-Bold.ttf', fonts.bold);
  doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
}

function setDisplayFont(doc: JsPdfDocument, style: 'normal' | 'bold' | 'italic' = 'normal') {
  doc.setFont(FONT_DISPLAY, style === 'italic' ? 'normal' : style);
}

function setLabelFont(doc: JsPdfDocument, style: 'normal' | 'bold' = 'bold') {
  doc.setFont(FONT_LABEL, style);
}

// ========== PDF EXPORT ==========

function drawBrandWatermark(doc: JsPdfDocument) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const pdf = doc as JsPdfDocument & {
    GState?: new (opts: { opacity: number }) => unknown;
    saveGraphicsState?: () => void;
    restoreGraphicsState?: () => void;
    setGState?: (state: unknown) => void;
  };
  const paint = (opacity: number) => {
    setDisplayFont(doc, 'bold');
    doc.setFontSize(42);
    doc.setTextColor(GOLD.r, GOLD.g, GOLD.b);
    try {
      doc.text('SOVEREIGN', pw / 2, ph / 2, { align: 'center', angle: 32 });
    } catch {
      doc.text('SOVEREIGN', 36, ph / 2);
    }
    setLabelFont(doc, 'bold');
    doc.setFontSize(64);
    doc.text('S', pw - 22, ph - 18);
    return opacity;
  };
  try {
    if (pdf.GState && pdf.setGState && pdf.saveGraphicsState && pdf.restoreGraphicsState) {
      pdf.saveGraphicsState();
      pdf.setGState(new pdf.GState({ opacity: 0.09 }));
      paint(0.09);
      pdf.restoreGraphicsState();
      return;
    }
  } catch {
    /* fall through to solid brand mark */
  }
  doc.setTextColor(58, 42, 14);
  setDisplayFont(doc, 'bold');
  doc.setFontSize(28);
  try {
    doc.text('SOVEREIGN', pw / 2, ph / 2, { align: 'center', angle: 32 });
  } catch {
    doc.text('SOVEREIGN', 36, ph / 2);
  }
  setLabelFont(doc, 'bold');
  doc.setFontSize(18);
  doc.setTextColor(GOLD.r, GOLD.g, GOLD.b);
  doc.text('S', pw - 16, ph - 18);
}

function drawDarkBackground(doc: JsPdfDocument) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  if (paperExport) {
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pw, ph, 'F');
    doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
    doc.rect(0, 0, pw, 2.2, 'F');
    return;
  }
  doc.setFillColor(DARK.r, DARK.g, DARK.b);
  doc.rect(0, 0, pw, ph, 'F');
  doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
  doc.rect(0, 0, 2.2, ph, 'F');
  doc.rect(pw - 2.2, 0, 2.2, ph, 'F');
  drawBrandWatermark(doc);
}

function drawCVHeader(doc: JsPdfDocument, opts: ExportOptions): number {
  const pw = doc.internal.pageSize.getWidth();
  const headerH = 48;

  if (!paperExport) {
  // Dark header area with slightly lighter shade
  doc.setFillColor(CHARCOAL.r, CHARCOAL.g, CHARCOAL.b);
  doc.rect(3, 1.5, pw - 6, headerH, 'F');
  }

  // Gold separator under header
  doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
  doc.rect(3, headerH + 1.5, pw - 6, 1, 'F');

  // LEFT SIDE: Name and contact info
  const leftX = MARGIN;
  let nameY = 14;

  // Name
  const displayName = opts.fullName || '';
  if (displayName) {
    setDisplayFont(doc, 'bold');
    doc.setFontSize(20);
    doc.setTextColor(paperExport ? INK.r : WHITE.r, paperExport ? INK.g : WHITE.g, paperExport ? INK.b : WHITE.b);
    doc.text(displayName.toUpperCase(), leftX, nameY);
    nameY += 7;
  }

  // Contact info line
  const contactParts: string[] = [];
  if (opts.email) contactParts.push(opts.email);
  if (opts.phone) contactParts.push(opts.phone);
  if (opts.location) contactParts.push(opts.location);
  
  if (contactParts.length > 0) {
    setDisplayFont(doc, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(GRAY.r, GRAY.g, GRAY.b);
    doc.text(contactParts.join('  |  '), leftX, nameY);
    nameY += 6;
  }

  // Brand label
  setLabelFont(doc, 'bold');
  doc.setFontSize(7);
  doc.setTextColor(GOLD.r, GOLD.g, GOLD.b);
  const brandText = opts.type === 'proposal' ? 'SOVEREIGN · PROPOSAL' : 'SOVEREIGN · CV';
  doc.text(brandText, leftX, nameY);
  nameY += 5;

  // Date
  doc.setFontSize(6.5);
  doc.setTextColor(GRAY.r, GRAY.g, GRAY.b);
  doc.text(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), leftX, nameY);

  // RIGHT SIDE: Photo
  if (opts.photoDataUrl) {
    try {
      const photoSize = 28;
      const photoX = pw - 15 - photoSize;
      const photoY = 6;
      // Gold border frame
      doc.setDrawColor(GOLD.r, GOLD.g, GOLD.b);
      doc.setLineWidth(1);
      doc.rect(photoX - 1, photoY - 1, photoSize + 2, photoSize + 2);
      doc.addImage(opts.photoDataUrl, 'JPEG', photoX, photoY, photoSize, photoSize);
    } catch {
      // Photo failed, skip
    }
  }

  return headerH + 6;
}

function drawPageFooter(doc: JsPdfDocument, showWatermark: boolean, pageNum: number) {
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();

  // Gold line above footer
  doc.setDrawColor(GOLD.r, GOLD.g, GOLD.b);
  doc.setLineWidth(0.3);
  doc.line(15, ph - 14, pw - 15, ph - 14);

  // Page number
  setDisplayFont(doc, 'normal');
  doc.setFontSize(7);
  doc.setTextColor(GRAY.r, GRAY.g, GRAY.b);
  doc.text(`${pageNum}`, pw / 2, ph - 8, { align: 'center' });

  // Watermark for free users (when they've used their 3 free premium downloads)
  if (showWatermark) {
    doc.setFontSize(6.5);
    doc.setTextColor(GRAY.r, GRAY.g, GRAY.b);
    doc.text('Generated by Sovereign · sovereignapp.pro', 15, ph - 8);
  }

  // Gold S brand mark
  doc.setTextColor(GOLD.r, GOLD.g, GOLD.b);
  doc.setFontSize(8);
  setLabelFont(doc, 'bold');
  doc.text('S', pw - 15, ph - 8);
}

function renderSectionTitle(doc: JsPdfDocument, title: string, y: number, margin: number): number {
  setLabelFont(doc, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(GOLD.r, GOLD.g, GOLD.b);
  doc.text(title.toUpperCase(), margin, y);
  y += 2;
  doc.setDrawColor(GOLD.r, GOLD.g, GOLD.b);
  doc.setLineWidth(0.35);
  doc.line(margin, y, margin + 42, y);
  y += 6;
  return y;
}

function renderContentLines(
  doc: JsPdfDocument,
  lines: string[],
  startY: number,
  margin: number,
  maxWidth: number,
  showWatermark: boolean,
  pageNum: { value: number }
): number {
  let y = startY;
  const pw = doc.internal.pageSize.getWidth();

  for (const line of lines) {
    if (!line.trim()) {
      y += 3;
      continue;
    }

    const isBullet = line.trim().startsWith('-') || line.trim().startsWith('•');
    const text = isBullet ? line.trim().replace(/^[-•]\s*/, '') : line.trim();
    const indent = isBullet ? margin + 6 : margin;

    if (isBullet) {
      doc.setFillColor(GOLD.r, GOLD.g, GOLD.b);
      doc.circle(margin + 2, y - 1, 0.7, 'F');
    }

    setDisplayFont(doc, 'normal');
    doc.setFontSize(10);
    doc.setTextColor(
      paperExport ? INK.r : BODY.r,
      paperExport ? INK.g : BODY.g,
      paperExport ? INK.b : BODY.b,
    );

    const wrapped = doc.splitTextToSize(text, maxWidth - (isBullet ? 8 : 0));
    for (const wLine of wrapped) {
      if (y > 272) {
        drawPageFooter(doc, showWatermark, pageNum.value);
        doc.addPage();
        pageNum.value++;
        drawDarkBackground(doc);
        y = 18;
        setDisplayFont(doc, 'normal');
        doc.setFontSize(10);
        doc.setTextColor(
          paperExport ? INK.r : BODY.r,
          paperExport ? INK.g : BODY.g,
          paperExport ? INK.b : BODY.b,
        );
      }
      doc.text(wLine, indent, y);
      y += 4.8;
    }
    y += 1;
  }

  return y;
}

function sectionLines(section: DocumentSection): string[] {
  return [
    ...section.paragraphs,
    ...section.bullets.map((item) => `• ${item}`),
  ];
}

export async function exportCVAsPDF(cvText: string, fileName = 'cv', options?: Partial<ExportOptions>) {
  const opts: ExportOptions = { ...options, fileName, type: 'cv', isPaid: true };
  const doc = new JsPdfCtor();
  await registerUnicodeFonts(doc);
  paperExport = true;
  const sections = parseDocumentSections(cvText);
  const pw = doc.internal.pageSize.getWidth();
  const margin = MARGIN;
  const maxWidth = pw - margin * 2;
  const pageNum = { value: 1 };
  const showWatermark = !opts.isPaid;

  drawDarkBackground(doc);
  let y = drawCVHeader(doc, opts);
  y += 4;

  for (const section of sections) {
    if (y > 248) {
      drawPageFooter(doc, showWatermark, pageNum.value);
      doc.addPage();
      pageNum.value++;
      drawDarkBackground(doc);
      y = 18;
    }

    if (section.title) {
      y = renderSectionTitle(doc, section.title, y, margin);
    }

    y = renderContentLines(doc, sectionLines(section), y, margin, maxWidth, showWatermark, pageNum);
    y += 5;
  }

  drawPageFooter(doc, false, pageNum.value);
  paperExport = false;
  doc.save(`${opts.fileName}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export async function exportProposalAsPDF(proposalText: string, fileName = 'proposal', options?: Partial<ExportOptions>) {
  const opts: ExportOptions = { fileName, type: 'proposal', isPaid: false, ...options };
  const doc = new JsPdfCtor();
  await registerUnicodeFonts(doc);
  paperExport = false;
  const sections = parseDocumentSections(proposalText);
  const pw = doc.internal.pageSize.getWidth();
  const margin = MARGIN;
  const maxWidth = pw - margin * 2;
  const pageNum = { value: 1 };
  const showWatermark = !opts.isPaid;

  drawDarkBackground(doc);
  let y = drawCVHeader(doc, opts);
  y += 4;

  for (const section of sections) {
    if (y > 248) {
      drawPageFooter(doc, showWatermark, pageNum.value);
      doc.addPage();
      pageNum.value++;
      drawDarkBackground(doc);
      y = 18;
    }
    if (section.title) y = renderSectionTitle(doc, section.title, y, margin);
    y = renderContentLines(doc, sectionLines(section), y, margin, maxWidth, showWatermark, pageNum);
    y += 5;
  }

  drawPageFooter(doc, showWatermark, pageNum.value);
  doc.save(`${opts.fileName}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ========== DOCX EXPORTS ==========

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildDocxParagraphs(sections: DocumentSection[], paper = false): string {
  let xml = '';
  const font = 'Times New Roman';
  const fill = paper ? 'FFFFFF' : '0B0F17';
  const headingFill = paper ? 'FFFFFF' : '0F172A';
  const body = paper ? '111111' : 'E2E8F0';

  for (const section of sections) {
    if (section.title) {
      xml += `<w:p>
        <w:pPr>
          <w:pStyle w:val="Heading2"/>
          <w:spacing w:before="240" w:after="80"/>
          <w:shd w:val="clear" w:color="auto" w:fill="${headingFill}"/>
          <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="F59E0B"/></w:pBdr>
        </w:pPr>
        <w:r><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="${paper ? 'B45309' : 'F59E0B'}"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${escapeXml(section.title.toUpperCase())}</w:t></w:r>
      </w:p>`;
    }

    for (const paragraph of section.paragraphs) {
      xml += `<w:p>
        <w:pPr>
          <w:spacing w:after="80"/>
          <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
        </w:pPr>
        <w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="${body}"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t xml:space="preserve">${escapeXml(paragraph)}</w:t></w:r>
      </w:p>`;
    }

    for (const item of section.bullets) {
      xml += `<w:p>
        <w:pPr>
          <w:spacing w:after="40"/>
          <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
          <w:ind w:left="360" w:hanging="180"/>
        </w:pPr>
        <w:r><w:rPr><w:color w:val="F59E0B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">&#x25CF;  </w:t></w:r>
        <w:r><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="${body}"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t xml:space="preserve">${escapeXml(item)}</w:t></w:r>
      </w:p>`;
    }
  }
  return xml;
}

function buildDocxHeader(opts: ExportOptions): string {
  const name = opts.fullName ? escapeXml(opts.fullName) : '';
  const brandLabel = opts.type === 'proposal' ? 'SOVEREIGN \u00B7 PROPOSAL' : 'SOVEREIGN \u00B7 CV';
  const font = 'Times New Roman';
  const paper = opts.type === 'cv';
  const headerFill = paper ? 'FFFFFF' : '191919';
  const nameColor = paper ? '111111' : 'F8FAFC';
  const contactColor = paper ? '334155' : '94A3B8';
  const brandFill = paper ? 'FFFFFF' : '191919';
  const ruleFill = paper ? 'FFFFFF' : '0B0F17';

  let headerXml = '';

  // Name on dark background
  if (name) {
    headerXml += `<w:p>
      <w:pPr>
        <w:shd w:val="clear" w:color="auto" w:fill="${headerFill}"/>
        <w:spacing w:before="0" w:after="0"/>
        <w:jc w:val="left"/>
      </w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/><w:color w:val="${nameColor}"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${name}</w:t></w:r>
    </w:p>`;
  }

  // Contact info
  const contactParts: string[] = [];
  if (opts.email) contactParts.push(opts.email);
  if (opts.phone) contactParts.push(opts.phone);
  if (opts.location) contactParts.push(opts.location);
  if (contactParts.length > 0) {
    headerXml += `<w:p>
      <w:pPr>
        <w:shd w:val="clear" w:color="auto" w:fill="${headerFill}"/>
        <w:spacing w:before="0" w:after="0"/>
      </w:pPr>
      <w:r><w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/><w:color w:val="${contactColor}"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${escapeXml(contactParts.join('  |  '))}</w:t></w:r>
    </w:p>`;
  }

  // Gold brand line
  headerXml += `<w:p>
    <w:pPr>
      <w:shd w:val="clear" w:color="auto" w:fill="${brandFill}"/>
      <w:spacing w:before="60" w:after="60"/>
    </w:pPr>
    <w:r><w:rPr><w:sz w:val="14"/><w:szCs w:val="14"/><w:color w:val="F59E0B"/><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${brandLabel}</w:t></w:r>
  </w:p>`;

  // Gold separator
  headerXml += `<w:p>
    <w:pPr>
      <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="F59E0B"/></w:pBdr>
      <w:shd w:val="clear" w:color="auto" w:fill="${ruleFill}"/>
      <w:spacing w:before="0" w:after="200"/>
    </w:pPr>
  </w:p>`;

  return headerXml;
}

function buildDocxFooter(showWatermark: boolean): string {
  let footer = `<w:p>
    <w:pPr>
      <w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="F59E0B"/></w:pBdr>
      <w:shd w:val="clear" w:color="auto" w:fill="0B0F17"/>
      <w:spacing w:before="400"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:r><w:rPr><w:sz w:val="14"/><w:szCs w:val="14"/><w:color w:val="F59E0B"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr><w:t>S O V E R E I G N</w:t></w:r>
  </w:p>`;

  if (showWatermark) {
    footer += `<w:p>
      <w:pPr>
        <w:jc w:val="center"/>
        <w:shd w:val="clear" w:color="auto" w:fill="0B0F17"/>
      </w:pPr>
      <w:r><w:rPr><w:sz w:val="12"/><w:szCs w:val="12"/><w:color w:val="64748B"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr><w:t>Generated by Sovereign (Free) \u00B7 sovereignapp.pro</w:t></w:r>
    </w:p>`;
  }

  return footer;
}

async function generateDOCX(content: string, opts: ExportOptions) {
  const sections = parseDocumentSections(content);
  const headerXml = buildDocxHeader(opts);
  const bodyXml = buildDocxParagraphs(sections, opts.type === 'cv');
  const cvPaper = opts.type === 'cv';
  const footerXml = buildDocxFooter(cvPaper ? false : !opts.isPaid);

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="22"/><w:color w:val="${opts.type === 'cv' ? '111111' : 'E2E8F0'}"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:qFormat/>
    <w:pPr><w:outlineLvl w:val="0"/><w:spacing w:before="0" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="40"/><w:color w:val="F8FAFC"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:qFormat/>
    <w:pPr><w:outlineLvl w:val="1"/><w:spacing w:before="240" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="F59E0B"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr>
  </w:style>
</w:styles>`;

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>
${headerXml}
${bodyXml}
${footerXml}
<w:sectPr>
  <w:pgSz w:w="12240" w:h="15840"/>
  <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
  <w:pgBorders w:offsetFrom="page">
    <w:top w:val="single" w:sz="12" w:space="24" w:color="F59E0B"/>
    <w:left w:val="single" w:sz="12" w:space="24" w:color="F59E0B"/>
    <w:bottom w:val="single" w:sz="12" w:space="24" w:color="F59E0B"/>
    <w:right w:val="single" w:sz="12" w:space="24" w:color="F59E0B"/>
  </w:pgBorders>
</w:sectPr>
</w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file('word/document.xml', docXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/_rels/document.xml.rels', documentRels);

  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${opts.fileName}-${new Date().toISOString().slice(0, 10)}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportCVAsDOCX(cvText: string, fileName = 'cv', options?: Partial<ExportOptions>) {
  await generateDOCX(cvText, { ...options, fileName, type: 'cv', isPaid: true });
}

export async function exportProposalAsDOCX(proposalText: string, fileName = 'proposal', options?: Partial<ExportOptions>) {
  await generateDOCX(proposalText, { fileName, type: 'proposal', isPaid: false, ...options });
}
