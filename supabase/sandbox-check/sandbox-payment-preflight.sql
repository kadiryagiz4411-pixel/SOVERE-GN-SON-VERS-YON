-- READ-ONLY preflight for one Paddle Sandbox payment. Run ONLY against the Sandbox project (wnhbcljjbsmdjyyrhljd).
-- One SELECT over system catalogs plus count(*) of two tables. No write, no function call, no row content, no emails.
-- Result columns: section | item | status | detail     (status: OK | MISSING | WRONG | INFO)

with
need_tables(t) as (values
  ('profiles'), ('billing_events'), ('billing_fulfillment_keys'), ('pending_upgrades'), ('credit_transactions')),
need_profile_cols(c) as (values
  ('plan_type'), ('subscription_tier'), ('subscription_status'), ('remaining_credits'), ('credits_remaining'), ('credits_balance'),
  ('single_pass_credits'), ('paddle_customer_id'), ('paddle_subscription_id'),
  ('past_due_since'),                                                          -- S7
  ('paddle_subscription_status'), ('paddle_subscription_version'), ('app_paused'),  -- S10
  ('paddle_price_id'), ('paddle_product_id'), ('paddle_scheduled_change_action'), ('paddle_scheduled_change_at')),  -- S13
need_event_cols(c) as (values ('provider'), ('event_id'), ('event_type'), ('user_id'), ('email'), ('created_at')),
-- Functions the webhook / checkout / entitlement code calls. They must exist and must NOT be executable by anon / authenticated.
need_server_fns(f) as (values
  ('apply_subscription_entitlements'), ('set_subscription_state'), ('revoke_paddle_purchase'), ('restore_paddle_purchase'),
  ('claim_pending_billing'), ('grant_single_pass'), ('record_paddle_subscription_details')),
need_trigger_fns(f) as (values ('guard_paddle_subscription_details'), ('guard_profile_entitlements')),
-- S9 (b2b_rpc_caller_authorization): the ten functions the migration replaces.
s9_fns(f) as (values
  ('b2b_caller_in_org'), ('add_b2b_credits'), ('consume_b2b_credit'), ('grant_org_admin'), ('get_org_members'),
  ('remove_org_member'), ('redeem_org_license'), ('get_candidates_ranked'), ('search_talent_pool'), ('can_claim_trial')),
fns as (
  select p.oid, p.proname, p.prosecdef,
         has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_exec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
)
select '01 ENVIRONMENT' as section, 'database' as item, 'INFO' as status, current_database() || ' / PostgreSQL ' || current_setting('server_version') as detail
union all
select '01 ENVIRONMENT', 'transaction read-only', 'INFO', current_setting('transaction_read_only')
union all
select '02 TABLES', t, case when to_regclass('public.' || t) is not null then 'OK' else 'MISSING' end, 'public.' || t
from need_tables
union all
select '03 PROFILE COLUMNS', c, case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name=c) then 'OK' else 'MISSING' end, 'public.profiles.' || c
from need_profile_cols
union all
select '04 BILLING_EVENTS COLUMNS', c, case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='billing_events' and column_name=c) then 'OK' else 'MISSING' end, 'public.billing_events.' || c
from need_event_cols
union all
select '05 IDEMPOTENCY', 'unique (provider, event_id) on billing_events',
  case when exists (
    select 1 from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='public' and c.relname='billing_events' and i.indisunique
      and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a where a.attrelid = c.oid and a.attnum = any(i.indkey)) = array['event_id','provider']
  ) then 'OK' else 'MISSING' end,
  'a duplicate delivery must hit this unique key'
union all
select '05 IDEMPOTENCY', 'billing_fulfillment_keys has a unique key',
  case when exists (
    select 1 from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname='public' and c.relname='billing_fulfillment_keys' and i.indisunique
  ) then 'OK' else 'MISSING' end,
  'one credit grant per subscription period'
union all
select '06 SERVER FUNCTIONS', f,
  case when not exists (select 1 from fns where proname = f) then 'MISSING'
       when exists (select 1 from fns where proname = f and (anon_exec or auth_exec)) then 'WRONG'
       else 'OK' end,
  case when not exists (select 1 from fns where proname = f) then 'function not found'
       when exists (select 1 from fns where proname = f and (anon_exec or auth_exec)) then 'anon/authenticated can EXECUTE (must be service-role only)'
       else 'exists, service-role only' end
from need_server_fns
union all
select '07 TRIGGER FUNCTIONS', f, case when exists (select 1 from fns where proname = f) then 'OK' else 'MISSING' end, 'trigger function'
from need_trigger_fns
union all
select '07 TRIGGERS', 'trg_sync_profile_credit_aliases (S6)', case when exists (select 1 from pg_trigger where tgname = 'trg_sync_profile_credit_aliases' and not tgisinternal) then 'OK' else 'MISSING' end, 'credit alias sync'
union all
select '08 S9 FUNCTIONS', f, case when exists (select 1 from fns where proname = f) then 'OK' else 'MISSING' end,
  case when exists (select 1 from fns where proname = f) then 'present' else 'S9 object not found' end
from s9_fns
union all
select '08 S9 SUMMARY', 'functions present (of 10)', case when (select count(*) from fns where proname in (select f from s9_fns)) = 10 then 'OK' else 'WRONG' end,
  (select count(*) from fns where proname in (select f from s9_fns))::text || ' of 10'
union all
select '08 S9 SUMMARY', 'S9 functions executable by anon (must be 0 for caller-checked B2B RPCs)',
  case when (select count(*) from fns where proname in ('add_b2b_credits','consume_b2b_credit','grant_org_admin','get_org_members','remove_org_member','redeem_org_license') and anon_exec) = 0 then 'OK' else 'WRONG' end,
  (select count(*) from fns where proname in ('add_b2b_credits','consume_b2b_credit','grant_org_admin','get_org_members','remove_org_member','redeem_org_license') and anon_exec)::text
union all
select '09 COUNTS', 'auth.users', 'INFO', (select count(*) from auth.users)::text
union all
select '09 COUNTS', 'profiles', 'INFO', (select count(*) from public.profiles)::text
union all
select '09 COUNTS', 'billing_events', 'INFO', case when to_regclass('public.billing_events') is null then 'n/a' else (select count(*) from public.billing_events)::text end
order by 1, 2;
