# Sovereign final test report

Date: 2027-01-02  
Application release commit: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`

The full suite and release gates were rerun after the OCR rotation fix, opportunity pagination, production deploy, and B2B function deploy. Earlier baseline output was not reused as proof of the final state.

## Commands and results

| Check | Command | Result |
| --- | --- | --- |
| Full suite | `npm test` | 1854 tests, 293 suites, 1854 pass, 0 fail, 0 cancelled, 0 skipped, duration 66767 ms |
| API TypeScript | `npm run typecheck` | exit 0 |
| App TypeScript | `npx tsc -p tsconfig.app.json --noEmit` | exit 0 |
| Lint | `npm run lint` | exit 0, 0 errors, 106 warnings |
| Production build | `npm run build` | exit 0; extension ZIP rebuilt; public pages prerendered; `dist/tessdata` present |
| Legal readiness | `npm run check:legal` | PASS |
| Opportunity intel copies | git hash of `src/lib/opportunityIntel.ts` and `server/_lib/opportunityIntel.ts` | identical `17b6426201fe77992e740e6aaad3c28f6c554e4b` |

After the verification build, `public/extension/config.js` and `public/sovereign-extension.zip` were restored with `git checkout --`.

## OCR coverage that used the real engine

These tests call Tesseract.js. They do not mock OCR output.

- English scanned PDF recovered `Jordan Hale` and `Product Designer`, confidence at least 60
- Turkish scanned PDF recovered `Yazilim Muhendisi` and `Istanbul`
- Mixed PDF kept `Amina Cole` and OCRed only page 2
- 180-degree scanned page recovered `Jordan Hale`
- 90-degree sideways scanned page recovered readable text
- Multi-page scanned PDF kept page order
- OCR timeout failed closed
- Low-confidence OCR was marked and not treated as complete
- Temporary `sovereign-ocr-` directories were cleaned up
- Authorized extract handler returned OCR text for a stored scanned PDF

## Other targeted coverage
- Text PDF extraction without OCR
- Shared Edge extraction throws `ocr_required` for a scanned PDF
- Corrupted, empty, password-protected, oversized, and mismatched files fail closed
- Extract API refuses unauthenticated, cross-organization, and foreign documents
- Career preference persistence mapping, alert preferences, career-change guidance, Remotive / Remote OK identity, and opportunity pagination
- Stored-document B2B evaluation, organization path rejection, and request-text mismatch

## Browser tests

Production, after deploy of `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`:

- `https://sovereignapp.pro/cv-builder` guest mode accepted an image-only `scan-cv.pdf` and recovered `Jordan Hale Senior Product Designer Skills Figma Research Prototyping`
- `https://sovereignapp.pro/opportunities` redirected a guest to `/auth`
- `https://sovereignapp.pro/career-change` redirected a guest to `/auth`
- `https://sovereignapp.pro/freelance-jobs` showed that Sovereign does not list freelance jobs
- `https://sovereignapp.pro/pricing` showed plan prices and Subscribe controls without starting checkout

## Production HTTP checks
- `/tessdata/eng.traineddata.gz` HTTP 200, `application/gzip`, 2952873 bytes
- `/tessdata/tur.traineddata.gz` HTTP 200, `application/gzip`, 2141291 bytes
- Unauthenticated `POST /api/documents/extract` HTTP 401 `auth_required`
- `/api/billing/config-check` `checkoutReady: true`, `paddleEnvironment: production`, no reported problems
- `/robots.txt` and `/sitemap.xml` HTTP 200
- `/sovereign-extension.zip` HTTP 200, manifest version `1.10.0`

## Live permitted source checks
- Remotive API HTTP 200, 9 jobs
- Remote OK API HTTP 200, 101 items
- Freelancer public API HTTP 200, 5 projects
- We Work Remotely programming RSS HTTP 200, 25 items

A successful source response is not treated as proof that each listing is still open.

## Not performed
- Signed-in profile save and reload
- Signed-in Opportunities search, save, dismiss, and report
- Live Upwork, LinkedIn, or Fiverr pages
- Chrome extension installed against a live marketplace page
- B2B organization upload and evaluation against function version 4
- Paddle Sandbox or Live checkout transaction
- Production RLS policy dump

## Security checks covered by the existing suite
Unauthorized B2B access, cross-organization storage paths, extract authorization, SSRF/pinned fetch, webhook signature and replay handling, insufficient credits, and duplicate generation remain in the existing tests. No security control was weakened to make a test pass.
