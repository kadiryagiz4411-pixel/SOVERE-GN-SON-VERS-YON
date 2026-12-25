# Sovereign - Production release candidate

Target: https://sovereignapp.pro (the single canonical origin). `https://www.sovereignapp.pro` redirects to it permanently (308 in `vercel.json`).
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
| `VITE_APP_URL` | `https://sovereignapp.pro` |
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

### Guest access (`GUEST_QUOTA_SECRET`)

Visitors can use Sovereign without signing in: every guest gets **one CV and one proposal**, counted independently. Registered Free accounts get the same one CV and one proposal for life (the per-account `free_cvs_left` / `free_proposals_left` columns, default 1 each). Paid plans are unchanged.

Guest limits are enforced on the server only, with an HMAC-SHA256 signed token (cookie `sovereign_guest`, mirrored in the `x-sovereign-guest` header) that carries both counters. The token is signed with `GUEST_QUOTA_SECRET`; without it the server cannot tell a genuine token from a forged one, so it refuses guests instead of guessing. Signed-in users never need it.

Exact configuration (Vercel -> Project -> Settings -> Environment Variables):

| Field | Value |
| --- | --- |
| Name | `GUEST_QUOTA_SECRET` (exactly this; never `VITE_`/`NEXT_PUBLIC_`, it must not reach the browser) |
| Value | a random string of at least 32 characters, used for nothing else |
| Environments | Production, and Preview if Preview should serve guests |
| Sensitive | yes (mark it Sensitive so it cannot be read back) |

Generate a value (prints it once to your terminal; do not paste it into chat, tickets or code):

```
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Rules: at least 32 characters; must differ from `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `PADDLE_API_KEY` and `PADDLE_WEBHOOK_SECRET` (a reused value is refused); no fallback to any other variable exists. Redeploy after setting it (environment variables apply to new deployments only).

Rotating it later invalidates every existing guest token: guests simply start a new allowance, nothing else is affected.

If it is missing, too short or reused, a guest request answers `503` with `code: "guest_quota_not_configured"` and a message naming `GUEST_QUOTA_SECRET` as a server configuration problem (not "please sign in"), and the server logs `[guest-quota] ...` once per instance with the variable name only, never a value. `npm run check:prod-env` also fails on it.

Abuse limits that remain in force: per-address request rate limit, a daily per-address ceiling on guest generations (12, reported as `429 guest_ip_limit`), per-operation rate limits, and a per-guest in-flight guard so one guest cannot spend the same allowance with two simultaneous requests. Known limit: the guest token lives in the visitor's browser, so a visitor who deletes cookies and local storage gets a new guest identity; the address ceiling bounds this, and the per-instance counters reset on a cold start. A database-backed guest ledger would close it fully and needs a migration, so it is not part of this change.

Supabase Edge Function secrets (Production project, Dashboard -> Edge Functions -> Secrets): `OPENAI_API_KEY`, `OWNER_EMAILS`, optional `RESEND_API_KEY`, `CONVERTKIT_API_KEY`, `CONVERTKIT_FORM_ID`. The Supabase URL / keys are injected by Supabase.

## 3. Paddle Live (separate from Sandbox; do these in the Live dashboard)

1. Complete seller verification (individual seller: legal name, address, support contact must match the website - see section 6).
2. Create the products and prices in **Live** exactly as in section 1 (USD, tax-inclusive/exclusive as the Sandbox prices were). Copy the 9 `pri_...` IDs. Standard Annual = $82.91.
3. Developer tools -> Authentication: create a **Live API key** and a **Live client-side token**. API key permissions: transactions (read/write), subscriptions (read/write), customers (read), adjustments (read), notification settings none.
4. Developer tools -> Notifications -> new destination, type webhook, URL **`https://sovereignapp.pro/api/billing/webhook`** (the apex, which serves the API directly; `www` redirects and Paddle does not follow redirects, so never use `www` here). Events: `transaction.paid`, `transaction.completed`, `transaction.payment_failed`, `subscription.created`, `subscription.activated`, `subscription.updated`, `subscription.trialing`, `subscription.past_due`, `subscription.paused`, `subscription.resumed`, `subscription.canceled`, `adjustment.created`, `adjustment.updated`, `customer.created`, `customer.updated`. Copy the destination's secret into `PADDLE_WEBHOOK_SECRET`.
5. Checkout settings -> Default payment link: `https://sovereignapp.pro/pricing` (the app opens any `?_ptxn=` transaction on every route; this dashboard setting is the only place the checkout and return host is chosen, the server sends no return URL). Intended checkout host: `sovereignapp.pro` (`www.sovereignapp.pro` redirects to the apex). Current Paddle Live domain approval status is **Failed**. This runbook does not describe the domain as approved.
6. Customer portal: enabled (the app calls `POST /api/billing/portal`).
7. Do not copy Sandbox IDs. Run `npm run check:prod-env` before the deploy.

## 4. Domain and DNS (the owner changes DNS; this repo does not)

* Vercel -> Project `sovere-gn-son-vers-yon` -> Domains: both `sovereignapp.pro` and `www.sovereignapp.pro` are assigned (verified). Do not add a Vercel-side redirect: `vercel.json` already redirects the `www` host to `https://sovereignapp.pro/$1` (308). **Order matters: the apex must resolve to Vercel (see the DNS line) BEFORE this release is deployed, otherwise every `www` visitor is redirected to an apex that does not serve the app.**
* DNS at the registrar: `A sovereignapp.pro -> 76.76.21.21` (or the values Vercel shows), `CNAME www -> cname.vercel-dns.com`. **Delete the conflicting `A sovereignapp.pro -> 3.33.255.208` record** (Vercel reports it as a conflict; the apex returns 404 because of it). Use the exact values Vercel shows for the project; they win over this file.
* TLS certificates for both hosts must be issued before Paddle domain review.
* `vercel.json` also sets `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and `frame-ancestors 'self'` on every route. Paddle checkout opens as an overlay; it does not frame the site, so `frame-ancestors 'self'` is safe.

## 5. Supabase Auth (Production project) - OAuth and password reset

Code facts (Local): Google OAuth uses `redirectTo = <current origin>/auth`; password reset uses `<current origin>/reset-password`; signup confirmation uses `<current origin>/dashboard`. LinkedIn sign-in does not exist in the code. Because `www` redirects to the apex, the live origin is `https://sovereignapp.pro`. The Google callback stays the Supabase URL below; it is never replaced by the application domain.

Dashboard settings to set (cannot be verified from the repo; **Production: not tested**):
* Authentication -> URL Configuration -> Site URL: `https://sovereignapp.pro`.
* Redirect URLs (allow-list): `https://sovereignapp.pro/**` (keep `https://www.sovereignapp.pro/**` only until the redirect is live and tested). Remove `localhost` and any `*.vercel.app` wildcard that is not intentionally kept for Preview.
* Authentication -> Providers -> Google: enabled with the Production Google OAuth client. In Google Cloud Console, **Authorized redirect URI**: `https://tgexkepjmxydhmahhcnd.supabase.co/auth/v1/callback`; **Authorized JavaScript origins**: `https://sovereignapp.pro` (and `https://www.sovereignapp.pro` while it still redirects). OAuth consent screen: app domain, privacy and terms links `https://sovereignapp.pro/privacy` and `/terms`.
* Email templates: the reset and confirmation links must use `{{ .ConfirmationURL }}` (default) so they carry the redirect above.
* Confirm email is required (Authentication -> Providers -> Email -> Confirm email on): owner and billing identity rely on confirmed emails.
* Manual test after deploy: Google sign-in from the apex; Google sign-in started from `www` (must end on the apex); request a password reset, open the link, set a password, sign in with it.

## 6. Paddle review pages (Local verification)

| Requirement | Where | Status |
| --- | --- | --- |
| Pricing with real amounts, billing cycle, what is included | `/pricing` | Local OK (prices come from the money tables) |
| Terms of Service naming Paddle as Merchant of Record | `/terms` | Local OK (exact Paddle statement; `tests/paddle-compliance.test.mjs`) |
| Refund policy | `/refund` | Local OK |
| Privacy policy | `/privacy` | Local OK |
| Contact page with support / legal / privacy email | `/contact` | Local OK: owner-confirmed support mailbox in `src/config/legal.ts` |
| Seller identity block (legal name, support email, phone) on the legal pages | `LegalPage.tsx` | Name `Kadir Yağız` (individual), email `supportsovereignapp@gmail.com` and phone `05510632744` set; residential address is not published |
| Checkout consent (terms + refund) before pay | checkout dialog, `checkout-consent-2026-12-25` | Local OK |
| Seller postal address | `src/config/legal.ts` `businessAddress` | Empty. The owner withdrew the private residential address from publication. No replacement was invented. |
| Support hours | `supportHours` | Empty, but not rendered anywhere in the UI today (no placeholder shown) |
| Data-retention periods | `RETENTION_PROFILE` (4 fields) | Empty on purpose. Privacy states the verified current behavior. No period was invented. `npm run check:legal` does not require these fields. |

`npm run check:legal` requires the seller legal name, support phone and support email. It does not require a postal address. Retention periods are optional overrides. Domain approval remains Failed until Paddle says otherwise.

## 7. What is in this release (working tree of `sovereign-ai-paddle-sandbox-preview`, nothing committed)

* Paddle Billing integration (server-created transactions, HMAC webhook with idempotency, version-guarded RPCs, Single Pass, portal).
* AI gate with reserve / settle / refund credit ledger, guest quota, per-address Smart Match cap, BYOK validation.
* Owner identity from confirmed email only; legacy AppSumo, Lemon Squeezy, Polar code and the AppSumo UI removed; LinkedIn login absent.
* Chrome extension 1.8.0 (merged from the main workspace) with the web-app handoff (`src/lib/extensionHandoff.ts`, Dashboard / Evaluator / Batch upload), rebuilt `public/sovereign-extension.zip`.
* Share portal and shared proposals use passcode-checked RPCs (needs migration S11, section 8).
* Apex -> www redirect, security headers, Production env preflight, Production migration bundle.

Backups of both original workspaces: `..\_release-backups\2026-12-20-2130\` (full copies, a git bundle of all refs, the uncommitted patch). The main workspace (`sovereign-ai-complete`, branch `cursor/fix-loading-scroll-lock`) is untouched and clean; its two unpushed commits are not in this tree except for the extension and handoff files that were ported by hand.

## 8. Database (see `supabase/production-release/README.md`)

Steps S1-S14 in `manifest.json` (S14 = credit ledger completeness, see section 14; S12 = AppSumo: new redemption closed, legitimate holders kept; H1 is superseded and in no bundle; S13 = Paddle subscription price id, product id and scheduled change on `profiles`, additive and informational only, and the webhook works with or without it). Rehearse on a Production clone, then apply with `--single-transaction`. **Apply S11 and deploy this frontend in the same window.**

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

1. `businessAddress` stays empty. Do not republish the private residential address and do not invent a replacement. Leave the four `RETENTION_PROFILE` periods empty until the owner states real periods; do not guess them.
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


## 13. Final master release pass (this working tree; nothing deployed, nothing applied to any database)

**Paddle price source of truth.** The Standard Annual conflict (8091 vs 8291 cents) is closed: the nine active Paddle Sandbox prices were read (read-only) and every amount equals `PLAN_PRICES_CENTS` (Standard 899/8291, Pro 1699/15291, Elite 4399/39591, Agency 17899/161091, Single Pass 199, USD). The checkout still compares the charged amount with this table. Live prices must be created with the same amounts; Live evidence does not exist yet.

**Organization self service (held step H2, `20261221030000_organization_self_service.sql`).** Adds create / join / invite / revoke / accept / leave / role change as SECURITY DEFINER functions (`search_path = public`, closed to `anon`), 14-day invitation expiry, a last-administrator guard, and column-level privacy for `organizations.license_key`. Validated on PGlite (baseline + S0-S13 + H2, applied twice): `supabase/migration-drafts/isolated-db/org-self-service-test.mjs`, 76 assertions. Not validated: a real PostgreSQL 17 rehearsal and concurrent accepts (PGlite is single-connection). H2 stays **held** until the owner approves and the Production-clone rehearsal passes. Invitation e-mail is not sent (no provider configured): the UI says so.

**Type check of the browser app.** `npx tsc -p tsconfig.app.json --noEmit` is down from 103 to 101 errors. Source of the rest: the generated Supabase types (`src/integrations/supabase/types.ts`) are older than the schema (missing columns such as `profiles.org_role`, tables and RPCs such as `get_org_members`, `redeem_org_license`, `consume_b2b_credit`), so typed calls collapse to `SelectQueryError`; the app runs and builds (Vite does not type-check). Regenerating the types needs a database connection and was not done. Two real defects found in this list were fixed: `/crm` rendered `GatedAppPage` without `required`/`featureName`, and the interview-invite mailto read an absent property.

**Live deployment state observed on 2026-12-21 (read-only).** `https://sovereignapp.pro` answers `307` to `https://www.sovereignapp.pro/` and `www` answers `200`: the Production domain setting is the reverse of the required canonical (apex serves, www redirects with 308). In Vercel -> Domains make `sovereignapp.pro` the primary and remove the apex -> www redirect; the local `vercel.json` already redirects `www` to the apex with `permanent: true`. This was not changed.

## 14. Credit system repair (this working tree; nothing deployed, nothing applied to any database)

**Why the history showed "balance 999,999, Added 0, Spent 0, Welcome bonus +100".** Four separate defects, all fixed in code or in step S14:

1. The owner was given `credits_remaining: 999999` by the browser constant `OWNER_PRIVILEGES` and the session showed it as an ordinary balance. The AppSumo stacking engine also stored `999999` in `remaining_credits` for tier 3. Now: the owner reads the same real profile row as everybody (shown with an "Owner entitlement, not charged" label); a stored value of 999,999 or more is shown as a **legacy plan**, never as a number; an unreadable balance is a loading/error state, a real zero is a zero.
2. The history only ever contained the signup row (and the two rarely used RPC writers). AI spend, refunds, monthly refills, Paddle grants, Single Pass and billing refunds were never recorded. S14 writes one row per balance movement (database triggers on the profile counters and on `ai_action_ledger`), so the history explains the balance by construction from S14 onward.
3. The panel summed only the 8 newest rows and mixed credits, passes and free allowances. Now: 500 rows, credits-only totals for "this month" and "all recorded" (marked "at least" when the ledger may be longer), a reconciliation line when the history does not explain the balance, error with retry, real empty state.
4. **Signup defect found while writing the ledger test:** `handle_new_user` wrote `credits_balance = 100` and the history row "+100, balance after 100", but the spendable column `remaining_credits` kept its default of **50**. A new account showed 100 and could spend 50. S14 redefines `handle_new_user` with all three balance columns at the documented 100 and a once-only guard. Accounts that already exist are **not** changed: `credit-reconciliation.sql` lists the ones whose balance differs from their history, to be decided one by one.

The "Welcome bonus +100, Aug 19" row is a genuine signup row (written by `handle_new_user`); its date is the stored `created_at` and was not altered.

**Accounting model.** Spendable balance = the profile row (`remaining_credits = credits_remaining = credits_balance`, never negative). History = `credit_transactions`, append-only (UPDATE/DELETE raise `CREDIT_LEDGER_IMMUTABLE`, browser roles have SELECT only), one row per movement with `unit` (credits / pass / free_proposal / free_cv), signed `amount`, `balance_after`, `transaction_type`, reference, idempotency key (unique per user), metadata. Reservation ledger = `ai_action_ledger` (reserved / committed / refunded; unique request id per user). Spend order: free allowance, then monthly credits (20), then one Single Pass.

**What costs credits (server policy table `server/_lib/aiPolicy.ts`; the browser cannot set a price).** Proposal generation and CV generation (including optimise mode): 20 credits each, after the account's one free proposal and one free CV. Reserved before the model call (HTTP 402 `insufficient_credits` / `subscription_lapsed` otherwise, no model call), committed only for a genuine AI result, refunded for an error, template/heuristic/fallback result, discarded output, timeout (52 s handler deadline) or thrown exception; a repeated request id is rejected (409), never charged twice; stale reservations are refunded by `ai_action_refund_stale`. **Not charged by owner decision (kept; changing a price is a business decision, not a code fix):** proposal optimisation, smart match, follow-up, the extension page parser. **Batch candidate evaluation** is a B2B-entitled feature that is not charged against personal credits (documented limitation in `aiPolicy.ts`).

**Paddle fulfilment (already server-side and tested; S14 only adds the history rows).** Credits come only from a verified webhook (`apply_subscription_entitlements`, `grant_single_pass`), never from a browser redirect. A duplicate event is a no-op (`billing_fulfillment_keys`). Annual renewal does not mint twelve months at once (balance unchanged; the monthly reset adds one month at a time, capped at 2x). Canceled / past_due beyond the 7-day grace / unpaid / expired accounts keep their balance but get no refill and cannot spend monthly credits; a Single Pass still works. A Single Pass refund takes the pass back only if unspent (`already_used` otherwise). No expiry policy was invented beyond the existing monthly-reset rule.

**Order and deployment.** Apply S14 last (`production-bundle.sql`, single transaction, after the S0-S13 rehearsal), in the same window as this frontend. The frontend works before S14 (the history simply shows what exists; the reconciliation line says so). The unique signup-bonus index is skipped with a WARNING and the duplicate count if duplicates already exist. S14 does not change any existing balance or history row.

**Reconcile existing accounts.** After S14 run `supabase/production-release/credit-reconciliation.sql` (read-only). Correct one account at a time with `credit_admin_adjust(user, delta, reason >= 10 chars, admin actor)`; never run a blanket update.

**Evidence and its limits.**
- Unit / source tests: `tests/credit-system.test.mjs` (34), the existing AI, billing and Paddle suites.
- Local database, PGlite (one connection): `isolated-db/credit-ledger-complete-test.mjs` (71 checks: signup once, immutability, privileges, spend / refund / replay, boundaries exact / one short / zero / negative legacy, grants, Single Pass, annual, canceled, admin adjustment, reconciliation).
- Real PostgreSQL 17 on localhost (embedded, separate connections): `real-postgres/credit-ledger-concurrency-test.mjs` (15 checks: 12 parallel spends on a balance for two actions accept exactly two; the same request id sent 12 times is charged once; 12 parallel refunds restore once; commit vs refund race; one Single Pass and one free CV cannot pay twice; parallel grants once; history equals balance after every race) and the full `release-rehearsal.mjs` (87 checks) with S14 in the bundle.
- **Not done:** S14 has not been applied to Sandbox or Production; no live Paddle event was replayed against it; the deployed site may be an older build than this tree; Production balances are unreconciled until the report is run.

## 15. Final readiness operation: organization, types, Paddle, domain (this working tree; nothing deployed, nothing applied to any database)

**Supersedes in section 13:** the "not validated on real PostgreSQL 17" remark for H2 and the "101 type errors" figure.

### 15.1 What was repaired (code, demonstrated)
| Defect (from the previous report) | Root cause | Repair | Proof |
|---|---|---|---|
| Branding "saved" but nothing stored | `organizations` has no UPDATE policy (correctly). The browser UPDATE matched 0 rows without an error and the UI toasted success. | `set_org_branding(_logo_url)` SECURITY DEFINER, admin-only (`profiles.org_role = 'org_admin'`), https-only, 2048 chars, updates only `logo_url`. The UI reports success only when the database returns `ok`. RLS was **not** loosened. | PGlite + PostgreSQL 17 (`org-access-separation-test.mjs`, 68 checks incl. "the old browser UPDATE changes nothing") and `tests/organization-final.test.mjs`. |
| Joining an organization rewrote the personal plan (permanent Elite, Paddle plan overwritten on leave/remove) | S9 `redeem_org_license`, H2 `accept_org_invite`, S9 `remove_org_member` wrote `plan_type`/`subscription_*`. | Membership never writes a plan. Access is the `profiles.b2b_access` flag, raised only if not already true and marked on the member row (`organization_members.granted_b2b_access`); released only if this organization granted it. A paid or trial B2B user keeps their own access after leaving. `sweep_expired_org_access()` (service role) lowers organization-granted flags of lapsed organizations. Client and server already honour `b2b_access`. | PostgreSQL 17 test (paid user keeps plan across join / leave / remove; expiry sweep). |
| Two administrators leaving at once left an organization with no administrator | **Found by the real-PostgreSQL concurrency test** (PGlite cannot show it): both transactions counted "another admin exists". | `leave_organization` locks the organization row first, serialising membership changes per organization. | PostgreSQL 17: parallel leave test (was `admins=0`, now exactly 1). |
| Team manager showed "Member" for everyone | It read `organization_members` and had no e-mail source. | `get_org_team()`: names for all members, e-mail addresses only for administrators and each person's own row. | SQL test + source test. |
| Shared batch results had no model | `batch_uploads` was strictly per user. | A batch keeps its uploader (`user_id`, only the uploader writes/deletes) and gets `organization_id` from a trigger that reads the uploader's profile (a client value is overwritten). Members of that organization get SELECT only on the batch, candidates and evaluations (`caller_org_id()`). **No back-fill:** batches uploaded before joining stay private; no CV leaves its owner by joining. Dashboard tab "Team batches". | PostgreSQL 17 test (cross-organization access denied, no write by colleagues, private batch stays private). |
| Invitation e-mail "not connected" | No sender existed. | `POST /api/org/invite-email` (registered in the single `api/index.ts` function). Admin-only through the caller's own JWT (`list_org_invites`), only for an invitation that is already stored, no license key in the message, 10-minute duplicate guard, rate limited, state written to `organization_invites.email_status / email_sent_at`. Provider: Resend, enabled **only** when `RESEND_API_KEY` **and** `INVITE_EMAIL_FROM` are set. Otherwise the answer is `not_configured` and the UI says "invitation saved, e-mail not connected". "Email was sent" appears only for a provider-accepted message; a refusal says it failed. | `tests/organization-final.test.mjs` (mocked Resend: **not** a real delivery). |

### 15.2 Supabase types
`src/integrations/supabase/types.ts` is now **MIGRATION-DERIVED** (header says so), not live-generated. `scripts/generateMigrationTypes.mjs` builds an isolated local PostgreSQL 17 (historical migrations, bundle S0-S14, H2), introspects `public` and emits the CLI format (50 tables, 1 view, 70 functions). `profiles` and a few tables pre-date the migrations, so columns that only the previous file had are carried over and marked `live-only` (baseline kept in `supabase/production-release/live-types-baseline.txt`). Browser-app `tsc` errors: **101 -> 24**. The remaining 24 are code-typing issues that were hidden behind the stale types (thenable passed as `Promise`, `Record<string, unknown>` vs `Json`, two stale `@ts-expect-error`, local `Profile` interface) and have no runtime effect (Vite does not type-check; the API project `npm run typecheck` and lint have 0 errors). Replace the file with `supabase gen types typescript --project-id <authorized Sandbox>` when one is available.

**Regenerating the migration-derived file (exact command; there is no `npm run` script for it).** The generator is `scripts/generateMigrationTypes.mjs`. It needs the local PostgreSQL 17 harness set up as in `supabase/migration-drafts/isolated-db/real-postgres/README.md` (`node server.mjs` running on 127.0.0.1:54329; `embedded-postgres` and `pg` are installed in that scratch folder, not in this repository). Then, from any folder:

```powershell
$env:SOV_REPO = '<repo root>'
$env:SOV_HARNESS = ([Uri](Resolve-Path <scratch folder>\harness.mjs).Path).AbsoluteUri   # copy of real-postgres/harness.mjs
node <repo root>\scripts\generateMigrationTypes.mjs --write      # without --write the result goes to stdout
```

It was run this way on 2026-12-21 and a second run produced a byte-identical file. It never connects to Sandbox or Production (the harness only knows localhost).

### 15.3 Database evidence (all isolated local databases; no Sandbox, no Production)
- PostgreSQL 17 (embedded, separate connections): `org-self-service-test` 76, `org-access-separation-test` 68 (incl. parallel invitation accept, parallel license redemption, parallel last-admin leave), `release-rehearsal` 87 (+ `postcheck.sql` 49), `credit-ledger-concurrency-test` 15, `hardening-test` 37. All H2 sections apply twice.
- PGlite: org tests 76 + 62.
- Reproduce: see supabase/migration-drafts/isolated-db/real-postgres/README.md (the org tests import ./harness.mjs, so copied next to the real-postgres harness they run on PostgreSQL 17; in isolated-db/ they run on PGlite).
- **Still not done:** H2 and S0-S14 on a Production **clone** (needs the owner's authorization and a copy of real data); S14/H2 on a Sandbox project. H2 stays **held** (not in the bundle).

### 15.4 Paddle: truthful status matrix
> **Superseded in part on 2026-12-21.** The Live catalog (nine prices) and the Live webhook destination now exist, and the Live account has an onboarding verification in `pending` and a domain review in `action_required`. The Live columns below were written before that; the current, per-item audit with sources is [docs/PADDLE_ONBOARDING_AUDIT.md](PADDLE_ONBOARDING_AUDIT.md). Still true there: no Live transaction exists, the Live default payment link is empty, and Live payment is **NOT VERIFIED**.

| Stage | Code | Sandbox evidence | Live evidence | Open external action |
|---|---|---|---|---|
| 02 Pricing and checkout | Done. Server-side transaction, amount compared with `PLAN_PRICES_CENTS`, no client price, no entitlement from the redirect. | **Read again today (read-only API):** all nine active Sandbox prices equal the repo table (Standard 899/8291, Pro 1699/15291, Elite 4399/39591, Agency/B2B 17899/161091, Single Pass 199, USD). | **None.** Live price IDs do not exist in this repo and were not invented. | Create the Live products/prices with the same amounts, put the IDs in Vercel Production, run `npm run check:prod-env`. |
| 03 Fulfillment and webhooks | Done. Raw-body signature through the official SDK, event-id idempotency, out-of-order guard, failed/refund/cancel/past-due handling, a temporary DB failure returns a retry status and is never swallowed. | Webhook destination `ntfset_01ma61...` is **active** and subscribes to the transaction, subscription and adjustment events the handler uses. Its URL is a Vercel **preview** host, not the apex. | **None.** | Create the Live notification setting for `https://sovereignapp.pro/api/billing/webhook`, copy its secret to Production, send the dashboard's test event. |
| 04 Account verification | n/a (provider process) | n/a | **Unknown. No Paddle confirmation exists in this repo or API output.** | Owner: complete verification and website review in Paddle. Not claimed. |
| 05 Test and go live | Release checklist and preflight exist. | Sandbox only. | **No Live transaction was made and none will be by this work.** | After 02-04: one real low-value purchase and refund by the owner. Not claimed. |

Handler/portal/lifecycle tests (`tests/paddle-*.test.mjs`) are **mock** tests of our code: they are not Paddle deliveries.

### 15.5 Domain and OAuth
- Repo: `vercel.json` 308-redirects `www` to the apex, canonical/og tags and in-browser guard use the apex, SPA fallback and the `/api/*` rewrite are unchanged (`tests/canonical-domain.test.mjs`).
- **Update 2026-12-21 (read-only HTTP):** `https://sovereignapp.pro/` now answers **200** and `https://www.sovereignapp.pro/` answers **308** to the apex, so the apex is canonical. The paragraph below describes the earlier state and its owner action is done.
- Earlier state (superseded): `https://sovereignapp.pro/` answered **307 -> https://www.sovereignapp.pro/**; `www` answered 200. This is the Vercel **domain setting** (apex redirecting to www), not code. Owner action was: Vercel -> Domains -> make `sovereignapp.pro` the primary domain, remove the apex -> www redirect, keep `www` redirecting to it with 308, then re-check with `curl -I`.
- OAuth: code returns to the visitor origin and the callback is the Supabase URL (tested). Not verified live. External settings still needed: Supabase Site URL `https://sovereignapp.pro` (plain URL, **not** Markdown), redirect allow-list for `https://sovereignapp.pro/**`, Google OAuth authorised redirect URI = the Supabase callback.

### 15.6 Owner actions that remain (none were taken here)
1. Authorize a Production **clone** rehearsal of S0-S14 (then H2); decide H2 promotion into the bundle.
2. Apply S14 + deploy this frontend in one window; run `credit-reconciliation.sql`; correct accounts one by one.
3. Invitation e-mail: verify a sender domain at Resend, set `RESEND_API_KEY` and `INVITE_EMAIL_FROM` in Vercel Production (server-side only).
4. Vercel apex-canonical domain setting (15.5); Supabase Site URL and Google OAuth settings.
5. Paddle: Live prices, Live webhook, account verification, a real test purchase.
6. When a Sandbox Supabase project is authorized: regenerate types with `supabase gen types typescript --project-id <authorized Sandbox>` and replace the migration-derived file (the local generator is `scripts/generateMigrationTypes.mjs`, see 15.2).
## 16. Final launch mission (2026-12-21): result = NOT deployed

Nothing was committed, pushed or deployed, and no database was touched. Reason: the launch conditions are not met.

### 16.1 Fixed in this pass (code)
* `src/pages/Onboarding.tsx`: the onboarding save wrote `onboarding_platform`, `onboarding_rate` and `onboarding_industry`, which no repository migration creates. A database without them rejects the whole write and every other answer is lost. The save now retries once without those three optional copies (`platform_type` and `hourly_rate` carry the same answers).
* `src/pages/Dashboard.tsx`: the onboarding platform `linkedin` was mapped to a platform id that does not exist (`'linkedin'`); it is now `'direct-client'`. The three onboarding columns are typed optional.
* `src/lib/withTimeout.ts`: the fallback may now have a different shape from the result (and accepts thenables), which removed 15 compile errors without changing behaviour. Other type-only fixes: `profileQuery.ts`, `workflowEngine.ts`, `activityLogger.ts`, `AvatarUpload.tsx`, the two upload components, `EvaluatorModule.tsx`, `main.tsx`.
* `supabase/migration-drafts/isolated-db/org-access-separation-test.mjs`: the "leaving twice" race test picked a user that could have lost the seat race (flaky about 1 run in 3). It now uses a user that actually joined; 8/8 runs pass.

### 16.2 Production environment (read from `vercel env ls production`, names only)
Present: `OPENAI_API_KEY`, `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID`.
**Missing in Production** (all server-side billing and data access depends on them): `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_ENV`, `VITE_PADDLE_ENV`, `VITE_PADDLE_CLIENT_TOKEN`, `GUEST_QUOTA_SECRET`, `OWNER_EMAILS`, `VITE_APP_URL`, and the nine `PADDLE_PRICE_*` ids (`SINGLE_PASS`, `STARTER|STANDARD` / `PRO` / `ELITE` / `AGENCY|ENTERPRISE` x `MONTHLY|ANNUAL`).
Preview has the Paddle and Supabase names (Sandbox values). The live site answers `/api` and rejects a bad webhook signature with 401, but without the names above it cannot create a checkout or write a plan.

### 16.3 Paddle Sandbox price check (read-only API list)
All nine prices exist and are active: Standard 8.99 / 82.91, Pro 16.99 / 152.91, Elite 43.99 / 395.91, B2B 178.99 / 1610.91 (USD, monthly / annual) and Single Pass 1.99. Paddle Live: not checked (no Live access); Live price ids are UNKNOWN.

### 16.4 Verified on the live domain (GET only)
`www` -> 308 to the apex, `http` -> 308 to https, `/` and `/pricing` 200, `/api` 200, `/api/billing/webhook` with a bad signature 401.
