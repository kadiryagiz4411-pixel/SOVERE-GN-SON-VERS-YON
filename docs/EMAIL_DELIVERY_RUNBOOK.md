# Email delivery runbook

Project: `tgexkepjmxydhmahhcnd`
Application: `https://sovereignapp.pro`
Sender: `Sovereign <noreply@sovereignapp.pro>`
Authoritative DNS: Porkbun (`maceio/salvador/curitiba/fortaleza.ns.porkbun.com`)

This runbook does not authorize disabling email confirmation, printing SMTP passwords, or inventing DNS values.

## Current verified failure

Production signup still fails with:

`550 "The sovereignapp.pro domain is not verified. Please, add and verify your domain on https://resend.com/domains"`

Observed again on 2026-12-24. No confirmation email was accepted by Resend. No mailbox receipt exists.

## Sending paths

| Path | Transport | Current Production state |
| --- | --- | --- |
| Supabase Auth confirmation, recovery, magic link | Custom SMTP `smtp.resend.com:465`, user `resend`, TLS | Configured. Password is present. Delivery is rejected because the domain is not verified. |
| Organization invitation email | Resend API from Vercel | `RESEND_API_KEY` and `INVITE_EMAIL_FROM` are not set. The UI must say the invitation was saved and email is not connected. |
| Admin new-user notification | Resend API from the `notify-new-user` edge function | `RESEND_API_KEY` is not set on the Production project. The function skips the email. |
| Preview / sandbox Auth | Project `wnhbcljjbsmdjyyrhljd` | Custom SMTP is not configured. Preview is a separate Auth project. |

Auth confirmation remains required (`mailer_autoconfirm=false`). Site URL is `https://sovereignapp.pro`. Confirmation and recovery templates use `{{ .ConfirmationURL }}`.

## Application delivery path

Invitation, Growth, and webhook handling now go through `server/_lib/emailDelivery.ts`. A Resend HTTP success is recorded as `accepted`, not `delivered`. `POST /api/email/webhook` verifies the Svix signature and records `delivered`, `bounced`, `rejected`, or `delayed`. Production sending stays off until the sender domain is verified and the server secrets below are set.

## Public DNS observed on 2026-12-25

The same public records were observed again on 2026-12-25. Resend dashboard verification was still unavailable, and Vercel Production still had no `RESEND_API_KEY`, `INVITE_EMAIL_FROM`, or `RESEND_WEBHOOK_SECRET`. No live message was sent.

## Public DNS observed on 2026-12-24

These are public resolver results, not a Resend dashboard export. Do not treat them as proof that Resend currently expects these exact records.

| Type | Name | Observed value |
| --- | --- | --- |
| TXT | `sovereignapp.pro` | `v=spf1 include:_spf.porkbun.com ~all` |
| MX | `sovereignapp.pro` | `10 fwd1.porkbun.com`, `20 fwd2.porkbun.com` |
| TXT | `send.sovereignapp.pro` | `v=spf1 include:amazonses.com ~all` |
| MX | `send.sovereignapp.pro` | `10 feedback-smtp.ap-northeast-1.amazonses.com` |
| TXT | `resend._domainkey.sovereignapp.pro` | DKIM public key is present |
| TXT | `_dmarc.sovereignapp.pro` | `v=DMARC1; p=none;` |
| CNAME | `send.sovereignapp.pro` | none |
| CNAME | `rsend.sovereignapp.pro` | none |

Apex MX and SPF belong to Porkbun forwarding. Do not replace them with Resend receiving records.

Resend documentation says domains added after 21 August 2026 may require CNAME records instead of the TXT+MX pair. `dns.email` reports the classic TXT+MX records as present and still marks sending as "Attention needed", with the instruction to use the format shown in the Resend dashboard. The exact records Resend currently expects were not retrieved.

## What is blocked

1. Resend dashboard login is not available in this environment.
2. No Resend API key is available. The Supabase SMTP password is not a Resend API key and must not be reused as one.
3. Porkbun DNS write access is not available.
4. No controlled mailbox session is available.

## Owner action

1. Sign in to Resend and open the `sovereignapp.pro` domain Records tab.
2. Copy the exact records Resend currently shows. Do not guess CNAME targets.
3. Sign in to Porkbun DNS for `sovereignapp.pro`.
4. Add only the records Resend shows. Keep the existing apex MX and SPF records.
5. If Resend shows CNAME records on `send`, those names cannot keep the current TXT/MX records. Change only the names Resend lists.
6. Click Verify DNS Records.
7. Confirm the domain status is `verified` in Resend. Public DNS presence alone is not verification.
8. Retry a signup to a controlled mailbox and confirm the message is received, not merely accepted.

## After verification

1. Keep Auth confirmation enabled.
2. Set Vercel Production `RESEND_API_KEY` and `INVITE_EMAIL_FROM` only after the domain is verified, if invitation email should send.
3. Set Vercel Production `RESEND_WEBHOOK_SECRET` and point the Resend webhook at `https://sovereignapp.pro/api/email/webhook`.
4. Set the Production edge-function `RESEND_API_KEY` only if admin signup notification should send.
5. Re-test registration, confirmation, login, recovery, and password change with a disposable identity. Confirm a provider delivery event, not only API acceptance.
