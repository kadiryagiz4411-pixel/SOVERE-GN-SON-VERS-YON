-- Additive Paddle billing columns.
-- Legacy ls_* / lemonsqueezy tables are left in place so existing rows
-- and historical affiliate inserts keep working.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS paddle_customer_id text,
  ADD COLUMN IF NOT EXISTS paddle_subscription_id text,
  ADD COLUMN IF NOT EXISTS paddle_transaction_id text;

CREATE INDEX IF NOT EXISTS idx_profiles_paddle_customer
  ON public.profiles (paddle_customer_id)
  WHERE paddle_customer_id IS NOT NULL;
