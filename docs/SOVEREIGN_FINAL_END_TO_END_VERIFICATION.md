# Sovereign final end-to-end verification

Date: 2027-01-02

## Release identity
- Application commit: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`
- `origin/main` at verification: same SHA
- Vercel production deployment: `dpl_EAHJTjRvEgmN7nTHC7q9Zw5nhEDN`, Ready
- Vercel-reported git SHA: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`
- Production URL: `https://sovereignapp.pro`
- B2B function: `b2b-evaluate-cv` version 4, ACTIVE

## Automated gates
- `npm test`: 1854 pass, 0 fail, 0 skipped
- `npm run typecheck`: pass
- `npx tsc -p tsconfig.app.json --noEmit`: pass
- `npm run lint`: 0 errors, 106 warnings
- `npm run build`: pass
- `npm run check:legal`: PASS

## Production browser and HTTP verification
- Guest CV Builder OCR recovered scanned fixture text
- Guest Opportunities and Career Change redirected to sign-in
- Freelance jobs page kept honest non-marketplace copy
- Pricing page loaded without starting checkout
- Language data, robots, sitemap, and extension ZIP were reachable
- Unauthenticated document extract returned 401

## Flows verified only in code, tests, or guest gates

| Flow | Result |
| --- | --- |
| Career Profile save/reload | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Signed-in Opportunities search and filters | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Save to Apply Queue | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Pipeline transitions | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Signed-in CV / proposal generation | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| B2B organization upload and evaluation | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Extension marketplace use | BLOCKED BY EXTERNAL AUTHORIZATION |
| Sandbox checkout transaction | COMPLETE BUT EXTERNAL LIVE TEST UNAVAILABLE |
| Live payment | BLOCKED BY EXTERNAL AUTHORIZATION |

## Paddle Sandbox read-only verification
- MCP environment: sandbox
- Account: `slr_01ma0wrtdrzws6cnzxap64890e`
- Active products: 5
- Checkout domain `sovereignapp.pro`: approved, id `chedom_01ma0ws3y5z60rw5a1f30z2d12`
- No Sandbox or Live transaction was created

## Opportunity source verification
- Remotive and Remote OK were fetched as separate public APIs
- Freelancer API and We Work Remotely RSS responded
- Unresolved HTML collectors were not treated as verified operational sources

## Extension ZIP
- Manifest version: `1.10.0`
- Production ZIP file count: 23
- Script content matches committed source after newline normalization
- `config.js` differs only by the build-time `BUILD_AT` stamp

## What this verification does not claim
- No signed-in persistence was observed
- No live organization B2B evaluation was observed
- No payment was observed
- No production RLS dump was observed
- The Apply Queue unique index is not claimed to exist
