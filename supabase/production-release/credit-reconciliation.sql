-- READ-ONLY credit reconciliation report. Run it AFTER S14 (it uses the unit column and credit_ledger_reconciliation()).
-- It changes nothing, grants nothing and removes nothing. It prints counts and internal user ids only (no emails, no names).
--
--   psql "$DATABASE_URL" -f supabase/production-release/credit-reconciliation.sql
--
-- What the numbers mean
--   balance     what the user can spend now (remaining_credits = credits_remaining = credits_balance)
--   ledger_sum  the sum of that user's credits rows in credit_transactions
--   difference  balance - ledger_sum. 0 = the history explains the balance. Anything else is a balance change that was
--               never written to the history (every change before S14 except signup/consume_credit/apply_credit_change).
--
-- It is NOT an instruction to change a balance. A difference is evidence, not a verdict: the owner decides, per account,
-- whether the stored balance or the history is the truth, and records the decision with credit_admin_adjust() (see the
-- procedure at the end). Nothing here may be turned into a blanket UPDATE for every user.

\echo '== 1. accounts and balances'
SELECT count(*)                                                                         AS profiles,
       count(*) FILTER (WHERE public.billing_canonical_monthly_credits(remaining_credits, credits_remaining, credits_balance) = 0) AS zero_balance,
       count(*) FILTER (WHERE remaining_credits < 0 OR credits_remaining < 0 OR credits_balance < 0)                              AS negative_legacy_rows,
       count(*) FILTER (WHERE remaining_credits >= 999999)                                                                         AS legacy_999999_marker,
       count(*) FILTER (WHERE remaining_credits IS DISTINCT FROM credits_remaining
                           OR remaining_credits IS DISTINCT FROM credits_balance)                                                  AS alias_columns_disagree
FROM public.profiles;

\echo '== 2. ledger health'
SELECT count(*)                                                                       AS ledger_rows,
       count(*) FILTER (WHERE transaction_type = 'signup_bonus')                      AS signup_rows,
       count(*) FILTER (WHERE transaction_type = 'balance_change')                    AS unattributed_rows,
       count(DISTINCT user_id)                                                        AS users_with_history
FROM public.credit_transactions;

\echo '== 3. accounts with more than one signup bonus (S14 skips its unique index while this list is not empty)'
SELECT user_id, count(*) AS signup_rows
FROM public.credit_transactions WHERE transaction_type = 'signup_bonus'
GROUP BY user_id HAVING count(*) > 1 ORDER BY count(*) DESC LIMIT 200;

\echo '== 4. accounts WITHOUT any signup row (created before the ledger existed, or the row was never written)'
SELECT count(*) AS profiles_without_signup_row
FROM public.profiles p
WHERE NOT EXISTS (SELECT 1 FROM public.credit_transactions t WHERE t.user_id = p.user_id AND t.transaction_type = 'signup_bonus');

\echo '== 5. accounts whose balance is not explained by the history (largest differences first, at most 200)'
SELECT * FROM public.credit_ledger_reconciliation(200);

\echo '== 6. how many accounts are affected, and by how much in total (signed)'
SELECT count(*) AS accounts_with_difference,
       COALESCE(sum(difference), 0)            AS net_difference,
       COALESCE(sum(abs(difference)), 0)       AS gross_difference
FROM public.credit_ledger_reconciliation(5000);

\echo '== 7. legacy 999,999 holders (AppSumo stacking). They keep their stored value; the app shows them as a legacy plan.'
SELECT count(*) AS holders, COALESCE(max(legacy_lifetime_tier), 0) AS highest_tier
FROM public.profiles WHERE remaining_credits >= 999999;

-- ── Correction procedure (manual, one account at a time, never a batch UPDATE) ────────────────────────────────────
--  1. Pick one account from section 5. Read its history: SELECT * FROM credit_transactions WHERE user_id = '<id>' ORDER BY created_at;
--  2. Decide, with evidence (payment records, support history), what the balance should be. If the stored balance is right
--     and the history is incomplete, the history gets a correcting row; if the history is right, the balance is corrected.
--     Both are one adjustment of (target - current) credits.
--  3. Record it with an authorised administrator as the actor and a reason of at least 10 characters:
--       SELECT public.credit_admin_adjust('<user id>'::uuid, <signed delta>, 'reason with the ticket or payment reference', '<admin user id>'::uuid);
--     The function refuses a non-admin actor, a short reason, a delta over 100000 in size and a result below zero, and writes
--     an admin_adjustment row (actor and previous balance in its metadata). The ledger is append-only: a mistake is corrected
--     by a second adjustment, never by editing or deleting a row.
--  4. Re-run this report. The account disappears from section 5 when the history explains the balance.
-- Accounts created before S14 whose signup bonus was recorded as 100 while the spendable balance started at the column
-- default (50) show a difference of -50 (balance below history) until they are decided one by one.
