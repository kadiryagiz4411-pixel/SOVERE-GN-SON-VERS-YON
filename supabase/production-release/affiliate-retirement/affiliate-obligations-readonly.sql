-- READ-ONLY. Outstanding affiliate commission obligations after the affiliate program was retired.
-- Every statement is a single SELECT. There is no INSERT, UPDATE, DELETE, DDL or GRANT. No e-mail addresses are printed.
-- Nothing here marks a commission as paid, cancelled or changed: that is an owner / accounting decision.
--
-- (docs/AFFILIATE_RETIREMENT.md explains the context.)
-- HOW TO RUN: Supabase Dashboard -> PRODUCTION project -> SQL Editor. Paste ONE query at a time and run it.
-- Run Q0 first; if a table is reported ABSENT, skip the queries that use it (the repository does not know the Production schema).
--
-- Retiring the program did NOT cancel what was already earned. Rows below are kept exactly as they were.

-- Q0: which tables exist
SELECT t AS table_name, CASE WHEN to_regclass('public.' || t) IS NULL THEN 'ABSENT' ELSE 'present' END AS state
FROM unnest(ARRAY['affiliate_partners', 'affiliate_commissions', 'affiliate_clicks', 'affiliate_codes', 'referrals']) AS t;

-- Q1: commission totals by status (accrued = earned and not yet marked paid)
SELECT status, count(*) AS commissions, round(sum(commission_usd), 2) AS commission_usd_total,
       min(created_at) AS first_created, max(created_at) AS last_created
FROM public.affiliate_commissions
GROUP BY status
ORDER BY status;

-- Q2: what is owed per partner (partner id and code only; join auth.users yourself if you need to pay)
SELECT p.id AS partner_id, p.code, p.status AS partner_status, p.payout_mode,
       count(*) FILTER (WHERE c.status = 'accrued') AS accrued_rows,
       round(coalesce(sum(c.commission_usd) FILTER (WHERE c.status = 'accrued'), 0), 2) AS accrued_usd,
       round(coalesce(sum(c.commission_usd) FILTER (WHERE c.status = 'paid'), 0), 2) AS paid_usd,
       round(p.lifetime_commission_usd, 2) AS lifetime_commission_usd_on_partner_row
FROM public.affiliate_partners p
LEFT JOIN public.affiliate_commissions c ON c.partner_id = p.id
GROUP BY p.id, p.code, p.status, p.payout_mode, p.lifetime_commission_usd
ORDER BY accrued_usd DESC, p.created_at;

-- Q3: the date of the most recent commission (the program stopped creating new ones when the code was retired)
SELECT max(created_at) AS most_recent_commission, count(*) AS total_commission_rows FROM public.affiliate_commissions;

-- Q4: counts only, for the record (clicks, referral rows, legacy codes)
SELECT (SELECT count(*) FROM public.affiliate_partners) AS partners,
       (SELECT count(*) FROM public.affiliate_clicks) AS clicks,
       (SELECT count(*) FROM public.referrals) AS referrals,
       (SELECT count(*) FROM public.affiliate_codes) AS legacy_affiliate_codes;
