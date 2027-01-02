# Sovereign production release report

Date: 2027-01-02

## Git

- Initial HEAD: `b958a02004dd7a29a5fb06601c4d7c2381cea0b5`
- Branch: `main`
- Remote: `origin/main`
- Application commits created and pushed:
  - `3cd381d8512276c482f4ea9e8cfeca0b8b996b99`
  - `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`
- Push result: `origin/main` equals `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`
- GitHub production deployment `9016259389` recorded SHA `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f` with status `success`

## Application deployment

- Vercel deployment ID: `dpl_EAHJTjRvEgmN7nTHC7q9Zw5nhEDN`
- Status: Ready
- Target: production
- Git SHA reported by Vercel API: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`
- Git ref: `main`
- Aliases: `https://sovereignapp.pro`, `https://www.sovereignapp.pro`, `https://pay.sovereignapp.pro`
- Deployment URL: `https://sovere-gn-son-vers-378g9sn5j-kadiryagiz4411-2809s-projects.vercel.app`
- Created: Sat Jan 02 2027 05:15:55 GMT+0300

## B2B Edge Function deployment

- Project: `tgexkepjmxydhmahhcnd` (`Sovereign 1.1`, production)
- Function: `b2b-evaluate-cv`
- Previous version at the start of this assignment: 3, request `cv_text`
- Deployed version: 4
- Status: ACTIVE
- `verify_jwt`: true
- `ezbr_sha256`: `e44c1834b6f14a4c46caa8e301ae46ab6c23eb993bfa673929809bcde4823ed6`
- Only this function was deployed. No other function was pruned.

## Production smoke tests

- Home HTTP 200
- `/freelance-jobs` honest copy: Sovereign does not list freelance jobs
- `/pricing` loaded plans without starting checkout
- Guest `/opportunities` redirected to `/auth`
- Guest `/career-change` redirected to `/auth`; this route no longer returns the previous not-found page
- Guest `/cv-builder` OCR recovered the scanned fixture text
- Production language data is served as gzip, not the SPA shell
- Unauthenticated extract API fails closed
- Billing config-check remains checkout-ready
- Production Career Change chunk `CareerChange-Cz-XS5Mp.js` HTTP 200
- Production Opportunities chunk `Opportunities-BzbKM0z0.js` contains pagination controls
- Downloadable extension ZIP corresponds to committed source after newline normalization; `BUILD_AT` is stamped at build time

## Data and billing protection

- Migrations ran: no
- Database writes: no
- Schema objects inspected earlier in this assignment from read-only generated types: `profiles.career_roadmap`; Pipeline snapshot and follow-up columns; `candidate_evaluations.cv_storage_path`
- RLS policies verified live: no. Policy dump requires Docker, which is not available on this machine
- Credits or ledger records changed: no
- Subscriptions or customers changed: no
- Paddle Live settings changed: no
- Payment attempted: no
- Apply Queue unique-index draft applied: no

## Remaining production limitations
- Signed-in Career Profile, Opportunities, Apply Queue, Pipeline, Career Change, and alerts were not browser-tested
- Live B2B organization evaluation against function version 4 was not performed
- Live marketplace extension use was not performed
- Sandbox checkout transaction was not performed
- A real Live payment was not performed
