-- READ-ONLY verification after the single Sandbox payment. Sandbox project (wnhbcljjbsmdjyyrhljd) ONLY.
-- Replace TEST_BUYER_EMAIL once (the throw-away Sandbox test user). Nothing else is read; no other user's data is shown.

with buyer as (
  select u.id from auth.users u where lower(u.email) = lower('TEST_BUYER_EMAIL')
)
select 'A PROFILE' as section, 'entitlement fields' as item,
       jsonb_build_object(
         'plan_type', p.plan_type, 'subscription_tier', p.subscription_tier, 'subscription_status', p.subscription_status,
         'remaining_credits', p.remaining_credits, 'single_pass_credits', p.single_pass_credits,
         'has_paddle_customer_id', p.paddle_customer_id is not null, 'has_paddle_subscription_id', p.paddle_subscription_id is not null,
         'paddle_price_id', p.paddle_price_id, 'paddle_subscription_status', p.paddle_subscription_status,
         'has_subscription_version', p.paddle_subscription_version is not null,
         'past_due_since', p.past_due_since, 'app_paused', p.app_paused) as detail
from public.profiles p where p.id in (select id from buyer)
union all
select 'B EVENTS (last 2 h, this buyer)', event_type || ' x' || count(*)::text, jsonb_build_object('first', min(created_at), 'last', max(created_at))
from public.billing_events
where created_at > now() - interval '2 hours' and user_id in (select id from buyer)
group by event_type
union all
select 'C DUPLICATE EVENT IDS (must be none)', provider || '/' || event_id, jsonb_build_object('copies', count(*))
from public.billing_events group by provider, event_id having count(*) > 1
union all
select 'D CREDIT GRANT KEYS (one per period)', count(*)::text || ' key(s) for this buyer', '{}'::jsonb
from public.billing_fulfillment_keys k
where exists (select 1 from public.profiles p where p.id in (select id from buyer) and p.paddle_subscription_id is not null and k.grant_key like '%' || p.paddle_subscription_id || '%')
union all
select 'E PENDING (guest) PURCHASES', 'rows for this e-mail', jsonb_build_object('count', (select count(*) from public.pending_upgrades where lower(email) = lower('TEST_BUYER_EMAIL')))
order by 1, 2;
