# Sovereign production release report

Date: 2027-01-02

## Git

- Initial HEAD: `c476a77bbba73e4871533c8c3d188534bcb9fe3d`
- Application release commit: `74a8104c314c409750e75bfdee33b5d71041f1b4`
- Docs follow-up commit currently on `origin/main` before this report update: `64bedd3544368f9dabf0b6e64d86fb8d33f4831d`
- Branch: `main`

Application release files:
- Extension general-page analysis, listing isolation, generation eligibility, CV split, rebuilt ZIP
- Credit display matrix aligned to server policy
- Career Profile MVP on existing columns plus labeled device-local preferences
- Honest opportunity status language and source-adapter catalog
- `/opportunities` MVP on existing Apply Queue storage
- Reviewed organic acquisition / SEO pages, sitemap, metadata, and tests
- Implementation and test reports

Deliberately preserved and excluded:
- `supabase/functions/b2b-evaluate-cv/index.ts`
- `supabase/functions/_shared/documentExtract.ts`
- `tests/edge-functions.test.mjs`
- `supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql`
- Earlier untracked audit documents and `extension-*.txt` repair dumps

## Deployment

Application release:
- Provider: Vercel, triggered by the `main` push of `74a8104`
- Deployment ID: `dpl_E7Xxer4HoYCmfxJFQQLEhFXRtDoK`
- Deployment URL: `https://sovere-gn-son-vers-fep9ecqih-kadiryagiz4411-2809s-projects.vercel.app`
- GitHub deployment ID: `9015268848`
- GitHub deployment SHA: `74a8104c314c409750e75bfdee33b5d71041f1b4`
- Status: Ready / success
- Production aliases at that time: `https://sovereignapp.pro`, `https://www.sovereignapp.pro`

Current production after the docs follow-up:
- Deployment ID: `dpl_8W6zADu4jik9SX5tBK2y7byGES4z`
- Deployment URL: `https://sovere-gn-son-vers-4k2v1hvqd-kadiryagiz4411-2809s-projects.vercel.app`
- GitHub deployment ID: `9015289753`
- GitHub deployment SHA: `64bedd3544368f9dabf0b6e64d86fb8d33f4831d`
- Status: Ready
- Aliases: `https://sovereignapp.pro`, `https://www.sovereignapp.pro`, `https://pay.sovereignapp.pro`

No production environment variables were changed. A later docs-only commit of this updated report may create a subsequent production deploy; that follow-up should be verified Ready without rewriting this report again.

## Production smoke tests

Read-only checks after the application release was Ready, then again after the docs follow-up became the current production alias:

| Check | Result |
| --- | --- |
| `https://sovereignapp.pro/` | HTTP 200; homepage heading and Get Started rendered |
| `https://sovereignapp.pro/freelance-jobs` | Honest public-page copy; FAQ states a retrieved listing is not proof it is still open |
| `https://sovereignapp.pro/fit-score` | HTTP 200; advisory document-match page |
| `https://sovereignapp.pro/tools` | Free document tools page rendered |
| `https://sovereignapp.pro/pricing` | Generation remains 20 credits; job match analysis is listed as no credits |
| `https://sovereignapp.pro/sitemap.xml` | Includes the new acquisition URLs |
| `https://sovereignapp.pro/cv-builder` | Guest mode loaded |
| `https://sovereignapp.pro/opportunities` | Unauthenticated visit redirected to `/auth` |
| `https://sovereignapp.pro/profile` | Unauthenticated visit redirected to `/auth` |
| `https://sovereignapp.pro/this-page-should-404` | 404 page rendered |
| `https://sovereignapp.pro/sovereign-extension.zip` | HTTP 200, `application/zip`; packed `page-state.js` contains `splitCvBlocks` and `generationEligibility`; manifest `1.10.0` |

Signed-in Opportunities search, live marketplace pages, and a real installed extension session were not exercised.

## Database and billing protection

- Production schema was not fully verified. Only an anon-key REST probe was possible; OpenAPI inspection returned 401.
- Sandbox was not inspected.
- No migration ran.
- No database write occurred.
- No credit balance changed.
- No Paddle setting changed.
- No payment was attempted.
- Edge Functions were not deployed. The uncommitted B2B evaluator change remains local.

## Independent verification after deployment

These checks were rerun after production was Ready, not reused from the pre-release output:

- `npm test`: 1828 pass, 0 fail, 0 cancelled, 0 skipped
- `npm run typecheck`: exit 0
- `npx tsc -p tsconfig.app.json --noEmit`: exit 0
- `npm run lint`: 0 errors, 106 warnings
- `npm run build`: exit 0
- `npm run check:legal`: PASS
- Production ZIP download: manifest `1.10.0`, `splitCvBlocks`, `generationEligibility`

## Remaining limitations

- Career Profile fields without existing columns remain device-local.
- Feed listings stay unconfirmed unless a later individual check supplies source-specific open evidence.
- Live schema, RLS, and indexes remain unverified.
- B2B stored-document extraction remains unreleased.
- The Apply Queue unique-index draft remains unapplied.
- Opportunity collectors with unresolved HTML terms were catalogued, not rewritten into fully separate runtime adapters.
