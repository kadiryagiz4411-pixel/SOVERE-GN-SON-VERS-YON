# Paddle Retain and subscription pause: owner steps (manual, in the Paddle dashboard)

Status: owner action. Nothing in this repository changes these settings, and nothing here was verified in the Paddle dashboard
(the agent has no dashboard access and made no Paddle write).

## Product decision

Sovereign offers **no subscription pause**. A customer who does not want to be charged cancels the subscription in the Paddle customer
portal and, where the published refund policy applies, asks for a refund through the documented process. Cancellation and refund stay
separate and unchanged:

| Topic | Behavior | Where |
| --- | --- | --- |
| Cancel | Stops future renewals; access continues to the end of the paid period | Terms section on cancellation; billing portal |
| Refund | Handled by the published refund policy and processed through Paddle | `src/pages/Refund.tsx`; webhook `adjustment.*` handling |
| Account pause (in app) | Stops credit-using generation (Enterprise / Agency: also document analysis), keeps credits, **never changes billing** | `manage-subscription` edge function; `aiGate.ts` `account_paused` |

## What the code does and does not do

* No code calls a Paddle pause or resume endpoint (a test scans `src`, `server`, `api`, `supabase/functions`).
* The webhook syncs whatever state Paddle reports (including `paused` and scheduled changes). If a pause is ever started on the Paddle
  side, the app follows it (access stops while Paddle reports `paused`), but the app never starts one.
* The old in-app "pause for up to N months" promise was removed: it stored a date that nothing enforced.

## Manual steps for the owner (please verify the exact menu names in your dashboard)

1. Open the Paddle dashboard (the **Live** account, when the account is approved) and look for **Retain** (cancellation flows and
   related retention features).
2. Check whether any **pause subscription** option is enabled for the customer portal or a cancellation flow. If it is, turn it off, or
   do not enable it, so that customers are not offered a pause that Sovereign's terms and product do not describe.
3. If you use a cancellation flow or survey, make sure every offer shown (discount, downgrade, pause) is one you are prepared to honor and
   that the Terms describe. If in doubt, keep cancellation immediate and simple.
4. Check the Paddle customer portal settings the same way: portal options must not offer a pause if the product does not support one.
5. Do the same in the Sandbox account first and test a cancellation with a test customer. Do not change Live settings until you have
   reviewed the exact change.
6. Record the result (date, who changed what, screenshot with no customer data) in your owner log. Mark any open item
   `OWNER INPUT REQUIRED`.

Nothing in this document means Paddle approved the website domain. The domain approval status stays **Failed** until Paddle says
otherwise.
