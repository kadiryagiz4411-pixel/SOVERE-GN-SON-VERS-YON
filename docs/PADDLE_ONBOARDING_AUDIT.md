# Paddle onboarding items 02-05: separate audit (2026-12-21)

> **Current domain status (do not treat the dated reads below as current):** Live checkout domain approval is **Failed**. A later read-only check recorded the Live domain as `rejected` and domain verification as `failed` (`docs/compliance/PADDLE_CATALOG_AUDIT.md`). The 2026-12-21 `action_required` and 2026-12-22 `pending_review` lines in this file are historical. Sandbox `approved` is not Live approval. Nothing here claims the domain is approved.

Scope: the four stages in the repo status matrix (docs/PRODUCTION_RELEASE.md 15.4), which follow Paddle's
go-live checklist: **02** Build your pricing page and checkout, **03** Handle fulfillment and provisioning,
**04** Verify your account, **05** Test and go live.
Criteria come from https://developer.paddle.com/build/go-live-checklist/ (read 2026-12-21). Where that page says
"confirm the exact current requirements against Paddle's guidance", this document says so too: Paddle's own
review decides, not this file.

Rules used: code existing in the repository never marks an item complete. **Technical completion** (our
code and configuration are correct and tested) is kept apart from **Paddle's external approval** (domain
review, business and identity verification, the first live payment). Dashboard status below was read through
the read-only Live and Sandbox Paddle connections on the date above; nothing was written there, no Live secret
was added to Vercel, nothing was deployed.

## Summary

| Item | Technical completion | Paddle's external approval | Overall |
|---|---|---|---|
| 02 Pricing page and checkout | Code complete and tested. Live configuration **incomplete** (default payment link empty, Live client token and API key not in Vercel) | Needs an approved checkout domain first | **NOT COMPLETE** |
| 03 Fulfillment and provisioning | Code complete and tested. Live destination exists; Live signing secret in Vercel **NOT VERIFIED** (rotation owed) | None needed | **NOT VERIFIED in Live** |
| 04 Verify your account | Website content includes the owner-supplied seller postal address; domain approval is still external | Onboarding verification `pending`; domain review `pending_review` (was `action_required`, re-read 2026-12-22) | **NOT COMPLETE (external)** |
| 05 Test and go live | Preflight and runbook exist | Blocked by 02-04; no Live transaction was ever made | **NOT STARTED** |

### Re-check 2026-12-22 (read-only Live and Sandbox connections, nothing written)

- **Sandbox prices:** all nine active prices match the repo money table (Standard 899 / 8291, Pro 1699 / 15291, Elite 4399 / 39591,
  Agency 17899 / 161091, Single Pass 199), USD, tax mode `location`. Sandbox checkout domain `sovereignapp.pro` is `approved`, Apple Pay `verified`.
- **Sandbox webhook:** `ntfset_01ma61vwh...` is active and now points at the branch alias
  `…git-3188a3-kadiryagiz4411-2809s-projects.vercel.app/api/billing/webhook` (previously an old alias). It is subscribed to every event the handler uses
  (`transaction.paid/completed/payment_failed`, `subscription.*`, `adjustment.*`, `customer.*`). A real delivery to the current Preview was not observed.
- **Live prices:** nine active prices, same amounts as the catalog (899 / 8291, 1699 / 15291, 4399 / 39591, 17899 / 161091, 199).
- **Live domain `sovereignapp.pro`:** status `pending_review` (changed from `action_required`); Apple Pay `unverified`. The `domain` verification is `in_progress`
  (step `automated_review` in progress); the `onboarding` verification is still `pending`. Default payment link is still empty.
- **Live webhook:** `ntfset_01mab7mr6...` active at `sovereignapp.pro/api/billing/webhook`, 58 event types. The Live secret match in Vercel is still **NOT VERIFIED**.
- **Pricing page:** now also shows a per-location "Checkout total" from `Paddle.PricePreview()`, see item 4 below.

## 02 Pricing page and checkout

**Completion criteria (official).** Client-side token (`live_` in Live) created and read from an env var; default
payment link set (a page that includes Paddle.js, own domain, not localhost, **on an approved domain in Live**, else
checkout fails with "Something went wrong"); payment methods chosen; sales tax setting chosen; balance currency set;
pricing page shows prices that match the catalog; checkout opens through Paddle.js; success handled with webhooks, not
the redirect; environment read from env and failing loudly when unset; a test purchase. In Live the checklist says: do
not take a real payment yet, only confirm checkout opens and shows the right prices.

**Dashboard status (Live, read today).**
- Default payment link: **empty** (`default_url` null). Live accepts it only on an approved domain.
- Checkout domain `sovereignapp.pro`: `action_required`; Apple Pay `unverified` (Apple Pay verification is optional).
- Payment methods: card, PayPal, Apple Pay, Bancontact enabled; others available but off. This is the owner's choice.
- Sales tax setting: `location`. All nine active prices use tax mode `location`, USD, no trial. Balance currency: USD (the only enabled one).
- Checkout features: discount codes on, marketing opt-in never, saved payment methods off.
- Sandbox (for comparison): default link points to an old Vercel preview URL (not a problem in Sandbox, which needs no approval); tax mode `location`.

**Implementation evidence.** `server/billing/checkout.ts` creates the transaction server-side and compares the amount with
`PLAN_PRICES_CENTS`; `src/lib/paddleClient.ts` only calls `Checkout.open({ transactionId })`, the `checkout.completed`
event only redirects (access comes from the webhook); `src/lib/paddleClientConfig.ts` and `server/_lib/paddleEnv.ts` fail
closed on a missing or mismatched environment or token prefix; `src/App.tsx` opens `?_ptxn=` on any route, so the default
payment link can be `https://sovereignapp.pro/pricing`. Pricing matches the Live catalog (nine prices, read earlier). No
sandbox environment call is left outside the guarded configuration.

**Missing requirements.**
1. Disclosure of currency and tax treatment on the pricing page. **Fixed in this pass**: `TAX_NOTE` on the pricing page and in
   the crawler-visible summary (prices in USD; tax included or added depending on location; Paddle shows the exact total
   before payment). Wording follows the tax mode `location` that was read from the catalog.
2. Default payment link (Live): empty. **Owner/Paddle dependent**, not settable until the domain is approved.
3. `VITE_PADDLE_CLIENT_TOKEN` (`live_...`) and `PADDLE_API_KEY` are **absent from Vercel Production** by name. Adding them is the owner-authorized stage.
4. Prices on the page were static USD from our config. **Updated 2026-12-22:** each card now also shows a "Checkout total" line for the visitor's location,
   taken from `Paddle.PricePreview()` (Paddle's own formatted strings, no arithmetic in our code; the server's Paddle totals are the fallback, and when Paddle cannot price the location the line is simply absent).
   The static USD price on the card is unchanged and still matches the catalog.
5. Paddle Retain (`pwCustomer`) is not used; it applies only if Retain is enabled. Not required.

**Safe remediation done.** Item 1 above, with a test (`tests/paddle-onboarding-audit.test.mjs`).
**Owner actions, in order.** After the domain is approved: set Checkout > Checkout settings > Default payment link to
`https://sovereignapp.pro/pricing`; create the Live client token and API key stored in Vercel (authorized stage); decide whether to keep Apple Pay, PayPal and Bancontact.

## 03 Fulfillment and provisioning

**Completion criteria (official).** Notification destination subscribed to `transaction.completed`,
`subscription.created/updated/canceled`, `customer.created/updated`; signature verified with the **raw body** and the
destination's own secret (not the API key) before processing; non-2xx on failure; respond 2xx within five seconds; idempotent,
out-of-order-safe handlers; mirror customer/subscription state and grant access for `active` and `trialing`, keep access
while a cancellation is only scheduled and while `past_due`, limit access for `paused`, revoke at `canceled`; customer portal
session created for the authenticated user from a server-resolved customer id. Live guidance also suggests allowlisting Paddle's published IPs.

**Dashboard status (Live, read earlier today).** Destination `ntfset_01mab7mr6...` active, URL
`https://sovereignapp.pro/api/billing/webhook`, subscribed to the required events and more (it also receives product,
price, payout and API-key events, which the handler safely ignores). Sandbox destination: active on a preview URL (earlier read, not re-read in this pass).
`PADDLE_WEBHOOK_SECRET` exists in Vercel Production by name; whether it equals the Live destination's secret is **NOT VERIFIED**, and the Live secret was exposed in an earlier tool output, so it should be rotated.

**Implementation evidence.** `server/_lib/paddleWebhookVerify.ts` calls the SDK's `unmarshal` over the raw text (with
rotation support); `server/billing/webhook.ts` verifies before routing, handles `subscription.*`, `transaction.paid/completed`,
`transaction.payment_failed`, `adjustment.*`, `customer.*`, uses event-id idempotency and an out-of-order guard, and returns a retry status on a temporary database failure. `server/billing/portal.ts` authenticates first and reads
`paddle_customer_id` from the user's own row. Live probes (earlier): an unsigned POST returns 401, the portal without a session returns 401. These are **our** tests and probes, not Paddle deliveries.

**Missing requirements.**
1. Live secret match in Vercel and a real delivery: **NOT VERIFIED**. Paddle's dashboard "send test event" against the Live destination is the evidence, and it only works after the Live secret is installed (owner stage).
2. Five-second response budget: no measured Live latency. The handler does a few database writes; not measured against Paddle.
3. IP allowlist: not implemented. Signature verification is the authoritative control; the IP list is defense in depth and changes over time (read from `https://api.paddle.com/ips`). Optional, left out on purpose to avoid rejecting valid deliveries.
4. Destination subscribes to many event types we do not use. Optional least-privilege cleanup in the dashboard.

**Safe remediation done.** None needed in code; added static tests pinning the verify-before-route order and event coverage.
**Owner actions.** Rotate the Live signing secret, put the new value in Vercel `PADDLE_WEBHOOK_SECRET`, send the dashboard test event, check it shows 2xx.

## 04 Verify your account

**Completion criteria (official).** An account administrator completes account setup (personal details, business details
if any, website link, what is offered); Paddle reviews the business, may ask for documents; automated review waits until at
least one domain is approved. Verified means the `onboarding` verification has status `completed`. The website needs public
terms, privacy and refund pages, prices that match the catalog, and a contact address reachable from the homepage. Business
verification does not apply to an individual seller; identity verification does.

**Dashboard status (Live, read today).**
- Onboarding verification `pending`: step `account_setup` completed (2026-12-20), step `automated_review` **pending** (never started; waiting on a domain).
- Domain verification for `sovereignapp.pro`: `action_required`; domain `action_required`, last change 2026-12-21.
- Identity verification and payout details: cannot be read through the API; **NOT VERIFIED**.

**Implementation evidence.** Legal pages, contact page, noscript product summary, seller identity (Kadir Yağız), Merchant of Record wording,
credit disclosures and the consent banner (see docs/PADDLE_REVIEW_PACKAGE.md). The private residential address is not published.

**Missing requirements.**
1. Seller postal address (`SELLER_PROFILE.businessAddress`): withdrawn from public pages by the owner. No replacement address was invented. If Paddle requires a public postal address, the owner must supply a non-residential one.
2. Current Live domain approval status is **Failed** (`rejected`). The earlier `action_required` status is historical. The rejection reason is shown only in the dashboard under Website approval.
3. Historical note: an earlier Enterprise / Agency design ranked candidates. The current local product produces document evidence reports and does not score, rank, or recommend people. Paddle may still review that plan. This file does not claim Paddle has accepted it.
4. The affiliate "earn 30% every recurring month" page was a possible referral-program concern. The program has since been retired (see docs/AFFILIATE_RETIREMENT.md).

**Safe remediation done.** All content fixes from the review package; no further code change is possible for Paddle's decision.
**Owner actions.** Do not republish the private residential address. If Paddle requires a public postal address, supply a non-residential one. Open Paddle > My account > Settings > Website approval and answer what is requested; finish identity verification and payout details; decide on Enterprise / Agency before submitting (the affiliate program is retired; earned commissions still need your decision, see docs/AFFILIATE_RETIREMENT.md); read the draft reply in the review package (not sent).

## 05 Test and go live

**Completion criteria (official).** Pre-flight: integration points at Live everywhere (Live API key, `live_` token, Live `pri_`/`pro_` IDs,
`api.paddle.com`, no sandbox environment set); checkout domain approved; onboarding verification `completed`; app deployed
on the approved domain. Then a real checkout by the owner using a 100% discount code (a real card, a $0 total), and
verify: transaction `completed`, webhook delivery 2xx, customer and subscription rows created, access granted; then clean up the test records.

**Dashboard status.** No Live transaction, subscription or discount exists for this purpose. Prerequisites 02, 03 and 04 are all open.

**Implementation evidence.** `npm run check:prod-env` (fails closed on any sandbox value; currently reports the required Production values as missing from a local shell, which only proves the checker works), `docs/PRODUCTION_RELEASE.md` runbook, environment guards. The Live Paddle connection is read-only, so the 100% discount cannot be created by this work.

**Missing requirements.** Everything: approval, Live credentials in Vercel, an approved default link, a deployed Live build, the discount, the owner's real purchase.

**Safe remediation done.** None; this item must not be forced. **Live payment: NOT VERIFIED.**
**Owner actions.** Only after 02-04 are complete and the owner authorizes the stage: create the 100% discount, make the purchase, then review the transaction, delivery log and database rows together.

## Order of remaining work (nothing below has been done)
1. Owner: do not republish the residential address; if a public postal address is required, supply a non-residential one; answer the domain review; identity and payout details; AUP decision.
2. Paddle: approve domain, then onboarding verification.
3. Owner: default payment link; rotate webhook secret.
4. **Separate authorization:** Live client token and API key in Vercel Production, redeploy.
5. Dashboard test event; then the zero-cost real purchase; then clean up.
