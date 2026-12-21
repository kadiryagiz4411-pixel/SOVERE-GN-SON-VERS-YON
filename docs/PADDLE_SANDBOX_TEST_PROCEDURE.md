# Paddle Sandbox end-to-end test procedure

Sandbox only: Paddle Sandbox + Supabase Sandbox (`wnhbcljjbsmdjyyrhljd`) + a Vercel **Preview** deployment.
Never run this against Production or Paddle Live. Do not paste keys anywhere; load them from your own env file.

## 0. Preconditions (run in this order)

| # | Check | Command / place | Pass when |
| --- | --- | --- | --- |
| 1 | Sandbox database has the billing RPCs the code calls (`version_input`, `set_subscription_state`, `record_paddle_subscription_details`, `revoke_paddle_purchase`, `restore_paddle_purchase`) | `supabase db query --remote --read-only -f supabase/production-release/production-schema-check.sql` (linked to the Sandbox ref) | section `02 STEP` shows S0-S14 `PRESENT` (H2 stays held) |
| 2 | Paddle Sandbox prices and webhook destination match the code | `node --env-file=<your sandbox env file> scripts/checkPaddleSandbox.mjs --expect-url=https://<the preview you test>` | all `PASS` |
| 3 | Preview env has `PADDLE_ENV=sandbox`, `VITE_PADDLE_ENV=sandbox`, `PADDLE_API_KEY` (`pdl_sdbx_`), `PADDLE_WEBHOOK_SECRET` (secret of the Sandbox destination), `VITE_PADDLE_CLIENT_TOKEN` (`test_` token), all `PADDLE_PRICE_*`, Sandbox Supabase URL/keys | Vercel > Settings > Environment Variables (Preview) - names only | present |
| 4 | Preview deployment is reachable by Paddle (Deployment Protection must not answer the webhook with a login page) | Paddle Dashboard > Developer tools > Notifications > the destination > logs | `200` on a `transaction.updated` |

## 1. Scenarios

Test card: `4242 4242 4242 4242`, any future expiry, any CVC. Declined card: `4000 0000 0000 0002`
(see Paddle's Sandbox test payment methods). Verify each result with the query in section 2.

| Scenario | How | Expected result |
| --- | --- | --- |
| Standard monthly | Pricing > Standard > Monthly, test card | `plan_type=standard`, `subscription_status=active`, monthly credits granted once |
| Standard annual | Standard > Annual | same, `period=yearly` |
| Pro / Elite / Agency | each plan, monthly | matching tier, Agency keeps B2B access |
| Single Pass | Single Pass checkout | exactly one Single Pass credit, no subscription row |
| Failed payment | declined card, or Paddle dashboard > subscription > simulate failed renewal | no entitlement on first checkout; on a renewal `subscription_status=past_due` and the 7-day grace starts (`past_due_since` set once) |
| Canceled checkout | close the Paddle overlay | no `transaction.completed` arrives, the profile is unchanged (the transaction only stays `ready`) |
| Renewal | Sandbox subscription: dashboard > Actions > bill now (or `subscriptions.charge`) | new period start -> credits granted once for that period |
| Cancellation | customer portal or dashboard > Cancel | scheduled cancel keeps access until `canceled`, then the plan is removed |
| Refund (full) | Dashboard > transaction > Refund > full | access of that purchase is revoked; earlier credits are not clawed back; partial refund keeps access |
| Duplicate delivery | Notifications > the event > Replay | response `duplicate: true`; no second credit grant |
| Invalid signature | `curl -X POST <preview>/api/billing/webhook -d '{}' -H 'paddle-signature: ts=1;h1=00'` | `401`, nothing written |
| Guest purchase | checkout while signed out with an e-mail, then sign up with the same e-mail | purchase waits in `pending_upgrades`, is claimed by the verified account; no other account gets it |
| Customer portal | Dashboard > Billing > Manage | portal session opens (`/api/billing/portal`) |

## 2. Read-only verification query (replace the e-mail)

```sql
select p.plan_type, p.subscription_tier, p.subscription_status, p.paddle_subscription_id,
       p.remaining_credits, p.past_due_since
from public.profiles p join auth.users u on u.id = p.id
where u.email = 'test-buyer@example.com';

select event_type, count(*) from public.billing_events
where created_at > now() - interval '1 hour' group by 1 order by 1;
```

Run with `supabase db query --remote --read-only -f <file>` against the Sandbox ref only.

## 3. Automated coverage that does not need Paddle

`npm test` includes the webhook/fulfilment suites (`tests/paddle-*.test.mjs`, `tests/billing-*.test.mjs`) that replay:
completed/paid, payment failed, activation, update, cancel, pause/resume, refunds and chargebacks, out-of-order and
duplicate deliveries, invalid signatures, guest purchases and unmapped Price IDs. They run on a database mock; the SQL
behaviour is proven on real PostgreSQL 17 by `supabase/migration-drafts/isolated-db/real-postgres/*`.
