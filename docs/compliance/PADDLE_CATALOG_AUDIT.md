# Paddle catalog audit (Live and Sandbox), 2026-12-22

Read-only. Nothing in Paddle was changed. How it was read, honestly:

* The official Paddle CLI (v0.4.0, Windows amd64) was downloaded from the official GitHub release and its SHA-256 matched
  `checksums.txt`, but **Windows Smart App Control blocks `paddle.exe`** (the binary is not code-signed), so the CLI could not
  be run. I did not disable the security feature. See `PADDLE_CLI_OPERATIONS.md`.
* The data below was therefore read with the Paddle MCP servers already configured in Cursor, which call the same Paddle API
  with GET operations only: a **Live** connection (`auth_type: oauth`, environment `production`, read-only permissions) and a
  **Sandbox** connection (`auth_type: api_key`, environment `sandbox`). Both reported their environment from the API root
  (`GET /`), so neither was assumed.
* Equivalent CLI commands are given for every read so they can be repeated once the CLI can run.

## 1. Accounts and permissions (no credentials involved)

| | Live | Sandbox |
|---|---|---|
| Environment reported by the API | production | sandbox |
| Account id | `slr_01m9vdpg0gtry0fnp5xxnpa6t1` | `slr_01ma0wrtdrzws6cnzxap64890e` |
| Legal name held by Paddle | **"Comstar Digital LABS."** | **"Comstar Digital LABS."** |
| Account email | supportsovereignapp@gmail.com | supportsovereignapp@gmail.com |
| Website | https://sovereignapp.pro | https://sovereignapp.pro |
| Authentication | OAuth session | API key |
| Write permissions | **none** (no `product.write`, `price.write`, `customer.write`, `subscription.write`, `notification_setting.write`) | several (`price.write`, `subscription.write`, `transaction.write`, `customer.write`, ...); not used |

**Finding that needs the owner (high priority for the website review).** Paddle's account legal name is "Comstar Digital
LABS.", the repository and public pages name an **individual** seller, "Kadir Yağız" (`src/config/legal.ts`), and the Paddle
account email differs from the public contact mailbox (`kadiryagiz4411@gmail.com`). Paddle compares the website with the
verified seller. I do not know which is right and did not change either: the owner must say who the legal seller is and have
the website and the Paddle account say the same thing (see `LEGAL_AND_SELLER_OPEN_ITEMS.md`).

## 2. Live products and prices vs the repository

Repository source of truth: `src/config/money.ts` (`PLAN_PRICES_CENTS`), `src/config/pricing.ts`. All amounts are USD, tax mode
`location`, tax category `saas`.

| Plan | Live product | Status | Monthly price (Live) | Annual price (Live) | Matches repository amounts |
|---|---|---|---|---|---|
| Standard | `pro_01ma3dhk9dm6xxjd8f2gnjjhjv` "Sovereign Standart Plan " | active | `pri_01ma3dk1zqh636j7t6s6jvndeb` 899 | `pri_01ma3dmqmxggcf4c49g2e8ddwk` 8291 | yes |
| Pro | `pro_01ma3dtehwpn819cvkr2s6mc4y` | active | `pri_01ma3dw1j8sjxq1kqtqm71cz7x` 1699 | `pri_01ma3dxe27myg6gm373c2vwj9m` 15291 | yes |
| Elite | `pro_01ma3dzbpzakbp12684rqpv45p` | active | `pri_01ma3e15awk6wg29xt5332571j` 4399 | `pri_01ma3e7thv3cxmakxt3tjb6pgy` 39591 | yes |
| B2B / Agency | `pro_01ma3efjf6yk81r16bjkejpn0q` "Sovereign B2B Plan" | active | `pri_01ma3eh89jdj4ezfb88szjzk3h` 17899 | `pri_01ma3ejzcfrvvmxvabjbk698g5` 161091 | yes |
| Single Pass | `pro_01ma3erdbshwj78tkpd3xtey02` | active | one-time `pri_01ma3esmdkf7kr2jy1qyw9a6ha` 199 | n/a | yes |

* Nine active prices, five active products, no duplicates, no unmapped products or prices, every price `quantity` 1 to 999999,
  no trial periods. Checked by running the `reconcileCatalog` function of `scripts/paddleCatalog.mjs` offline against the data that was read (nine `OK` price lines per environment, no `ERROR` line).
* Sandbox holds the same nine amounts on five products (ids in `scripts/paddle/proposedDescriptions.mjs`).
* **Not verifiable from here:** that the `PADDLE_PRICE_*` variables in Vercel Production contain exactly these Live price ids. The
  variables were not read (they are secrets of the hosting account). `scripts/checkProductionEnv.mjs` is the existing check for
  that; compare the ids above with it.

## 3. Mismatches

Operation types: **read-only** = GET; **mutating** = PATCH/POST (none performed).

| # | Resource | Current Paddle value | Actual repository behaviour | Proposed value | Reason | Operation to change |
|---|---|---|---|---|---|---|
| 1 | Live B2B product description | "Process and rank up to 3,000 resumes per month with priority high speed processing" | no monthly document cap; nothing is ranked; no priority queue exists; limits are 2,000 files per upload, 50 CVs per file, 30 analyses/min/user, 6 multi-CV requests/10 min/user, queue cap 2,000 | text in `PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md` | unsupported claims and a ranking claim on a product that must not rank | mutating: `PATCH /products/pro_01ma3efjf6yk81r16bjkejpn0q` `{"description": ...}` (CLI: `paddle products update`) |
| 2 | same | "Detect fraudulent claims, exaggerated qualifications" | no fraud or authenticity detection; reports list what a document states | removed | claim about people the product does not make | same operation as 1 |
| 3 | same | "live client sharing, and instant approval portals" | share links are read-only; client approve / reject is retired | "Read-only report links you can share and close" | no approval function exists | same operation as 1 |
| 4 | same | "Enjoy unlimited resume optimizations, unlimited cover letters" | 20 credits per AI action, 10,000 credits/month | credits stated | "unlimited" contradicts the credit rules in the Terms | same operation as 1 |
| 5 | same | "unused credits rollover ... pause your subscription" | rollover only on annual billing (up to 2x); an in-app pause does not stop Paddle billing | exact credit rule and pause note | consumer-facing accuracy | same operation as 1 |
| 6 | Live Elite, Pro, Standard descriptions | "unlimited" (Pro, Elite), "Unused credits rollover to the next month" and "Pause subscription guarantee" (all three) | as in 4 and 5; Standard has 500, Pro 2,500, Elite 5,000 credits | corrected texts | same | `PATCH` each product, see proposed file |
| 7 | Live Single Pass description | "Try once, get hired." | covers one AI generation with PDF export; no outcome is guaranteed | corrected text | outcome promise | `PATCH /products/pro_01ma3erdbshwj78tkpd3xtey02` |
| 8 | Live Standard product name | "Sovereign Standart Plan " | public name "Standard" (the pricing page now uses the same name; the earlier "Starter" card label was removed on 2026-12-22) | "Sovereign Standard Plan" | typo, trailing space, shown in checkout | optional, separate approval: `PATCH /products/pro_01ma3dhk9dm6xxjd8f2gnjjhjv` `{"name": ...}` |
| 9 | Price names/descriptions on Live | "Annualy Subscription", "Standart" | n/a | spelling fixed | cosmetic | optional, separate approval: `PATCH /prices/{id}` with `name` / `description` only. **Never** the amount |
| 10 | Sandbox B2B and Elite descriptions | same stale text; Elite also lists a priority queue | as above | same corrections | keep Sandbox equal to the corrected Live text | `PATCH` in Sandbox first (safe place to test) |
| 11 | Live notification destination | one active destination "Sovereign Webhoook" at host `sovereignapp.pro`, 58 subscribed events (the response lists 1 of an estimated 2) | `scripts/checkPaddleSandbox.mjs` `REQUIRED_EVENTS` (14 events) are all inside the subscribed set in Sandbox | none | informational. The Live destination's exact path and secret were not inspected | read-only |

Everything in rows 1 to 7 is a **description** change. No price, price id, amount, interval, currency, tax category or status
differs from the repository, so no price work is proposed.

## 4. Website approval and account verification (read-only)

| Resource | Live | Sandbox |
|---|---|---|
| Checkout domain `sovereignapp.pro` | `chedom_01ma8kg380f8kd93fv8rr6x82n`, status **`rejected`**, Apple Pay `unverified`, created 2026-12-20, last updated 2026-12-22T01:43Z | `chedom_01ma0ws3y5z60rw5a1f30z2d12`, status `approved`, Apple Pay `verified` |
| Verification of type `domain` | `slrvrf_01ma8mcyk2eqpx13p60hwensd2`, status **`failed`** (one step, failed), created 2026-12-20 | none |
| Verification of type `onboarding` | `slrvrf_01m9vdq45f4tshrx5825q741ca`, status `pending`: one step completed, one step **pending** since 2026-12-14 | `slrvrf_01ma0wsd7844fpg4gwn0dwvgpr`, `pending`, two steps pending |

The owner sees "Failed" in the dashboard; the API says the domain is `rejected` and the domain verification is `failed`.
The step keys are redacted by the tool, so the **reason** for the rejection is not available through the API read here.
The onboarding verification still has a pending step: whatever it is may be linked to the seller identity question in
section 1, but that is not stated by the API and I do not assume it.

What the API and CLI can and cannot do about this: see `PADDLE_CLI_OPERATIONS.md`, section 5.
