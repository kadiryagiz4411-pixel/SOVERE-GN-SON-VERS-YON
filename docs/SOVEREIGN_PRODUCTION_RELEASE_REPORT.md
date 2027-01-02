# Sovereign production release report

Date: 2027-01-02

## Git

- Initial HEAD: `c476a77bbba73e4871533c8c3d188534bcb9fe3d`
- Release commit: `74a8104c314c409750e75bfdee33b5d71041f1b4`
- Branch: `main`
- Push: `c476a77..74a8104  HEAD -> main`
- Remote `origin/main`: `74a8104c314c409750e75bfdee33b5d71041f1b4`

Included in the release commit:
- Extension general-page analysis, listing isolation, generation eligibility, CV split, rebuilt ZIP
- Credit display matrix aligned to server policy
- Career Profile MVP on existing columns plus labeled device-local preferences
- Honest opportunity status language and source-adapter catalog
- `/opportunities` MVP on existing Apply Queue storage
- Reviewed organic acquisition / SEO pages, sitemap, metadata, and tests

Deliberately preserved and excluded:
- `supabase/functions/b2b-evaluate-cv/index.ts`
- `supabase/functions/_shared/documentExtract.ts`
- `tests/edge-functions.test.mjs`
- `supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql`
- Earlier untracked audit documents and `extension-*.txt` repair dumps

## Deployment

- Provider: Vercel, triggered by the `main` push
- Deployment ID: `dpl_E7Xxer4HoYCmfxJFQQLEhFXRtDoK`
- Deployment URL: `https://sovere-gn-son-vers-fep9ecqih-kadiryagiz4411-2809s-projects.vercel.app`
- Production aliases: `https://sovereignapp.pro`, `https://www.sovereignapp.pro`
- Status: Ready
- GitHub deployment ID: `9015268848`
- GitHub deployment SHA: `74a8104c314c409750e75bfdee33b5d71041f1b4`
- GitHub deployment state: success

No `vercel --prod` second deploy was started after the Git-triggered production build became Ready. No production environment variables were changed.

## Production smoke tests

Read-only checks after Ready:

| Check | Result |
| --- | --- |
| `https://sovereignapp.pro/` | HTTP 200 |
| `https://sovereignapp.pro/freelance-jobs` | New acquisition page rendered; FAQ states retrieved listings are not proof they are open |
| `https://sovereignapp.pro/fit-score` | Advisory overlap copy; canonical `https://sovereignapp.pro/fit-score` |
| `https://sovereignapp.pro/tools` | Free document tools page rendered; freelance workflow copy no longer claims the whole product never lists jobs |
| `https://sovereignapp.pro/sitemap.xml` | Includes the new acquisition URLs |
| `https://sovereignapp.pro/opportunities` | Unauthenticated visit redirected to `/auth` |
| `https://sovereignapp.pro/this-page-should-404` | 404 page rendered |
| `https://sovereignapp.pro/sovereign-extension.zip` | HTTP 200, `application/zip`; packed `page-state.js` contains `splitCvBlocks` and general-page extraction |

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

## Independent verification after implementation

These checks were rerun after implementation and before the release commit:

- `npm test`: 1828 pass, 0 fail
- `npm run typecheck`: exit 0
- `npx tsc -p tsconfig.app.json --noEmit`: exit 0
- `npm run lint`: 0 errors, 106 warnings
- `npm run build`: exit 0
- Local ZIP matched the 23 extension source files and manifest `1.10.0`

## Remaining limitations

- Career Profile fields without existing columns remain device-local.
- Feed listings stay unconfirmed unless a later individual check supplies source-specific open evidence.
- Live schema, RLS, and indexes remain unverified.
- B2B stored-document extraction remains unreleased.
- The Apply Queue unique-index draft remains unapplied.
