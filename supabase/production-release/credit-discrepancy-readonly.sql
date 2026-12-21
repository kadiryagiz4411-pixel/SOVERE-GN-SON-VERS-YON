-- READ-ONLY investigation of the unresolved Production credit discrepancy (the three credit columns of two FREE accounts).
-- Safe by construction: every statement below is a single SELECT. There is no INSERT, UPDATE, DELETE, DDL, GRANT or function that writes.
-- Nothing here changes, synchronises or corrects a balance. No identifiers, e-mail addresses, descriptions or references are printed.
--
-- HOW TO RUN: Supabase Dashboard -> PRODUCTION project -> SQL Editor. Paste ONE query at a time (the editor shows only the result of the
-- last statement) and run it. Send the result tables back for analysis. Order: Q0, Q0b, Q1, Q2, Q3 (Q4 and Q5 are context).
--
-- WHAT THE RESULT DECIDES (the repository alone cannot decide it; see docs/PRODUCTION_LAUNCH_CHECKLIST.md section 5):
--   * Q2 shows a credit grant of +300 with a legitimate type             -> the 400 was granted by a recorded operation.
--   * Q2 shows no row that explains +300 and Q1 shows no AppSumo / referral / admin reason -> the 400 is UNPROVEN; classify as a data-integrity
--     issue and decide by hand (never by an automatic synchronisation).
--   * Q1 monthly_credit_limit = 400 and a past credit_reset_date           -> an old monthly reset wrote remaining_credits only.
-- Every column is read through to_jsonb(), so a column that does not exist shows NULL instead of an error; tables that do not exist are reported as ABSENT.
-- Tested on PostgreSQL 17 inside a READ ONLY transaction on a full and on a reduced schema (tests/credit-readonly-queries.test.mjs checks the text).

-- ======================================================================================================================
-- Q0: what exists (names, types, trigger and function names only)
SELECT 'column' AS kind, c.table_name || '.' || c.column_name AS item, c.data_type AS detail
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND ((c.table_name = 'profiles' AND c.column_name IN ('remaining_credits','credits_remaining','credits_balance','monthly_credit_limit','credit_reset_date','credits_reset_at','billing_period','plan_type','subscription_tier','subscription_plan','subscription_status','appsumo_tier','appsumo_plan','appsumo_codes_count','bonus_credits','free_credits_granted','single_pass_credits','free_proposals_left','free_cvs_left','is_account_paused','referral_count','role','is_admin','b2b_access','org_id','referral_reward_at','referred_by','paddle_customer_id','paddle_subscription_id','created_at','updated_at','user_id','id'))
    OR c.table_name IN ('credit_transactions','referrals','license_keys','appsumo_codes','billing_events','pending_upgrades','pending_pass_grants','trial_claims'))
UNION ALL
SELECT 'table', t, CASE WHEN to_regclass('public.' || t) IS NULL THEN 'ABSENT' ELSE 'present' END
FROM unnest(ARRAY['credit_transactions','referrals','license_keys','appsumo_codes','billing_events','pending_upgrades','pending_pass_grants','trial_claims','ai_action_ledger','credit_packages']) AS t
UNION ALL
SELECT 'trigger on profiles', tg.tgname::text, CASE WHEN tg.tgenabled = 'D' THEN 'disabled' ELSE 'enabled' END
FROM pg_trigger tg WHERE tg.tgrelid = to_regclass('public.profiles') AND NOT tg.tgisinternal
UNION ALL
SELECT 'trigger on auth.users', tg.tgname::text, 'enabled'
FROM pg_trigger tg WHERE tg.tgrelid = to_regclass('auth.users') AND NOT tg.tgisinternal
UNION ALL
SELECT 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', 'md5 ' || md5(replace(p.prosrc, E'\r', ''))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('sync_profile_credit_aliases','reset_monthly_credits_if_due','deduct_monthly_credit','consume_credit','apply_credit_change','handle_new_user','redeem_stacking_code','redeem_appsumo_code','reward_referral_signup','refresh_appsumo_monthly_credits','consume_free_allowance_for_user')
ORDER BY 1, 2;

-- ======================================================================================================================
-- Q0b: source of the credit functions that exist today (code only, no data)
SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS function_name, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('sync_profile_credit_aliases','reset_monthly_credits_if_due','deduct_monthly_credit')
ORDER BY 1;

-- ======================================================================================================================
-- Q1: the two accounts, no identifiers. Every column is read through to_jsonb(), so a column that does not exist shows NULL instead of failing.
WITH two AS (SELECT p.*, row_number() OVER (ORDER BY p.credits_remaining DESC NULLS LAST) AS who FROM public.profiles p WHERE p.remaining_credits IS DISTINCT FROM p.credits_remaining OR p.remaining_credits IS DISTINCT FROM p.credits_balance)
SELECT t.who,
  t.remaining_credits, t.credits_remaining, t.credits_balance,
  j->>'plan_type' AS plan_type, j->>'subscription_tier' AS subscription_tier, j->>'subscription_plan' AS subscription_plan,
  j->>'subscription_status' AS subscription_status, j->>'billing_period' AS billing_period,
  j->>'monthly_credit_limit' AS monthly_credit_limit, j->>'credit_reset_date' AS credit_reset_date, j->>'credits_reset_at' AS credits_reset_at,
  j->>'appsumo_tier' AS appsumo_tier, j->>'appsumo_plan' AS appsumo_plan, j->>'appsumo_codes_count' AS appsumo_codes_count,
  j->>'bonus_credits' AS bonus_credits, j->>'free_credits_granted' AS free_credits_granted, j->>'single_pass_credits' AS single_pass_credits,
  j->>'free_proposals_left' AS free_proposals_left, j->>'free_cvs_left' AS free_cvs_left,
  j->>'is_account_paused' AS is_account_paused, j->>'referral_count' AS referral_count, j->>'role' AS role, j->>'is_admin' AS is_admin, j->>'b2b_access' AS b2b_access, (j->>'org_id') IS NOT NULL AS in_organization,
  (j->>'referral_reward_at') IS NOT NULL AS referral_reward_given, (j->>'referred_by') IS NOT NULL AS was_referred,
  (j->>'paddle_customer_id') IS NOT NULL AS has_paddle_customer, (j->>'paddle_subscription_id') IS NOT NULL AS has_paddle_subscription,
  left(j->>'created_at', 10) AS created_on, left(j->>'updated_at', 10) AS updated_on
FROM two t CROSS JOIN LATERAL (SELECT to_jsonb(t) AS j) x
ORDER BY t.who;

-- ======================================================================================================================
-- Q2: balance movements of the two accounts (credit_transactions). No ids, no descriptions, no references.
SELECT x.* FROM (
  SELECT CASE WHEN to_regclass('public.credit_transactions') IS NULL THEN NULL::xml ELSE query_to_xml($q$
    WITH two AS (SELECT to_jsonb(p)->>'user_id' AS uid, row_number() OVER (ORDER BY p.credits_remaining DESC NULLS LAST) AS who
                 FROM public.profiles p WHERE p.remaining_credits IS DISTINCT FROM p.credits_remaining OR p.remaining_credits IS DISTINCT FROM p.credits_balance)
    SELECT two.who,
           row_number() OVER (PARTITION BY two.who ORDER BY j->>'created_at', j->>'id') AS seq,
           j->>'created_at' AS at, j->>'transaction_type' AS type, j->>'reference_type' AS ref_type,
           j->>'amount' AS amount, j->>'balance_after' AS balance_after
    FROM two
    JOIN public.credit_transactions t ON to_jsonb(t)->>'user_id' = two.uid
    CROSS JOIN LATERAL (SELECT to_jsonb(t) AS j) y
    ORDER BY 1, 2
  $q$, false, false, '') END AS doc
) d
CROSS JOIN LATERAL XMLTABLE('/table/row' PASSING d.doc COLUMNS who int PATH 'who', seq int PATH 'seq', at text PATH 'at', type text PATH 'type', ref_type text PATH 'ref_type', amount text PATH 'amount', balance_after text PATH 'balance_after') x
UNION ALL
SELECT NULL, 0, 'credit_transactions table does not exist', NULL, NULL, NULL, NULL WHERE to_regclass('public.credit_transactions') IS NULL
ORDER BY 1 NULLS FIRST, 2;

-- ======================================================================================================================
-- Q3: how many rows in other tables mention each of the two accounts (counts only; nothing is printed from the rows)
WITH two AS (SELECT to_jsonb(p)->>'user_id' AS uid, to_jsonb(p)->>'id' AS pid, row_number() OVER (ORDER BY p.credits_remaining DESC NULLS LAST) AS who
             FROM public.profiles p WHERE p.remaining_credits IS DISTINCT FROM p.credits_remaining OR p.remaining_credits IS DISTINCT FROM p.credits_balance)
SELECT t.name AS table_name, w.who,
  CASE WHEN to_regclass('public.' || t.name) IS NULL THEN NULL
       ELSE (xpath('/table/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I x WHERE to_jsonb(x)::text LIKE %L OR to_jsonb(x)::text LIKE %L', t.name, '%' || w.uid || '%', '%' || w.pid || '%'), false, false, '')))[1]::text::int END AS rows_mentioning_account,
  CASE WHEN to_regclass('public.' || t.name) IS NULL THEN 'table ABSENT' ELSE 'table present' END AS table_state
FROM unnest(ARRAY['credit_transactions','referrals','license_keys','appsumo_codes','billing_events','pending_upgrades','pending_pass_grants','trial_claims','credit_packages']) AS t(name)
CROSS JOIN two w
ORDER BY t.name, w.who;

-- ======================================================================================================================
-- Q4: how the same three columns look across all accounts (aggregates only)
SELECT j->>'plan_type' AS plan_type, j->>'subscription_tier' AS subscription_tier, p.remaining_credits, p.credits_remaining, p.credits_balance, count(*) AS accounts
FROM public.profiles p CROSS JOIN LATERAL (SELECT to_jsonb(p) AS j) x
GROUP BY 1, 2, 3, 4, 5
ORDER BY accounts DESC, 1, 2, 3
LIMIT 60;

-- ======================================================================================================================
-- Q5: kinds of credit_transactions rows in the whole table (aggregates only)
SELECT x.* FROM (
  SELECT CASE WHEN to_regclass('public.credit_transactions') IS NULL THEN NULL::xml ELSE query_to_xml($q$
    SELECT to_jsonb(t)->>'transaction_type' AS type, to_jsonb(t)->>'reference_type' AS ref_type, count(*) AS rows,
           sum((to_jsonb(t)->>'amount')::numeric) AS total_amount, count(DISTINCT to_jsonb(t)->>'user_id') AS accounts
    FROM public.credit_transactions t GROUP BY 1, 2 ORDER BY 3 DESC
  $q$, false, false, '') END AS doc
) d
CROSS JOIN LATERAL XMLTABLE('/table/row' PASSING d.doc COLUMNS type text PATH 'type', ref_type text PATH 'ref_type', rows bigint PATH 'rows', total_amount numeric PATH 'total_amount', accounts bigint PATH 'accounts') x
UNION ALL
SELECT 'credit_transactions table does not exist', NULL, NULL, NULL, NULL WHERE to_regclass('public.credit_transactions') IS NULL;
