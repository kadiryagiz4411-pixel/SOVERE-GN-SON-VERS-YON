# Affiliate / referral program: retired

The owner discontinued the affiliate and referral program. Sovereign no longer offers, advertises, operates or creates affiliate or referral commissions. This note records what was switched off, what was kept, and what still needs the owner.

## Status

| Layer | State |
| --- | --- |
| Website, navigation, dashboard, settings, sitemap, translations | Program removed. `/affiliates` and `/ref` redirect to the home page. |
| Referral capture (`?ref=`, `?aff=`, `?via=`, `affiliate_ref` in local storage) | Removed. Signup no longer sends or stores a referral code. A leftover `affiliate_ref` key is deleted at signup. |
| Checkout | No affiliate parameter is added to checkout links and no `referred_by` is sent to Paddle as `custom_data`. Plans, prices, entitlements and webhooks are unchanged. |
| `POST/GET /api/affiliate/me`, `/api/affiliate/track` | Answer **410** `program_retired` to everyone. They read and write nothing. |
| `supabase/functions/process-referral` | Already closed (410). Kept as a closed endpoint. |
| Commission creation | No application code creates commissions (the processor webhook that did it was removed earlier). Nothing in the code can create one now. |
| Payouts | The repository never contained payout automation or a scheduled job for affiliates. Nothing to disable. Payouts, if any, were manual. |
| Database | **Not applied**: `supabase/production-release/affiliate-retirement/affiliate-program-retirement.sql` (rollback: `affiliate-program-retirement-rollback.sql`, same folder). It is in no migration folder and in no bundle. Until the owner applies it, the database itself still accepts direct writes from a signed-in client (see below). |

## What the draft migration does

Proven on PostgreSQL by `supabase/migration-drafts/isolated-db/affiliate-retirement-test.mjs` (25 checks, including the old behaviour before the draft and the rollback).

* Every new row in `affiliate_partners`, `affiliate_clicks`, `affiliate_commissions`, `referrals` and `affiliate_codes` is refused for every role, including `service_role`.
* The client write policies (`Partners insert own row`, `Partners update own row`, `Users can insert referrals`) are dropped, and every write privilege is revoked from `anon` and `authenticated` (SELECT stays). Before this, a partner could edit their own `commission_pct` and `lifetime_commission_usd` from the browser.
* `profiles.referred_by` is no longer recorded for new profiles and is frozen on existing ones; `reward_referral_signup()` becomes a no-op (no 50-credit bonus); the counters bumped by `handle_new_user()` are frozen. None of this raises, so signup keeps working.
* Nothing is dropped, deleted or rewritten. The owner can still `UPDATE` an existing commission (for example to mark it paid).

## Historical records (all preserved)

`affiliate_partners`, `affiliate_clicks`, `affiliate_commissions`, `affiliate_codes`, `referrals`, `profiles.referral_code`, `profiles.referred_by`, `profiles.referral_count`, `profiles.referral_reward_at`, and `credit_transactions` rows of type `referral_bonus`. The generated Supabase types and the old migrations are unchanged. These objects are now unused by the application.

Access: a partner can read only their own rows through RLS (unchanged). The owner reads everything with the service role or the SQL Editor. `supabase/production-release/affiliate-retirement/affiliate-obligations-readonly.sql` is a read-only query set for this.

## Owner action required

1. **Outstanding commissions.** Retiring the program does not cancel commissions already earned. Run `affiliate-obligations-readonly.sql` (Q1, Q2) on Production. Any row with status `accrued` is earned and not marked paid; decide whether and how to pay it. The repository cannot tell what has actually been paid outside the database.
2. **Partner communication.** Tell existing partners the program has ended and what happens to earned commissions. Nothing in the repository does this.
3. **Apply the draft migration** to the Sandbox first, then Production, after review. Until then a signed-in user can still write directly to `affiliate_partners` and `referrals` through the database API.
4. **Account deletion.** `affiliate_partners.user_id` references `auth.users ON DELETE CASCADE`, and `affiliate_commissions.partner_id` references `affiliate_partners ON DELETE CASCADE`. Deleting an affiliate's auth user would delete their commission history. Do not delete such users while obligations are open. Changing the foreign keys is a separate, owner-approved migration.
5. **Paddle.** The earlier draft reply to Paddle mentioned the program; it now says it was removed. Paddle Live was not touched.
6. **Credits already granted** by the old five-referral bonus stay as they are.
