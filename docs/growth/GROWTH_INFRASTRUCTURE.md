# Growth infrastructure

Local implementation for shareable document summaries, a free-tools directory, invite attribution, first-party conversion events, onboarding guidance, lifecycle email templates, and Agency pilot intake.

This change set does **not** apply database migrations, deploy, send email, or change Paddle, prices, credits, or `remaining_credits`.

## Architecture

- Browser pages call `/api/growth/*`.
- Those routes are registered on the single Vercel function `api/index.ts` and handled by `server/growth/router.ts`. Helpers live in `server/growth/_lib/`.
- Security-sensitive writes require a Supabase Auth bearer token verified by `server/_lib/authUser.ts`.
- Persistence is fail-closed:
  - `GROWTH_STORE=memory` works only outside `VERCEL_ENV=production`. Local `vite` enables it for development.
  - Supabase writes require `GROWTH_SUPABASE_STORE=1`, the service role key, and the additive migration.
  - If the store is missing, or any growth table is absent, status reports the feature as inactive.

Existing B2B client links at `/share/:shareCode` are unchanged.

The retired affiliate commission program stays retired. `/ref`, `/affiliates`, `/api/affiliate/me` and `/api/affiliate/track` are unchanged. The new invite flow uses `/invite/:code` and does not create commissions.

## Tables

Migration: `supabase/migrations/20261223233000_growth_infrastructure.sql`

| Table | Purpose |
| --- | --- |
| `growth_shared_reports` | Owner drafts and published allowlisted summaries |
| `growth_invite_codes` | One invite code per user |
| `growth_invite_attributions` | One qualified registration per new user |
| `growth_invite_rewards` | Eligibility record. `granted` is constrained to false |
| `growth_events` | Idempotent first-party events keyed by `event_id` |
| `growth_b2b_pilot_requests` | Pilot intake |
| `growth_email_outbox` | Lifecycle send attempts. No document text |

RLS is enabled. Browser roles cannot read or write these tables through the Data API. The server uses the service role after an explicit grant. Public report reads and owner reads go through `/api/growth/*`.

## Migration sequence

1. Review the SQL. It is additive and does not touch billing or credit columns.
2. Apply it to an isolated local PostgreSQL database.
3. Apply it to Sandbox only after owner review.
4. Apply it to Production only after owner review.
5. Set `GROWTH_SUPABASE_STORE=1` only after the tables exist.
6. Enable individual `GROWTH_*` flags after a smoke test.

Do not apply this migration from an agent session against Production (`tgexkepjmxydhmahhcnd`).

## Feature flags

All default off except the onboarding guide, which is UI-only and dismissible.

| Flag | Default | Effect |
| --- | --- | --- |
| `GROWTH_SHARE_REPORTS` | off | Create, publish, revoke and public read of shareable summaries |
| `GROWTH_INVITE_ATTRIBUTION` | off | Invite codes and registration attribution |
| `GROWTH_INVITE_REWARDS` | off | Eligibility recording only. Credits are never granted |
| `GROWTH_ANALYTICS` | off | First-party event ingest and owner metrics |
| `GROWTH_EMAIL_LIFECYCLE` | off | Outbox records. Delivery stays unsent |
| `GROWTH_B2B_PILOT` | off | Pilot form storage |
| `GROWTH_ONBOARDING_GUIDE` | on | Dashboard guide. Not a backend dependency |
| `GROWTH_STORE` | unset | `memory` for local/test only |
| `GROWTH_SUPABASE_STORE` | unset | Must be `1` before the server uses Supabase |

Client `VITE_` flags are not used as the security boundary. The UI asks `/api/growth/status`.

## Event taxonomy

Schema version 1. Names:

`landing_viewed`, `pricing_viewed`, `registration_started`, `registration_completed`, `dashboard_first_visit`, `cv_upload_started`, `cv_upload_completed`, `first_analysis_completed`, `report_generated`, `upgrade_viewed`, `checkout_initiated`, `checkout_completed`, `subscription_cancelled`, `invite_link_created`, `invite_registration_completed`, `shared_report_viewed`.

Rules:

- Browser events are accepted only with analytics consent.
- `checkout_completed` is rejected from the browser.
- Duplicate `event_id` values are stored once.
- CV text, emails and document bodies are rejected.
- A checkout start is not a paid conversion.
- Visitor totals are unavailable without a reliable source.
- MRR and verified paid conversion stay unavailable on the growth dashboard until they are read from the billing ledger.

## Invite reward rules

- A link click does not qualify.
- Qualification requires an authenticated `registration_completed` attribution.
- Self-invite by user id is refused.
- One attribution per referred user.
- Rewards are feature-flagged and still not granted.
- No client route can add credits.
- `remaining_credits` is not read or written by this system.
- Promotional credits are not added because the existing ledger has no separate safe promotional bucket, and Paddle review previously treated store credit and referral marketing as restricted.

## Privacy and security

- Sharing is optional.
- Public payloads are allowlisted and redacted.
- Raw CV files and private storage are not published.
- Public report pages are `noindex`.
- Revoked, draft, expired and unknown ids all return 404.
- Public ids are 128-bit URL-safe values.
- Owner actions check the verified user id, not a client-supplied owner id.
- Rate limits cover public reads, writes, invite preview and pilot intake.
- Admin metrics require a verified owner email.

## Environment variables

Names only:

- `GROWTH_SHARE_REPORTS`
- `GROWTH_INVITE_ATTRIBUTION`
- `GROWTH_INVITE_REWARDS`
- `GROWTH_ANALYTICS`
- `GROWTH_EMAIL_LIFECYCLE`
- `GROWTH_B2B_PILOT`
- `GROWTH_STORE`
- `GROWTH_SUPABASE_STORE`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_ANON_KEY`
- `OWNER_EMAILS`
- `RESEND_API_KEY`
- `LIFECYCLE_EMAIL_FROM` or `INVITE_EMAIL_FROM`

No secret values belong in this document.

## Email

Templates exist for welcome, first use, incomplete onboarding, completed analysis, product updates, subscription confirmation, payment failure, cancellation, invite activity and re-engagement.

Sending is not implemented as an automatic side effect. Even if Resend is configured, lifecycle mail stays unsent until an owner enables a reviewed delivery path. Invite email for organizations remains the existing `/api/org/invite-email` boundary.

## Deployment

1. Review and apply the migration on Sandbox, then Production, outside this session.
2. Confirm RLS with two test users.
3. Set server env vars. Do not put the service role key in any `VITE_` variable.
4. Enable one flag at a time.
5. Keep `GROWTH_INVITE_REWARDS` off.
6. Keep `GROWTH_EMAIL_LIFECYCLE` off until unsubscribe handling is confirmed.
7. Deploy only when the owner asks.

## Rollback

1. Turn the `GROWTH_*` flags off. Existing product routes keep working.
2. Leave the new tables in place. Do not drop them during an incident unless the owner approves a reviewed rollback.
3. Revoke published reports from `/reports` or by setting `status = 'revoked'`.
4. The retired affiliate routes do not need to be restored.

## Known limitations

- Production storage is inactive until the migration and flags are applied.
- Local `vite` uses an in-memory store. Restarting the dev server clears it.
- Same-email duplicate accounts are refused when the referrer email can be loaded from Auth. Invite codes themselves do not store email.
- Growth metrics count consented events, not all visitors.
- Verified paid conversion and MRR are not calculated on this dashboard.
- Lifecycle email is not delivered.
- Invite rewards are not credited.
- `/acceptance-score` now runs the real match checker and points its canonical URL at `/fit-score`.
