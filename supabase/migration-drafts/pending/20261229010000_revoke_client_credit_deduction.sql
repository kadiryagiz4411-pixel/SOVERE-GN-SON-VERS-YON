-- Applied to Production project tgexkepjmxydhmahhcnd on 2026-12-28 after a verified preflight.
-- The SQL below is unchanged from the authorized draft.
-- Lives in supabase/migration-drafts/pending so a normal migration run and the
-- production bundle manifest cannot pick it up.
--
-- Purpose: stop a signed-in browser from spending credits outside the server
-- ledger. Paid proposal and CV actions already reserve and settle through
-- ai_action_reserve / ai_action_settle (service_role only).
--
-- deduct_monthly_credit lets an authenticated caller subtract any positive
-- amount from their own monthly balance, or consume one Single Pass credit when
-- the monthly balance is below that amount. apply_credit_change lets an
-- authenticated caller subtract any amount from remaining_credits. Neither
-- function is idempotent, and the live product no longer calls either one.
--
-- This draft does not change balances, prices, plan limits or ledger rows.
-- service_role keeps EXECUTE so an operator path can still call the functions.

REVOKE ALL ON FUNCTION public.deduct_monthly_credit(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_monthly_credit(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.apply_credit_change(uuid, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_credit_change(uuid, integer, text, text, text, text) TO service_role;
