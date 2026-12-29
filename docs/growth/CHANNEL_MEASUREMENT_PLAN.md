# Channel measurement plan

Prepared 2026-12-29. Consent Mode v2 stays in place. Analytics events fire only after `readConsent() === 'granted'`. CV text, proposal text, job text, and excerpts must never be sent to analytics.

## Events

| Question | Event or source | Allowed parameters | Status |
| --- | --- | --- | --- |
| Landing page visits | `landing_page_view` on paths including `/cv-job-match`, `/fit-score`, `/tools` | path, source metadata already sanitized | `/cv-job-match` added to landing prefixes in this change set |
| Free tool starts | `cv_job_match_started` | `source=cv_job_match` | Added. No document text. |
| Free tool completions | `cv_job_match_completed` | `source`, `score_bucket`, `matched_count`, `missing_count` | Already emitted by the shared job client when a comparison returns |
| Existing overlap checker | `fit_score_checked` | score bucket and source only | Already present |
| Signups | `sign_up`, `signup_completed` | method, no email | Already present |
| Activated users | Define as a signed-in account that later completes `job_analysis_completed`, `cv_created`, or `proposal_generated` | existing safe parameters | Definition only. No new dashboard was built. |
| Paid conversions | `purchase_completed` / subscription events | server-verified only | Already documented in analytics comments. Do not infer payment from a button click. |
| Retention | `returning_user`, `repeat_cv_action`, `repeat_proposal_action` | existing | Use these as proxies. Do not invent a retention rate. |
| Referral source | `traffic_source` plus UTM parameters already sanitized | `utm_source`, `utm_medium`, `utm_campaign`, `utm_content` | Already present |

## Channel tags

Use distinct `utm_source` values only after a real visit can arrive:

- `cv-job-match` for links that open the free checker
- `extension` for store or zip install links
- `partner` plus a partner id only after that partner agrees to share a link
- directory names only after a listing is actually live

## Privacy checks before reading any report

1. Confirm the event payload contains no CV, proposal, or job text.
2. Confirm denied consent produces no analytics event.
3. Confirm a free-tool completion can be counted without storing the documents in analytics.
4. Do not join analytics rows to uploaded documents.

## What this plan does not do

It does not create fake traffic, seed reviews, or report conversion rates. No baseline numbers are stated because none were measured in this pass.
