# Paddle domain forensics, 2026-12-23

Read-only. No Paddle Live write, domain resubmission, account change, DNS change, or Production database change was made.

## Verified Live status

Environment was confirmed from the Paddle API root before any other read: `production`, account `slr_01m9vdpg0gtry0fnp5xxnpa6t1`, read-only OAuth permissions including `checkout_domain.read`, `verification.read`, `account.read`, and `product.read`.

| Record | Value |
|---|---|
| Checkout domain | `sovereignapp.pro` |
| Domain id | `chedom_01maj3tvtr1ba7r9bvq6r2qdrv` |
| Status | `rejected` |
| Apple Pay | `unverified` |
| Created | 2026-12-23T18:50:19.352291Z |
| Updated | 2026-12-23T19:20:51.810675Z |
| Previous domain id `chedom_01ma8kg380f8kd93fv8rr6x82n` | not found |
| Latest domain verification | `slrvrf_01maj3tw4brqktm74dd7mm3cds`, type `domain`, status `failed`, step `automated_review` failed at 2026-12-23T19:20:51.823432Z |
| Earlier domain verification | `slrvrf_01ma8mcyk2eqpx13p60hwensd2`, status `failed` |
| Onboarding verification | `slrvrf_01m9vdq45f4tshrx5825q741ca`, status `pending`; `account_setup` completed; `automated_review` still pending since 2026-12-14 |
| Default checkout URL | `null` |
| Account legal name | `Comstar Digital LABS.` |
| Account display name | `null` |
| Account website | `https://sovereignapp.pro` |
| Statement descriptor | `COMSTARDIQ` |

The API response for a checkout domain does not include a rejection reason. The reason for the 2026-12-23 rejection is therefore not verified.

The seller identity release `39afa44` was already on `origin/main`, and the production deployment `dpl_DA58wNzccXM7N7Q7rW1ZqwduJTZ6` was READY at 2026-12-23 05:11 +03, hours before this domain submission. The public homepage already showed Kadir Yağız, trading as Sovereign, when this review failed. A website that still omitted the legal seller is not a sufficient explanation of this latest rejection.

## What Paddle publishes

Domain review requires a live HTTPS site with a clear product description, pricing, features, Terms, Refund, Privacy, the legal name or sole-proprietor brand in the Terms, and an enterprise pricing document when applicable. Published rejection categories are: the product is outside the Acceptable Use Policy; the domain was flagged as high risk; or Paddle asked for more information and received no response. The AUP last updated 13 April 2026 restricts human services, job boards, advertising and marketing services, and automated decision-making or categorization of people.

## Confirmed mismatches that the website cannot fix

* The Live account legal name is still `Comstar Digital LABS.` The website legal seller is Kadir Yağız, trading as Sovereign.
* The Live statement descriptor is `COMSTARDIQ`.
* Live product descriptions still say, among other claims, `Try once, get hired.`, `unlimited`, and for the B2B plan `recruitment and candidate evaluation`, `rank up to 3,000 resumes`, and fraud detection. Those catalog texts were not changed.
* Live prices still match the repository amounts. Price ids were not changed.

## Local website corrections in this release

These are presentation and crawlability fixes. They do not approve the domain and they do not change the Paddle account.

* The public match checker is labeled as a document comparison. The free tool itself is unchanged.
* Programmatic pages that used hiring-outcome URLs are removed from the sitemap and marked `noindex`. The pages remain reachable and now describe document comparison instead of a sample hiring score.
* `/fit-score` and `/proposal-checker` are prerendered so a reviewer who does not run JavaScript can still read what the tool is.

## Owner actions

1. In Paddle, open the rejection email for the 2026-12-23 domain review and record the stated reason. The API did not return it.
2. In Paddle account settings, make the legal seller name match the website: Kadir Yağız, trading as Sovereign, individual seller, Türkiye. Do not invent a company, tax number, or VAT number.
3. Change the statement descriptor only if the owner wants the card statement to match the trading name. This is an account setting.
4. Approve the exact Live product-description updates already prepared in `PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md` before any catalog write. Prices and price ids must stay unchanged.
5. After the website and account identity match, and after the rejection reason is known, resubmit `sovereignapp.pro` from Paddle website approval. Do not resubmit the same unchanged account record and expect a different result.
6. After approval, set the default payment link to the live checkout page on `https://sovereignapp.pro`. Live checkout currently has no default URL, which is expected while the domain is unapproved.
7. Complete any identity-verification step Paddle still shows. The onboarding verification is still `pending`. Business verification is not required for an individual or sole trader, according to Paddle's published account-verification pages.
