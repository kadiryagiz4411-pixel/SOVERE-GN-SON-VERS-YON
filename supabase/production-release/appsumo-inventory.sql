-- AppSumo inventory. READ-ONLY: SELECT statements only, no data is changed. Counts only: no e-mail, no name, no code value.
-- Run it on the Production clone first, then (with the owner's approval) read-only against Production, BEFORE applying S12:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/production-release/appsumo-inventory.sql
-- It tolerates any column that does not exist (it reads rows through to_jsonb), so it runs on every schema variant.
-- Holder = redeemed_by, else redeemed_by_user_id, else user_id (the three names production history used); redeemed = is_redeemed or status = 'redeemed'.
--
-- How to read the result:
--   A. issued      = codes that exist; redeemed = codes bound to a user. Redeemed codes are the evidence S12 seeds the registry from.
--   B. flagged     = profiles that merely CARRY an AppSumo flag. A flag is not proof: before S1 a signed-in user could write it.
--   C. flagged_without_code = flagged profiles with NO redeemed code. S12 keeps every row and balance of these accounts but grants
--      no lifetime rights until the owner reviews them (insert into public.appsumo_legacy_holders by hand, or leave them out).
--   D. coded_unflagged = redeemed-code holders whose profile has no flag. S12 still recognises them (the code is the evidence).
--   E. paddle_overlap = holders who also have a Paddle subscription (they keep both; the higher rank wins).

\echo '--- A. codes (counts) ---'
SELECT to_regclass('public.appsumo_codes') IS NOT NULL                                        AS codes_table_exists,
       to_regclass('public.appsumo_legacy_holders') IS NOT NULL                                AS registry_exists;

SELECT count(*)                                                                                AS codes_issued,
       count(*) FILTER (WHERE (COALESCE((to_jsonb(c)->>'is_redeemed')::boolean, false) OR lower(COALESCE(to_jsonb(c)->>'status', '')) = 'redeemed'))          AS codes_redeemed,
       count(*) FILTER (WHERE (COALESCE((to_jsonb(c)->>'is_redeemed')::boolean, false) OR lower(COALESCE(to_jsonb(c)->>'status', '')) = 'redeemed')
                          AND COALESCE(to_jsonb(c)->>'redeemed_by', to_jsonb(c)->>'redeemed_by_user_id', to_jsonb(c)->>'user_id') IS NULL) AS redeemed_without_user,
       count(DISTINCT COALESCE(to_jsonb(c)->>'redeemed_by', to_jsonb(c)->>'redeemed_by_user_id', to_jsonb(c)->>'user_id')) AS distinct_redeeming_users
FROM public.appsumo_codes c;

\echo '--- A2. codes by tier and state ---'
SELECT COALESCE(to_jsonb(c)->>'tier_level', to_jsonb(c)->>'tier', '(none)')                    AS tier,
       (COALESCE((to_jsonb(c)->>'is_redeemed')::boolean, false) OR lower(COALESCE(to_jsonb(c)->>'status', '')) = 'redeemed')                                  AS redeemed,
       count(*)                                                                                 AS codes
FROM public.appsumo_codes c
GROUP BY 1, 2 ORDER BY 1, 2;

\echo '--- B. profiles that carry an AppSumo flag ---'
SELECT count(*) FILTER (WHERE flagged)                                                          AS flagged_profiles,
       count(*) FILTER (WHERE flagged AND has_code)                                             AS flagged_with_redeemed_code,
       count(*) FILTER (WHERE flagged AND NOT has_code)                                         AS flagged_without_code,
       count(*) FILTER (WHERE NOT flagged AND has_code)                                         AS coded_unflagged
FROM (
  SELECT (COALESCE((to_jsonb(p)->>'is_appsumo')::boolean, false)
          OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_tier', '')::numeric, 0) > 0
          OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_plan', ''), '') <> ''
          OR lower(COALESCE(to_jsonb(p)->>'plan_type', '') || ' ' || COALESCE(to_jsonb(p)->>'subscription_tier', '')) LIKE '%appsumo%') AS flagged,
         EXISTS (SELECT 1 FROM public.appsumo_codes c
                 WHERE (COALESCE((to_jsonb(c)->>'is_redeemed')::boolean, false) OR lower(COALESCE(to_jsonb(c)->>'status', '')) = 'redeemed')
                   AND COALESCE(to_jsonb(c)->>'redeemed_by', to_jsonb(c)->>'redeemed_by_user_id', to_jsonb(c)->>'user_id') IN (to_jsonb(p)->>'user_id', to_jsonb(p)->>'id'))     AS has_code
  FROM public.profiles p
) s;

\echo '--- B2. flagged profiles by label (counts) ---'
SELECT COALESCE(NULLIF(to_jsonb(p)->>'plan_type', ''), '(empty)')  AS plan_type,
       COALESCE(NULLIF(to_jsonb(p)->>'appsumo_tier', ''), '-')     AS appsumo_tier,
       count(*)                                                    AS profiles
FROM public.profiles p
WHERE COALESCE((to_jsonb(p)->>'is_appsumo')::boolean, false)
   OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_tier', '')::numeric, 0) > 0
   OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_plan', ''), '') <> ''
   OR lower(COALESCE(to_jsonb(p)->>'plan_type', '') || ' ' || COALESCE(to_jsonb(p)->>'subscription_tier', '')) LIKE '%appsumo%'
GROUP BY 1, 2 ORDER BY 3 DESC;

\echo '--- E. holders that also have a Paddle subscription / stacked codes ---'
SELECT count(*) FILTER (WHERE COALESCE(to_jsonb(p)->>'paddle_subscription_id', '') <> '')       AS flagged_with_paddle_subscription,
       count(*) FILTER (WHERE COALESCE(NULLIF(to_jsonb(p)->>'appsumo_codes_count', '')::int, 0) > 1) AS flagged_with_stacked_codes
FROM public.profiles p
WHERE COALESCE((to_jsonb(p)->>'is_appsumo')::boolean, false)
   OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_tier', '')::numeric, 0) > 0
   OR COALESCE(NULLIF(to_jsonb(p)->>'appsumo_plan', ''), '') <> ''
   OR lower(COALESCE(to_jsonb(p)->>'plan_type', '') || ' ' || COALESCE(to_jsonb(p)->>'subscription_tier', '')) LIKE '%appsumo%';

\echo '--- F. registry state (after S12 only; empty before) ---'
SELECT CASE WHEN to_regclass('public.appsumo_legacy_holders') IS NULL THEN 'not created yet (S12 not applied)' ELSE 'created' END AS registry;

-- To list the accounts for a manual review, run this by hand (ids only, never e-mails). Left commented on purpose.
-- SELECT to_jsonb(p)->>'user_id' AS user_id, to_jsonb(p)->>'plan_type' AS plan_type, to_jsonb(p)->>'appsumo_tier' AS appsumo_tier
-- FROM public.profiles p WHERE <the flag condition above> AND NOT EXISTS (SELECT 1 FROM public.appsumo_codes c
--   WHERE (COALESCE((to_jsonb(c)->>'is_redeemed')::boolean, false) OR lower(COALESCE(to_jsonb(c)->>'status', '')) = 'redeemed') AND COALESCE(to_jsonb(c)->>'redeemed_by', to_jsonb(c)->>'redeemed_by_user_id', to_jsonb(c)->>'user_id') IN (to_jsonb(p)->>'user_id', to_jsonb(p)->>'id'));
