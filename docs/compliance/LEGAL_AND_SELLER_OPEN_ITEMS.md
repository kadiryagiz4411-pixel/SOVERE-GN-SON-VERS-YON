# Items that need a qualified lawyer, and seller-identity information still missing

Prepared 2026-12-22. This is a checklist, not legal advice and not a conclusion that anything is or is not compliant.

## A. Seller identity (do not invent; do not make `check:legal` pass with placeholder data)

Update 2026-12-25: the owner withdrew the private residential address from public pages. `SELLER_PROFILE.businessAddress` is empty. No replacement address, postal code, tax number or company registration was invented. If a public postal address is legally required, the owner must supply a non-residential address.

| Item | Where it goes | Status in repo | Public disclosure or private verification |
|---|---|---|---|
| Postal address of the seller | `SELLER_PROFILE.businessAddress` | empty by owner request; private residence withdrawn from publication | Not published. If a public postal address is required, owner must supply a non-residential address |
| Legal name | `legalName` | present ("Kadir Yağız"); owner to confirm it equals the government ID and the Paddle seller record | Public |
| Seller type | `sellerType` | "individual" | Public; confirm it is still true (an individual seller has personal liability and may have local tax / trader registration duties) |
| Support phone, hours | `supportPhone`, `supportHours` | phone present; hours empty (optional) | Public |
| Contact mailboxes | `contactEmail` and the three others | owner-confirmed support mailbox | Public |
| Tax or trader registration number, if the seller's country requires one to be shown | not modelled | **unknown** | Decide with an accountant whether it must be public; Paddle verification is private |
| Government ID, bank / payout details, date of birth | none | n/a | **Private**: Paddle seller verification only. Never put in the repository or on the site |
| Company registration number | none | not applicable while the seller is an individual | Public only if a company is formed |

## B. Documents that must not be presented as final

* `docs/compliance/DPA_DRAFT_FOR_LEGAL_REVIEW.md`: draft, unpublished. The Privacy Policy keeps saying no DPA is part of the
  service.
* Any statement of "GDPR compliant", "KVKK compliant" or "approved by Paddle": none exists in the product after this work, and
  none should be added.

## C. Questions for a qualified lawyer (EU / Turkey / the seller's country)

1. **Controller / processor split** for the Enterprise workspace: confirm that the customer is controller of candidates' data
   and Sovereign is processor, and that the Privacy Policy section on this says it in a way that holds up. Decide whether a
   signed DPA must exist before the plan is sold, and the form (click-through in checkout, or on request).
2. **Candidates' information duty** (GDPR Arts. 13/14, KVKK Art. 10 aydınlatma): the customer must inform candidates; decide
   what Sovereign must provide the customer to do that (a template notice?). Today the Terms only say the customer is
   responsible.
3. **KVKK specifics**: whether the owner must register in VERBİS (depends on the seller's status and data volumes); whether the
   transfers to OpenAI, Supabase and Vercel outside Turkey need explicit consent or the board's clauses / undertaking; whether
   special-category data in CVs (health, trade-union, religion, photographs) needs additional handling; the data-subject
   request procedure and response periods.
4. **GDPR specifics**: Art. 27 representative if the seller is outside the EU and serves EU customers; lawful basis wording for
   the consumer side; international-transfer mechanism for each provider; whether a DPIA is advisable for the document
   analysis feature; whether the Art. 22 position ("no automated decisions, human decides") is sufficient given AI-assisted
   reading.
5. **Employment / anti-discrimination and AI-in-hiring rules** that apply to customers (EU AI Act categories for recruitment
   tools, local employment law). The product avoids scoring and ranking; the lawyer should confirm that an extraction-and-evidence
   report is outside the high-risk category, or tell the owner what conditions apply.
6. **Retention**: the owner must choose periods (see `DATA_INVENTORY_AND_RETENTION.md`, section 2). A lawyer should say what is
   defensible for candidate documents (often short, customer-set), and whether keeping historical legacy scores is lawful.
7. **Legacy data**: whether the previously stored scores, ranks, recommendations and client decisions about people should be
   deleted, and whether customers must be notified first.
8. **Share links**: whether a link that exposes candidates' details to a third party, protected by a code and optional passcode,
   needs additional contractual wording for the customer.
9. **Cookie consent** wording and the Google Tag Manager / Ads tags (already behind a consent notice).
10. **Terms of use of the Merchant of Record**: confirm the support-responsibility wording matches the Paddle terms (Paddle
    handles customer service inquiries and returns; Sovereign handles software support).

## D. External Paddle actions (not code)

* Live product "Sovereign B2B Plan" description still contains "rank up to 3,000 resumes"-style wording in the Paddle
  dashboard: replace it with wording from `src/config/b2bLimits.ts` and the pricing page, or remove the figure. Not changed here
  (the task forbids Paddle Live changes).
* Do not tell Paddle the domain or product is "approved" until Paddle says so.
* Send Paddle the reply in `docs/PADDLE_REVIEW_PACKAGE.md` section 9 only after the owner has reviewed it and after the seller
  address is in place.

---

## E. Update 2026-12-22 (second pass): seller identity, precisely

### E1. A conflict only the owner can resolve (found while reading Paddle read-only)

| Source | Legal name / identity | Contact e-mail |
|---|---|---|
| Public website (`src/config/legal.ts`, every legal page, footer, prerendered pages) | "Kadir Yağız", **individual** seller, not a registered company | owner-confirmed support mailbox in `src/config/legal.ts` |
| Paddle account (Live and Sandbox, `GET /` account object) | **"Comstar Digital LABS."** | supportsovereignapp@gmail.com |

Paddle compares the website with the seller it verified. I do not know which is correct and changed neither. The owner has to
decide and make both sides say the same thing: either the Paddle seller details are corrected through Paddle's own process
(support or the dashboard), or the website names the entity Paddle verified. If "Comstar Digital LABS." is a registered
business, the "individual seller" statement on the site, in the Terms and in the DPA is wrong and the registration details
become public disclosure items.

### E2. Single source, public versus private

* **Public, in one place** (`SELLER_PROFILE` in `src/config/legal.ts`; every page reads it; `server/_lib/support.ts` carries the
  same support address, enforced equal by `tests/paddle-compliance.test.mjs`): brand name, seller type, legal name, postal
  address, support phone, support hours, contact / support / legal / privacy mailbox.
* **Private, never in the repository** (`SELLER_PRIVATE_VERIFICATION_ITEMS`): identity document, date of birth, tax or trader
  number, bank or payout details, proof of address. They go to Paddle's verification form only.
* **Display name** versus **legal name**: the product's brand ("Sovereign") is `brandName`; the legal name must be the verified
  one. Paddle's account shows `display_name: null`; setting it is a Paddle account action, not something this repository does.

### E3. What is genuinely required from the owner

| # | Needed | Why | Where it goes | Status |
|---|---|---|---|---|
| 1 | Which legal identity sells Sovereign (E1) | website and Paddle must match | decision, then `legal.ts` and / or Paddle | **open** |
| 2 | Postal address of the seller | public legal pages | `SELLER_PROFILE.businessAddress` is empty by owner request; no replacement was invented | **not published; owner input required only if a non-residential public address is mandatory** |
| 3 | Confirmation that "Kadir Yağız" is the legal name exactly as on the identity document (if the seller is the individual) | public legal pages | `legalName` | **open** |
| 4 | Whether to keep a personal mobile number and a personal Gmail address as public support contacts | privacy of the owner; mailbox continuity | `supportPhone`, mailbox fields | owner decision |
| 5 | Tax or trader registration disclosure, if the seller's country requires it | depends on the country | accountant | **unknown** |
| 6 | Identity document, date of birth, bank details, proof of address | seller verification | Paddle dashboard only | owner, private |

What can come from Paddle's own account verification instead of being typed by the owner: the verification process itself
(onboarding steps, one still pending on Live), the reason for a domain rejection (shown in the dashboard or by e-mail, not by
the API), and confirmation of the legal name Paddle holds. What cannot: Paddle's decision.
---

## F. Update 2026-12-22 (consolidated pre-launch run): legal documents compared with real behavior

No legal conclusion is drawn here and nothing is claimed as "compliant" or "approved". The 2026-12-22 run of `npm run check:legal` failed because the address was then empty. On 2026-12-23 the owner supplied the address; that historical failure is not the current source state.

| Topic | What the documents say | What the code does | Verdict |
|---|---|---|---|
| Account pause (Terms section 5, pricing note, FAQ, in-app modal) | Pausing the account stops generation that uses credits (Enterprise / Agency: also document analysis), keeps credits, does not stop billing; stop charges by cancelling in the billing portal | `aiGate.ts` refuses credit-spending operations with `account_paused`; `isB2BEntitled` is false while paused; `manage-subscription` changes only the profile, never Paddle; no pause end date is stored or promised | Consistent (CODE-REVIEW ONLY; the in-app flow was not exercised against a live database) |
| Cancellation and refund | Cancel any time for future renewals, access until the period ends; refunds under the published refund policy through Paddle | Portal route, webhook state sync and adjustment handling unchanged and covered by `tests/subscription-pause-removal.test.mjs` | Consistent (static / mocked) |
| Annual credits | One monthly allowance is added per processed cycle, up to 2x; months without a processed cycle are not added up; monthly plans do not roll over | `reset_monthly_credits_if_due`: monthly sets the balance to the limit, annual `LEAST(remaining + limit, 2 x limit)` when the cycle is processed | Consistent after this run's wording fix (CODE-REVIEW ONLY) |
| Job match daily access | "Daily job-analysis access subject to service fair-use controls; availability may vary" | In-memory per-instance counter (3 per day for accounts without Pro+) | Consistent; no exact number or per-account guarantee is promised |
| Multi-job workspace | Elite plan feature | Server route refuses lower plans; the ordinary proposal route is open to every plan (documented limit) | Consistent; limit stated in `docs/product/MULTI_JOB_SERVER_ENTITLEMENT_DESIGN.md` |
| OpenAI | Content is sent to OpenAI; no claim of Zero Data Retention; OpenAI's own statements are attributed to OpenAI | One provider, Chat Completions | Consistent; **no OpenAI guarantee is asserted by this repository** and none was added |
| DPA / KVKK / GDPR documents | Draft for legal review, not published; Privacy Policy says no DPA is part of the service | Unchanged | Unchanged; questions in section C remain for a qualified lawyer |
| Data processed | CV text, job text, billing identifiers | This run added no new data collection or processor | No new item for the data inventory |

Still open and owner-only: seller identity conflict (E1), confirmation that the Paddle seller record matches the published postal address, tax / trader disclosure, retention periods, legacy-score deletion,
VERBİS and transfer mechanism questions (section C), the Paddle domain approval (Failed; no approval is claimed anywhere).
