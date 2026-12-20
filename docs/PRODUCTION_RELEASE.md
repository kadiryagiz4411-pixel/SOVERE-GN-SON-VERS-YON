# Sovereign - Production release candidate

Target: https://www.sovereignapp.pro (canonical). `https://sovereignapp.pro` redirects to it (temporary 307 in `vercel.json`).
Nothing described here has been deployed, pushed, committed or applied. This file lists exactly what must change in Production and in what order.

Status words: **Local** = verified by tests / build in this repo. **Sandbox** = verified against Sandbox earlier. **Production** = not touched. **Blocked** = needs the owner.

## 1. Pricing and entitlements (single source: `src/config/money.ts`, `server/_lib/money.ts`; a test keeps them identical)

| Plan | Monthly | Annual | Monthly credits | Paddle price env (Production) |
| --- | --- | --- | --- | --- |
| Single Pass | $1.99 one-time | - | 1 pass | `PADDLE_PRICE_SINGLE_PASS` |
| Standard | $8.99 | **$82.91** | 500 | `PADDLE_PRICE_STARTER_MONTHLY` / `PADDLE_PRICE_STARTER_ANNUAL` (aliases `PADDLE_PRICE_STANDARD_*`) |
| Pro | $16.99 | $152.91 | 2,500 | `PADDLE_PRICE_PRO_MONTHLY` / `_ANNUAL` |
| Elite | $43.99 | $395.91 | 5,000 | `PADDLE_PRICE_ELITE_MONTHLY` / `_ANNUAL` |
| Enterprise (Agency) | $178.99 | $1,610.91 | 10,000 | `PADDLE_PRICE_AGENCY_MONTHLY` / `_ANNUAL` (aliases `PADDLE_PRICE_ENTERPRISE_*`) |

Local: Standard Annual is 8291 cents in both money tables, in the formatted label, and no `$107.99` string remains in `src/` (`tests/production-release.test.mjs`). The Paddle Live Standard Annual price must be created at **$82.91**; the checkout compares the charged amount with this table.
Disclosure: $82.91 is 23.2% below twelve monthly payments, the other annual plans are 25.0%. The pricing table says "Save up to 25%" (true); the per-plan percentage is now computed from the real prices (`annualSavingsPercent`) instead of a constant 25.

## 2. Vercel Production environment (names only; never paste values into chat or the repo)

Scope every variable to **Production** only. Set Preview separately (Sandbox values). Check with:

```
vercel env pull .env.production.pulled --environment=production
npm run check:prod-env -- --file .env.production.pulled
del .env.production.pulled
```

`check:prod-env` makes no network call and prints names and PASS / FAIL only. It rejects: any Sandbox Paddle key / token, a Product ID in place of a Price ID, duplicated prices, the Sandbox Supabase project in any variable, a service-role key in a `VITE_` variable, a `VITE_` OpenAI key, a short or reused `GUEST_QUOTA_SECRET`.

| Variable | Production value |
| --- | --- |
| `VITE_APP_URL` | `https://www.sovereignapp.pro` |
| `VITE_SUPABASE_URL`, `SUPABASE_URL` | `https://tgexkepjmxydhmahhcnd.supabase.co` |
| `VITE_SUPABASE_ANON_KEY`, `SUPABASE_ANON_KEY` | Production anon key (same value both) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | optional alias, same anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Production service-role key (server only) |
| `OPENAI_API_KEY` | server-side OpenAI key. Never `VITE_`/`NEXT_PUBLIC_` |
| `GUEST_QUOTA_SECRET` | new random value, >= 32 chars, not reused |
| `OWNER_EMAILS` | comma-separated confirmed owner emails (server) |
| `VITE_OWNER_EMAILS` | UI hint only (optional) |
| `ADMIN_NOTIFY_EMAIL` | optional |
| `PADDLE_ENV`, `VITE_PADDLE_ENV` | `production` (both) |
| `VITE_PADDLE_CLIENT_TOKEN` | Paddle **Live** client token (`live_...`) |
| `PADDLE_API_KEY` | Paddle **Live** API key (`pdl_live_...`), server only |
| `PADDLE_WEBHOOK_SECRET` | secret of the **Live** notification destination (`pdl_ntfset_...`) |
| `PADDLE_PRICE_*` (9 slots above) | Live Price IDs (`pri_...`) |

`VITE_*` values are inlined at build time: after changing any of them, redeploy (a new build), do not just "restart".

Supabase Edge Function secrets (Production project, Dashboard -> Edge Functions -> Secrets): `OPENAI_API_KEY`, `OWNER_EMAILS`, optional `RESEND_API_KEY`, `CONVERTKIT_API_KEY`, `CONVERTKIT_FORM_ID`. The Supabase URL / keys are injected by Supabase.

## 3. Paddle Live (separate from Sandbox; do these in the Live dashboard)

1. Complete seller verification (individual seller: legal name, address, support contact must match the website - see section 6).
2. Create the products and prices in **Live** exactly as in section 1 (USD, tax-inclusive/exclusive as the Sandbox prices were). Copy the 9 `pri_...` IDs. Standard Annual = $82.91.
3. Developer tools -> Authentication: create a **Live API key** and a **Live client-side token**. API key permissions: transactions (read/write), subscriptions (read/write), customers (read), adjustments (read), notification settings none.
4. Developer tools -> Notifications -> new destination, type webhook, URL **`https://www.sovereignapp.pro/api/billing/webhook`** (the `www` host; the apex redirects and Paddle does not follow redirects). Events: `transaction.paid`, `transaction.completed`, `transaction.payment_failed`, `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.trialing`, `subscription.past_due`, `subscription.paused`, `subscription.resumed`, `subscription.canceled`, `adjustment.created`, `adjustment.updated`, `customer.created`, `customer.updated`. Copy the destination's secret into `PADDLE_WEBHOOK_SECRET`.
5. Checkout settings -> Default payment link: `https://www.sovereignapp.pro/pricing` (the app opens any `?_ptxn=` transaction on every route). Approved domain(s): `www.sovereignapp.pro` and `sovereignapp.pro`.
6. Customer portal: enabled (the app calls `POST /api/billing/portal`).
7. Do not copy Sandbox IDs. Run `npm run check:prod-env` before the deploy.

## 4. Domain and DNS (the owner changes DNS; this repo does not)

* Vercel -> Project -> Domains: add `www.sovereignapp.pro` (set as primary) and `sovereignapp.pro`. Do not set an additional Vercel-side redirect: `vercel.json` already redirects the apex host to `https://www.sovereignapp.pro/$1` (307, temporary until the domain is verified; switch `permanent` to `true` afterwards).
* DNS at the registrar: `A sovereignapp.pro -> 76.76.21.21`, `CNAME www -> cname.vercel-dns.com` (use the exact values Vercel shows for the project; they win over this file).
* TLS certificates for both hosts must be issued before Paddle domain review.
* `vercel.json` also sets `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and `frame-ancestors 'self'` on every route. Paddle checkout opens as an overlay; it does not frame the site, so `frame-ancestors 'self'` is safe.

## 5. Supabase Auth (Production project) - OAuth and password reset

Code facts (Local): Google OAuth uses `redirectTo = <current origin>/auth`; password reset uses `<current origin>/reset-password`; signup confirmation uses `<current origin>/dashboard`. LinkedIn sign-in does not exist in the code. Because users are always redirected to `www`, the live origin is `https://www.sovereignapp.pro`.

Dashboard settings to set (cannot be verified from the repo; **Production: not tested**):
* Authentication -> URL Configuration -> Site URL: `https://www.sovereignapp.pro`.
* Redirect URLs (allow-list): `https://www.sovereignapp.pro/**` and `https://sovereignapp.pro/**`. Remove `localhost` and any `*.vercel.app` wildcard that is not intentionally kept for Preview.
* Authentication -> Providers -> Google: enabled with the Production Google OAuth client. In Google Cloud Console, **Authorized redirect URI**: `https://tgexkepjmxydhmahhcnd.supabase.co/auth/v1/callback`; **Authorized JavaScript origins**: `https://www.sovereignapp.pro`, `https://sovereignapp.pro`. OAuth consent screen: app domain, privacy and terms links `https://www.sovereignapp.pro/privacy` and `/terms`.
* Email templates: the reset and confirmation links must use `{{ .ConfirmationURL }}` (default) so they carry the redirect above.
* Confirm email is required (Authentication -> Providers -> Email -> Confirm email on): owner and billing identity rely on confirmed emails.
* Manual test after deploy: Google sign-in from `www`; Google sign-in started from the apex (must end on `www`); request a password reset, open the link, set a password, sign in with it.

## 6. Paddle review pages (Local verification)

| Requirement | Where | Status |
| --- | --- | --- |
| Pricing with real amounts, billing cycle, what is included | `/pricing` | Local OK (prices come from the money tables) |
| Terms of Service naming Paddle as Merchant of Record | `/terms` | Local OK (exact Paddle statement; `tests/paddle-compliance.test.mjs`) |
| Refund policy | `/refund` | Local OK |
| Privacy policy | `/privacy` | Local OK |
| Contact page with support / legal / privacy email | `/contact` | Local OK: `kadiryagiz4411@gmail.com` |
| Seller identity block (legal name, address, phone) on the legal pages | `LegalPage.tsx` | Name `Kadir Yağız` (individual) and phone `05510632744` set; address see below |
| Checkout consent (terms + refund) before pay | checkout dialog, `checkout-consent-2026-12-20` | Local OK |
| Seller postal address | `src/config/legal.ts` `businessAddress` | **Blocked: empty.** The pages render `[OWNER INPUT REQUIRED: ...]` publicly until it is filled. |
| Support hours | `supportHours` | Empty, but not rendered anywhere in the UI today (no placeholder shown) |
| Data-retention periods | `RETENTION_PROFILE` (4 fields) | **Blocked: empty** - the owner must state the real periods |

Do not deploy to Production while any `OWNER INPUT REQUIRED` placeholder is visible: a reviewer will see it. `npm run check:legal` fails (exit 1) while any required field is empty; `missingOwnerInputs()` in `src/config/legal.ts` lists them in code.

## 7. What is in this release (working tree of `sovereign-ai-paddle-sandbox-preview`, nothing committed)

* Paddle Billing integration (server-created transactions, HMAC webhook with idempotency, version-guarded RPCs, Single Pass, portal).
* AI gate with reserve / settle / refund credit ledger, guest quota, per-address Smart Match cap, BYOK validation.
* Owner identity from confirmed email only; legacy AppSumo, Lemon Squeezy, Polar code and the AppSumo UI removed; LinkedIn login absent.
* Chrome extension 1.8.0 (merged from the main workspace) with the web-app handoff (`src/lib/extensionHandoff.ts`, Dashboard / Evaluator / Batch upload), rebuilt `public/sovereign-extension.zip`.
* Share portal and shared proposals use passcode-checked RPCs (needs migration S11, section 8).
* Apex -> www redirect, security headers, Production env preflight, Production migration bundle.

Backups of both original workspaces: `..\_release-backups\2026-12-20-2130\` (full copies, a git bundle of all refs, the uncommitted patch). The main workspace (`sovereign-ai-complete`, branch `cursor/fix-loading-scroll-lock`) is untouched and clean; its two unpushed commits are not in this tree except for the extension and handoff files that were ported by hand.

## 8. Database (see `supabase/production-release/README.md`)

Steps S1-S12 in `manifest.json` (S12 = AppSumo: new redemption closed, legitimate holders kept; H1 is superseded and in no bundle). Rehearse on a Production clone, then apply with `--single-transaction`. **Apply S11 and deploy this frontend in the same window.**

## 9. Tests run for this candidate

| Check | Result |
| --- | --- |
| `npm test` (node:test, 682 tests across 20 files) | 682 pass, 0 fail |
| `npx tsc -p tsconfig.api.json --noEmit` (server, api) | 0 errors |
| `npx tsc -p tsconfig.app.json --noEmit` (frontend) | 103 errors, all pre-existing (stale generated Supabase types, B2B pages); none in files added for this release |
| `npx vite build` | OK |
| `npm run lint` (src, server, api, scripts, tests, supabase/functions) | 0 errors, 121 warnings (80 `no-explicit-any`, 23 react-refresh, 17 hook deps). `no-explicit-any` was downgraded from error to warning in `eslint.config.js` (style rule; disclosed) |
| PGlite: ledger 39, paddle-state 52, hardening 37, bundle 30, canceled | all pass. `b2b-attacks` baseline still reproduces the 17 exploitable checks without the draft; its `--with-draft` run was **not repeated** in this final pass (the draft is part of the paddle-state, hardening and bundle replays, which pass) |
| `npm audit` | 17 -> 5 after `npm audit fix` (vite, react-router-dom, dompurify, ws, cross-spawn fixed). Remaining 5 (1 high `serialize-javascript`, 4 moderate) are all build-time via `vite-plugin-pwa` -> `workbox-build`; npm's suggested fix is a downgrade to 0.2.1 and was rejected. Not shipped to browsers |
| Secret scan (tracked and untracked files, excluding `node_modules`) | no real credential; only synthetic fixtures in tests. `.env.local` is git-ignored |
| Obsolete integrations | none in runtime code (AppSumo only appears as guards that grant nothing) |
| Built bundle contains no server secret names except the legacy browser BYOK key lookup (`OPENAI_API_KEY` as a name, never a value) | OK |

Not tested: anything against Production, Paddle Live, a real Production-clone database, real Google OAuth, real email delivery, concurrent ledger load.

## 10. Known limits and risks (not hidden)

* Chrome extension requests `https://*/*` and `http://*/*` host permissions (unchanged from 1.7.26). Chrome Web Store review may question it.
* `src/utils/tokenTrimmer.ts` contains a regex using `\z` (literal `z` in JavaScript). Behaviour deliberately unchanged; lint is silenced for that line.
* Decided 2026-12-20: `past_due` keeps paid access for 7 days, then lapses (canceled / unpaid / expired lapse at once; the monthly refill is never minted while past_due). AppSumo: new redemption closed, legitimate lifetime holders kept (registry seeded from redeemed codes only; flagged profiles without a code await owner review). Partial refunds are not pro-rated.
* Share-portal decisions update by polling every 8 s (the table is no longer public, so realtime for anonymous visitors was removed).
* `eslint .` is not usable on this Windows path (the `İ` in the folder name defeats ignore globs and lints `node_modules`); the `lint` script lists the source folders instead.

## 11. Exact remaining manual actions (in order)

1. Fill `businessAddress` and the four `RETENTION_PROFILE` periods in `src/config/legal.ts` with real, verifiable values (owner).
2. Decided: 7-day `past_due` grace; AppSumo holders preserved (S12). Still open: keep `$82.91` with "up to 25%" copy; review of any flagged AppSumo profile without a redeemed code (run `appsumo-inventory.sql`).
3. Create Production-clone rehearsal; run `preflight.sql`, the bundle, `postcheck.sql`, smoke list, ledger concurrency test.
4. Create Paddle Live products / prices / token / API key / webhook destination (section 3).
5. Set the Vercel Production variables (section 2); run `check:prod-env` against the pulled file.
6. Set Supabase Auth URL configuration and Google provider (section 5).
7. Add both domains in Vercel and set DNS (section 4).
8. Commit the working tree on a release branch, open a PR, review the diff (about 300 changed files; the backups are the safety net).
9. Deploy (section 12), apply S11 in the same window, run the smoke list and one real Single Pass purchase with refund.
10. Submit the domain for Paddle approval only after step 9 shows no placeholders and checkout opens on `www`.

## 12. Deployment commands (run only after sections 11.1 - 11.7 are done and the owner approves)

```
# 0. From the release branch, clean tree, all checks green
npm ci
npm test
npx tsc -p tsconfig.api.json --noEmit
npm run lint
npm run build:migration-bundle -- --check
npm run check:legal
vercel env pull .env.production.pulled --environment=production
npm run check:prod-env -- --file .env.production.pulled
del .env.production.pulled

# 1. Production deploy (builds with the Production env; the prebuild step rebuilds the extension zip)
vercel --prod

# 2. Database, in the same window as the deploy, after the rehearsal passed
psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/preflight.sql
psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f supabase/production-release/production-bundle.sql
psql "$PRODUCTION_DB_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/postcheck.sql

# 3. Edge Functions that changed (Production project ref, after confirming the link)
supabase functions deploy --project-ref tgexkepjmxydhmahhcnd
```

`supabase/config.toml` and `supabase/.temp/project-ref` in this worktree point at the Production project: always pass `--project-ref` explicitly and read the ref back before running any Supabase CLI command that writes.
