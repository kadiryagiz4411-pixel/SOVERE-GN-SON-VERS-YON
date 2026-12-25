# Production launch checklist (no Production clone, no paid Supabase plan)

Evidence date: 2026-12-21. "Configured now" comes from `vercel env ls production` (names only, values never read) and from the public client bundle of
https://sovereignapp.pro (it contains only the Supabase project ref `tgexkepjmxydhmahhcnd`, which is Production). Nothing was changed.

## 1. Production database: replace the clone with the read-only check

1. Run `supabase/production-release/production-schema-check.sql` in the **Production** SQL Editor (instructions and decision rules: `production-schema-check.GUIDE.md`).
2. The `00 VERDICT` row and the `04 APPLICATION NEEDS` rows decide whether the new code can be deployed without migrations. No migration is applied by this checklist.

## 2. Environment variables (Vercel -> Project -> Settings -> Environment Variables -> **Production**)

Server-side values must be created as **Sensitive/Secret**. `VITE_*` values are inlined into the browser bundle at build time: they must be public values, and a change needs a **new deployment** (rebuild) to take effect.
The code never reads a name starting with `NEXT_PUBLIC_` on the server except as a fallback for the Supabase URL/anon key.

| Name | Side | Value comes from | Configured in Production now | Mandatory for launch |
| --- | --- | --- | --- | --- |
| `SUPABASE_URL` | server | Supabase Production -> Project Settings -> API -> Project URL (`https://tgexkepjmxydhmahhcnd.supabase.co`) | Yes (Secret; value not inspected). Falls back to `VITE_SUPABASE_URL`, which the live site shows is Production | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | server only, never `VITE_` | Supabase Production -> Project Settings -> API -> `service_role` (use the legacy JWT key; a new-style `sb_secret_` key is untested with this code, which sends it as a bearer token) | **No** | **Yes** (credits, billing fulfilment, webhook, org writes; the affiliate program is retired) |
| `SUPABASE_ANON_KEY` | server | Supabase Production -> API -> `anon` / publishable key | No, **but not required**: `authUser.ts:41`, `checkout.ts:42` and `status.ts:21` read `SUPABASE_ANON_KEY`, then `VITE_SUPABASE_ANON_KEY`, then `VITE_SUPABASE_PUBLISHABLE_KEY`, and use it only as the `apikey` header next to the user's own token | Optional (one of the three must hold the **Production** key) |
| `VITE_SUPABASE_URL` | client | same as `SUPABASE_URL` | Yes (live bundle points at Production) | Yes |
| `VITE_SUPABASE_ANON_KEY` | client | Production anon key | Yes (value not inspected: confirm its JWT `ref` claim is `tgexkepjmxydhmahhcnd`) | Yes |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | client | same key as above | Yes (same check) | Optional (fallback for the line above) |
| `VITE_SUPABASE_PROJECT_ID` | client | `tgexkepjmxydhmahhcnd` | Yes | No (not read by the application code) |
| `OPENAI_API_KEY` | server only | OpenAI dashboard | Yes (Production and Preview) | Yes |
| `GUEST_QUOTA_SECRET` | server | generate (below) | **No** | **Yes** (without it guest quota cookies are refused: `guestSecretStatus()` returns `missing`) |
| `OWNER_EMAILS` | server | your confirmed owner e-mail addresses | **No** | **Yes** for admin/owner features; unset means nobody is an owner (safe) |
| `VITE_APP_URL` | client | `https://sovereignapp.pro` (no trailing slash) | No | Optional (a base-URL fallback in `plans.ts:161`; `check:prod-env` warns) |
| `PADDLE_ENV` | server | the literal `production` | **No** | **Yes** |
| `VITE_PADDLE_ENV` | client | the literal `production` (must agree with `PADDLE_ENV`, otherwise the server refuses: `paddleEnv.ts`) | **No** | **Yes** |
| `PADDLE_API_KEY` | server only | Paddle **Live** -> Developer tools -> Authentication -> API keys (starts `pdl_live_`; Sandbox keys `pdl_sdbx_` are refused when `PADDLE_ENV=production`) | **No** | **Yes** |
| `PADDLE_WEBHOOK_SECRET` | server only | Paddle **Live** -> Developer tools -> Notifications -> your destination -> secret key | **No** | **Yes** (without it every webhook is refused, so nothing is fulfilled) |
| `VITE_PADDLE_CLIENT_TOKEN` | client (public by design) | Paddle **Live** -> Developer tools -> Authentication -> Client-side tokens (starts `live_`) | **No** | **Yes** (the checkout overlay refuses to start without it) |
| `PADDLE_PRICE_STARTER_MONTHLY` | server | Live price id for **Standard monthly** (`pri_...`) | **No** | **Yes** |
| `PADDLE_PRICE_STARTER_ANNUAL` | server | Live price id for **Standard yearly** | **No** | **Yes** |
| `PADDLE_PRICE_PRO_MONTHLY` / `PADDLE_PRICE_PRO_ANNUAL` | server | Live price ids for **Pro** | **No** | **Yes** |
| `PADDLE_PRICE_ELITE_MONTHLY` / `PADDLE_PRICE_ELITE_ANNUAL` | server | Live price ids for **Elite** | **No** | **Yes** |
| `PADDLE_PRICE_AGENCY_MONTHLY` / `PADDLE_PRICE_AGENCY_ANNUAL` | server | Live price ids for **B2B** (the code calls it Agency/Enterprise) | **No** | **Yes** |
| `PADDLE_PRICE_SINGLE_PASS` | server | Live price id for **Single Pass** | **No** | **Yes** |
| `RESEND_API_KEY`, `INVITE_EMAIL_FROM` | server | your e-mail provider | No | No (without them the organisation invitation screen says "not sent"; it never claims success) |
| `VITE_OWNER_EMAILS` | client | UI hint only | No | No (falls back to `OWNER_EMAILS` at build time; the server re-checks) |

Alternative names the code also accepts: `PADDLE_API_TOKEN` (API key), `PADDLE_NOTIFICATION_SECRET` (webhook secret), `PADDLE_PRICE_STANDARD_*` (instead of `STARTER`), `PADDLE_PRICE_ENTERPRISE_*` (instead of `AGENCY`), `PADDLE_PRICE_PASS`. Use the names in the table: `npm run check:prod-env` checks those.
Names that must **not** exist: any `VITE_`/`NEXT_PUBLIC_` variable holding OpenAI, service-role or Paddle API/webhook secrets (`vite.config.ts` flags OpenAI names in `VITE_` variables).
Never copy the Preview values (they are Sandbox: Sandbox Supabase and Sandbox Paddle) into Production.

### Can `SUPABASE_PUBLISHABLE_KEY` replace `SUPABASE_ANON_KEY`?
No variable named `SUPABASE_PUBLISHABLE_KEY` is read anywhere. The server reads `SUPABASE_ANON_KEY`, then `VITE_SUPABASE_ANON_KEY`, then `VITE_SUPABASE_PUBLISHABLE_KEY` (`authUser.ts`, `checkout.ts`, `status.ts`, and the same chain in `me.ts`, `opportunities.ts`, `portal.ts`, `refresh.ts`, `invite-email.ts`).
So the existing `VITE_SUPABASE_ANON_KEY` / `VITE_SUPABASE_PUBLISHABLE_KEY` already satisfy the server **if they hold the Production project's anon/publishable key**. It is only sent as the `apikey` header together with the user's own bearer token, so either key format works. The service-role key is a different key and can never stand in for it.

### `GUEST_QUOTA_SECRET` (at least 32 characters, never reused from another secret)
```powershell
# PowerShell: 48 random bytes, URL-safe base64 (64 characters). Copy it straight into Vercel; do not save it in a file or chat.
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
[Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_')
```
Or `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. The server refuses a value shorter than 32 characters or equal to another credential (`reused_credential`).

### `OWNER_EMAILS`
Comma-, semicolon- or space-separated list of full e-mail addresses, case-insensitive, for example `owner@yourdomain.com,second@yourdomain.com`. Owner rights additionally require the address to be **confirmed** in Supabase Auth. Invalid entries are ignored.

## 3. Paddle Live: what must exist (create by hand in Paddle **Live**; nothing was created)

Never copy a Sandbox `pri_`/`pro_` id into Production. Products and prices below mirror the Sandbox catalog exactly (read-only check, 2026-12-21): tax category **SaaS** (API value `saas`), price tax mode `location`, currency **USD**, no trial, quantity 1 to 999999, no price overrides, no custom data.
Amounts are the application's source of truth (`server/_lib/money.ts`) and must stay unchanged; the webhook also accepts prior annual amounts for existing subscribers.

| Live product | Live price (billing cycle) | Amount (USD) | Variable that receives the **Live `pri_...` id** |
| --- | --- | --- | --- |
| Sovereign Standard Plan | Monthly, every 1 month | 8.99 (`899`) | `PADDLE_PRICE_STARTER_MONTHLY` |
| Sovereign Standard Plan | Yearly, every 1 year | 82.91 (`8291`) | `PADDLE_PRICE_STARTER_ANNUAL` |
| Sovereign Pro Plan | Monthly | 16.99 (`1699`) | `PADDLE_PRICE_PRO_MONTHLY` |
| Sovereign Pro Plan | Yearly | 152.91 (`15291`) | `PADDLE_PRICE_PRO_ANNUAL` |
| Sovereign Elite Plan | Monthly | 43.99 (`4399`) | `PADDLE_PRICE_ELITE_MONTHLY` |
| Sovereign Elite Plan | Yearly | 395.91 (`39591`) | `PADDLE_PRICE_ELITE_ANNUAL` |
| Sovereign B2B Plan | Monthly | 178.99 (`17899`) | `PADDLE_PRICE_AGENCY_MONTHLY` |
| Sovereign B2B Plan | Yearly | 1,610.91 (`161091`) | `PADDLE_PRICE_AGENCY_ANNUAL` |
| Sovereign Single Pass | **One-time** (no billing cycle) | 1.99 (`199`) | `PADDLE_PRICE_SINGLE_PASS` |

Paddle Live settings the owner must do in the Paddle dashboard (the code cannot do them):
* **Approved checkout domain**: `sovereignapp.pro` (Checkout -> Checkout settings). The server always sends buyers back to `https://sovereignapp.pro` when `PADDLE_ENV=production`.
* **Notification destination** (Developer tools -> Notifications): URL `https://sovereignapp.pro/api/billing/webhook`, type webhook, events: `transaction.completed`, `transaction.paid`, `transaction.payment_failed`, `adjustment.created`, `adjustment.updated`, `customer.created`, `customer.updated` and every `subscription.*` event (`created`, `activated`, `updated`, `canceled`, `paused`, `resumed`, `past_due`, `trialing`). Its secret key is `PADDLE_WEBHOOK_SECRET`.
* **API key permissions**: read/write transactions, customers, subscriptions (cancel, portal sessions), read prices and products.
* A Paddle account that is verified for Live payments (business verification and payout details).
Price ids must start with `pri_`: a product id (`pro_`) is rejected by the server, and `check:prod-env` fails on it.

## 4. Release decision (no clone)

Deploy the current code to Production only when all of these hold:
1. `production-schema-check.sql` was run in Production and `00 VERDICT` is YES, **or** `04 APPLICATION NEEDS` is empty with no `INCOMPATIBLE` row and the owner accepts the `DIFFERENT` rows (see the GUIDE). If `04` lists rows, the step named there is essential: it is rehearsed and approved first, never applied blindly.
2. Every "Mandatory" variable above is set in Production, `PADDLE_ENV` and `VITE_PADDLE_ENV` are both `production`, and `npm run check:prod-env` passes with the Production values in the shell.
3. The nine Live prices exist and their ids are entered, the approved domain and the notification destination are configured.
4. Google sign-in redirect URLs in Supabase Auth include `https://sovereignapp.pro/**` (Authentication -> URL configuration), and the Google OAuth client lists the Supabase callback.
5. `npm test`, both type checks and `npm run build` pass on the commit being deployed (they do on the working tree today).

Until 1-3 are true the deployment must not start: with no service-role key and no Paddle values a deployed Production site cannot create a checkout or write a plan, and the old frontend would meet a changed database.

## 5. Unresolved Production data-integrity issue: credit columns of two profiles

**Status: UNRESOLVED. No balance was changed and none may be changed from code evidence alone.**

Observed in Production (owner-supplied result, no identifiers kept): two FREE profiles; profile 1 has `remaining_credits` 400, `credits_remaining` 400, `credits_balance` 0; profile 2 has `remaining_credits` 400, `credits_remaining` 400 -> 100 (it differs), `credits_balance` 0.

What the code proves:

* The canonical spendable balance is `remaining_credits` (then `credits_remaining`, then `credits_balance`, only when the earlier column is NULL). A stored 0 is a real 0. One rule, three identical copies (`src/lib/creditAccounting.ts`, `server/_lib/creditBalance.ts`, `supabase/functions/_shared/creditAlias.ts`), tied together by `tests/credit-alias-consistency.test.mjs`.
* Under that rule both profiles spend from **400**. The old browser code and the browser extension read `credits_remaining`, so profile 2 showed **100** there. Before the fix the extension (`server/extension/me.ts`) reported 100; it now reports the canonical value.
* Nothing in the repository sets 400 or 100 for a FREE plan: the signup trigger gives 100/100/100 (S14), `reset_monthly_credits_if_due` resets to the plan limit (FREE default 50), and 400 is only a UI fallback label. So the entitlement of profile 2 (400 or 100) **cannot be determined from code**; it needs the credit history and the customer's plan history.
* S0-S14 do not touch these rows: `credit-discrepancy-test.mjs` (real PostgreSQL 17, synthetic data) proves no balance or ledger row is written when the bundle is installed, that `credit_ledger_reconciliation()` reports the gap (service role only, read-only), that the first spend zeroes the free allowances first and aligns the aliases without hiding the historical gap, and that a replay is not charged twice.

Read-only procedure (no write, no DDL, no personal data):

1. Run `supabase/production-release/credit-discrepancy-readonly.sql` in the Production SQL Editor (one statement, `SELECT` only). It returns the columns, triggers and function definitions that exist, the two accounts (no identifiers), any `credit_transactions` for them, counts of related rows in other tables, and aggregate distributions.
2. Decide the entitlement from that evidence (ledger rows, plan history, referral or promo records). If it still cannot be proven, ask the customer's own record (support history) rather than guessing.
3. After S14 is applied, `supabase/production-release/credit-reconciliation.sql` lists the same accounts; the only sanctioned correction is `credit_admin_adjust`, one account at a time, with a written reason.

Until step 2 is answered the safe behaviour is already in the code: nothing grants, removes or rewrites credits automatically.

## 6. Release checklist (state at the commit that contains this section)

Legend: PASS = executed and verified; FAIL = executed and failed; BLOCKED = needs an owner action; NOT VERIFIED = not executed; N/A = not applicable.

| Item | Status | Evidence / next action |
| --- | --- | --- |
| Unit, integration and static tests (`npm test`) | PASS | 1039 tests, 0 failed (mocked Supabase/Paddle where stated in each file) |
| API type check (`npm run typecheck`) and app type check (`tsc -p tsconfig.app.json`) | PASS | 0 errors each |
| Lint (`npm run lint`) | PASS | 0 errors, 120 warnings (pre-existing) |
| Production build (`npm run build`) | PASS | built; generated extension files restored afterwards |
| Built bundle contains no secrets | PASS | no OpenAI/Paddle/JWT/service-role patterns in `dist`; only env-variable names appear in error text |
| S0-S14 on real PostgreSQL 17 (synthetic data) | PASS | bundle, hardening, ledger, paddle-state, concurrency, credit-discrepancy, schema-check, clone-kit, release-rehearsal suites |
| Production schema verified | FAIL | owner result: 249 objects missing, 19 baseline objects missing, S0-S14/H2 absent; the 19 names are still needed |
| Production migration approved | BLOCKED | no migration may run until the 19 baseline objects are identified, a patch is rehearsed and the owner approves |
| Credit discrepancy of two profiles | BLOCKED | section 5 |
| Sandbox verified | NOT VERIFIED in this run | earlier Sandbox catalog and transaction checks exist; nothing was re-run here |
| Vercel Production environment complete | BLOCKED | service-role key, `GUEST_QUOTA_SECRET`, `OWNER_EMAILS` and every Paddle value are missing (section 2) |
| `npm run check:prod-env` against Production values | FAIL (expected, no Production values in this shell) | 5 of 28 checks passed locally; rerun with real values |
| `npm run check:legal` | historical FAIL on the recorded run | The recorded run failed while `businessAddress` was empty. Retention fields were listed in that note; the checker itself requires seller fields, not retention periods. On 2026-12-23 the owner supplied the postal address. |
| Paddle Live catalog (9 prices) and notification destination | BLOCKED | section 3 |
| Paddle Live payment verified | NOT VERIFIED | no Live transaction was created |
| Vercel Production deployment | NOT VERIFIED | not part of this task, gated by items above |
| Dependency audit (`npm audit --omit=dev`) | FAIL (accepted, documented) | 5 findings (1 high, 4 moderate) all in the `vite-plugin-pwa -> workbox-build -> serialize-javascript/glob` build-time chain; nothing from it is shipped. The suggested fix downgrades `vite-plugin-pwa` to 0.2.1 (breaking) and was not applied |
| Google sign-in redirect URLs in Supabase Auth | NOT VERIFIED | provider settings are not changed by the repository |

## 7. Credit-account invariants covered by tests

`tests/credit-alias-consistency.test.mjs` (aliases, 0 vs NULL, 400 vs 100, conflicting aliases, negative values, strings, extension display, repo-wide guard), `credit-discrepancy-test.mjs`, `credit-ledger-test`, `concurrency-test`, `paddle-state-test` and the release bundle suites (concurrent deductions, duplicate webhooks, repeated renewals, refunds, lapsed plans, reset boundaries, Single Pass, referral and ledger reconciliation) run on PostgreSQL 17 with synthetic data. They are local tests; none touches Production.


## Launch execution log (2026-12-21)

Production Supabase `tgexkepjmxydhmahhcnd` - release bundle S0-S14 applied in one transaction (commit `9e404fa`).

- Preflight: read-only schema check (537 objects) showed 252 missing / 19 baseline objects missing; a local PG17 replica rebuilt from the real Production catalog reproduced those counts exactly and the bundle passed on it (28/28), then a rolled-back dry run on Production succeeded.
- Hosted restriction found by the first real attempt (rolled back, nothing changed): the `postgres` role may not `ALTER FUNCTION ... SET <custom GUC>`. S14 therefore carries the credit reason in `application_name = 'sovereign:<reason>'`.
- Result: S0-S8 and S10-S14 PRESENT; S9 PARTIAL only because of intentional/unused items (legacy `redeem_appsumo_code`, the `search_talent_pool` vector signature the checker cannot compare, four unused legacy AppSumo/org columns). H2 (organization self-service) remains ABSENT on purpose.
- Data: both profiles unchanged (remaining/alias/balance 400/400/0 and 400/100/0), `credit_transactions` still 3 rows, migration history still 15 rows (none written), all public tables have RLS, anon and authenticated cannot execute credit/billing RPCs.
- Recovery path: `supabase/production-release/production-pre-migration-restore.sql` (re-opens the original insecure privileges; additive objects stay).
- The unresolved 400-vs-100 profile discrepancy was NOT touched; use the read-only reconciliation report.

Vercel Production now has the nine `PADDLE_PRICE_*` ids (Live catalog, USD, no trial, location tax, saas). Still required from the owner before deploying: `PADDLE_API_KEY` (`pdl_live_...`) and `VITE_PADDLE_CLIENT_TOKEN` (`live_...`); approve `sovereignapp.pro` as a Paddle Live checkout domain; the private residential address is not published and no replacement address was invented. Support hours and retention periods remain optional and must not be invented.
