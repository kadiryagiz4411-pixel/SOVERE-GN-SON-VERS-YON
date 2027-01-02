# Sovereign OCR implementation report

Date: 2027-01-02  
Application release commit: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`

## Engine
- Library: Tesseract.js 6.0.1, Apache-2.0
- Languages: English and Turkish (`eng+tur`)
- Language data: `public/tessdata/eng.traineddata.gz` (2952873 bytes) and `public/tessdata/tur.traineddata.gz` (2141291 bytes)
- Page render: `@napi-rs/canvas` on the Node extract route
- Browser render: pdfjs canvas on CV Builder and other client uploads
- External OCR vendor: none. Documents are not sent to a third-party OCR API.

## Classification
The Node extractor distinguishes:
- text PDF
- scanned / image-only PDF
- mixed PDF
- empty PDF
- corrupted PDF
- password-protected PDF
- unsupported or malformed input

A page with fewer than 24 letters is treated as needing OCR. Text PDFs are not OCRed when usable text already exists. Mixed PDFs keep extracted text and OCR only the scanned pages.

## Metadata
Extraction results can include:
- method: `plain`, `docx`, `pdf_text`, `pdf_ocr`, `pdf_mixed`
- `ocrUsed`
- `ocrEngine`
- languages
- page count
- pages requiring OCR
- PDF kind
- confidence
- warnings
- status: `complete`, `partial`, `low_confidence`, `failed`

Low-confidence OCR is not treated as verified text. The UI asks the user to review OCR text before using it.

## Limits and safety
- Maximum file size: 10 MB
- Maximum pages: 20
- Maximum OCR pages: 12
- File signatures are checked, not only extensions
- Render edge is capped
- OCR timeout fails closed
- Temporary cache directories named `sovereign-ocr-*` are removed
- Extract API requires authentication, B2B entitlement, and organization match
- Client-supplied storage paths are ignored

## Rotation and quality
If the first OCR reading is not readable, the server and browser retry 180, 90, and 270 degrees. A reading is readable only when confidence is at least 60, at least 3 words exist, and at least 24 letters exist. The highest quality reading is kept.

## Runtime split
- Node / Vercel: authoritative extraction and OCR for stored B2B documents
- Edge Function: text extraction first; scanned PDFs throw `ocr_required` and call `POST /api/documents/extract`
- Browser: client OCR for CV Builder and upload UX using same-origin `/tessdata`

## Production verification
- Production guest CV Builder recovered the scanned fixture text
- Production tessdata files return `application/gzip`
- Real engine tests passed for English, Turkish, mixed, rotated, sideways, and multi-page fixtures
- Signed-in B2B stored scanned-PDF evaluation was not performed

## Files
- `server/_lib/documentExtract.ts`
- `server/_lib/documentOcr.ts`
- `server/documents/extract.ts`
- `src/lib/documentText.ts`
- `supabase/functions/_shared/documentExtract.ts`
- `supabase/functions/b2b-evaluate-cv/index.ts`
- `tests/ocr-document.test.mjs`
- `tests/ocr-fixtures.mjs`
