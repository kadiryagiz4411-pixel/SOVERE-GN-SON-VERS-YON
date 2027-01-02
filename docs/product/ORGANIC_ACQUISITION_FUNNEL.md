# Organic acquisition funnel measurement

Events are consent-gated GA4 events from `src/lib/analytics.ts`. Custom events fire only when cookie consent is granted. Proposal text, gig text, CV text, names, and emails are scrubbed.

## Funnel

1. Landing visit → `seo_landing_view` (and existing `landing_page_view`) with `landing_path` only.
2. Tool start → `free_tool_started` with `tool` id and optional `has_job` / `issue_count` metadata. Never the pasted text.
3. Tool completion → `free_tool_completed` with the same safe metadata.
4. Signup CTA → `signup_cta_clicked` with `page_path` and a short CTA label.
5. Signup → existing `signup_completed` (and `sign_up` when emitted).
6. First product action → `first_product_action` on the first CV or proposal product action after signup.
7. Paid conversion → server-verified `purchase_completed` / subscription events only. Browser code does not invent purchases.

## Tool ids

- `proposal_checker`
- `upwork_proposal_checker`
- `fiverr_gig_optimizer`

## Limits

If GTM / GA4 credentials are missing or consent is denied, these events do not fire. Do not treat a quiet dashboard as proof the funnel is broken until consent and tag loading are confirmed.
