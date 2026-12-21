-- ============================================================================
-- DRAFT (production bundle step S14). NOT APPLIED to any database.
--
-- Why: the customer-facing credit history (public.credit_transactions) only ever received the signup bonus and the rows
-- written by apply_credit_change / consume_credit. The paths that really move balances (AI reservation and refund, the
-- monthly refill, Paddle subscription and Single Pass grants, refunds) changed the profile columns without a ledger row.
-- The history therefore showed "Welcome bonus +100, balance after 100" forever while the stored balance moved on, and
-- its Added / Spent totals could not match the balance.
--
-- Accounting model (no second balance, no rewrite of history):
--   * Spendable balances stay in the existing profile columns:
--       credits       remaining_credits (= credits_remaining = credits_balance, kept equal by trg_sync_profile_credit_aliases)
--       pass          single_pass_credits            (one pass pays for one action)
--       free_proposal free_proposals_left / free_cv free_cvs_left
--   * credit_transactions is the append-only ledger of every change to those counters. Each row: signed amount, the
--     counter it belongs to (unit), the counter value after the change (balance_after), a type, an optional reference.
--   * Rows are written
--       - explicitly by the AI ledger (ai_action_ledger insert = spend, refund = reversal) with idempotency keys, by
--         apply_credit_change / consume_credit, and by credit_admin_adjust;
--       - by the trigger on profiles for every other change (monthly refill, Paddle grants, Single Pass, refunds,
--         unattributed service writes). The function that makes the change names its reason through a function-level
--         setting so the row says why. Unnamed writers are recorded as 'balance_change'.
--         The setting is application_name = 'sovereign:<reason>' (a standard parameter any role may attach to a function).
--         A custom parameter (sovereign.credit_reason) was tried first and is refused on hosted Supabase: supautils only lets
--         the postgres role ALTER FUNCTION ... SET parameters on its allow-list (SQLSTATE 42501, found by a rolled-back
--         dry run on Production, 2026-12-21).
--     Therefore for every user: sum(amount of unit 'credits' rows) = the credits balance, by construction, from the
--     signup row onward. Anything before that is reported by credit_ledger_reconciliation(), never silently "fixed".
--   * The ledger is immutable: UPDATE and DELETE raise. A correction is a new row (credit_admin_adjust).
--   * Browser roles cannot insert, update or delete ledger rows (privileges revoked; no policy), and cannot read other
--     users' rows (existing SELECT policy: own rows).
--
-- Depends on S0-S13 (billing_lock_profile, billing_canonical_monthly_credits, billing_request_is_end_user,
-- ai_action_ledger, has_role). Idempotent: safe to run twice. No data is deleted or rewritten; no balance changes.
-- Production: only after the rehearsal on a Production clone; see supabase/production-release/README.md.
-- ============================================================================

-- ── 1. Ledger columns and constraints ────────────────────────────────────────
ALTER TABLE public.credit_transactions
  ADD COLUMN IF NOT EXISTS unit            text  NOT NULL DEFAULT 'credits',
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS metadata        jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_transactions_unit_check' AND conrelid = 'public.credit_transactions'::regclass) THEN
    ALTER TABLE public.credit_transactions
      ADD CONSTRAINT credit_transactions_unit_check CHECK (unit IN ('credits', 'pass', 'free_proposal', 'free_cv'));
  END IF;
END $$;

-- One row per idempotency key and user: a replayed grant or settlement cannot add a second row.
CREATE UNIQUE INDEX IF NOT EXISTS credit_transactions_idem_key
  ON public.credit_transactions (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS credit_transactions_user_created_idx
  ON public.credit_transactions (user_id, created_at DESC);

-- A signup bonus exists at most once per account. Created only when no duplicate exists today; otherwise the count is
-- reported and the index is skipped (existing history is never deleted to make it fit).
DO $$
DECLARE
  v_dupes integer;
BEGIN
  SELECT count(*) INTO v_dupes FROM (
    SELECT user_id FROM public.credit_transactions WHERE transaction_type = 'signup_bonus' GROUP BY user_id HAVING count(*) > 1
  ) d;
  IF v_dupes = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS credit_transactions_signup_once
      ON public.credit_transactions (user_id) WHERE transaction_type = 'signup_bonus';
  ELSE
    RAISE WARNING 'credit_transactions_signup_once NOT created: % accounts already have more than one signup_bonus row (review them; nothing was deleted)', v_dupes;
  END IF;
END $$;

-- ── 2. Immutability and write privileges ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.credit_transactions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'CREDIT_LEDGER_IMMUTABLE: record a correcting transaction instead' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS credit_transactions_no_rewrite ON public.credit_transactions;
CREATE TRIGGER credit_transactions_no_rewrite
  BEFORE UPDATE OR DELETE ON public.credit_transactions
  FOR EACH ROW EXECUTE FUNCTION public.credit_transactions_immutable();

REVOKE ALL ON TABLE public.credit_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.credit_transactions TO authenticated;

-- ── 3. The one writer ────────────────────────────────────────────────────────
-- Not callable from the API (no role holds EXECUTE); only SECURITY DEFINER functions of this schema reach it.
CREATE OR REPLACE FUNCTION public.credit_ledger_write(
  _user_id       uuid,
  _amount        integer,
  _unit          text,
  _type          text,
  _balance_after integer,
  _ref_type      text,
  _ref_id        text,
  _description   text,
  _idem          text,
  _metadata      jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF _user_id IS NULL OR _amount IS NULL OR _amount = 0 THEN
    RETURN;
  END IF;
  INSERT INTO public.credit_transactions (
    user_id, amount, balance_after, transaction_type, reference_type, reference_id, description, unit, idempotency_key, metadata
  ) VALUES (
    _user_id, _amount, GREATEST(COALESCE(_balance_after, 0), 0), _type, _ref_type, _ref_id, _description,
    COALESCE(_unit, 'credits'), _idem, COALESCE(_metadata, '{}'::jsonb)
  )
  ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.credit_ledger_write(uuid, integer, text, text, integer, text, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 4. Every counter change on a profile becomes a ledger row ────────────────
CREATE OR REPLACE FUNCTION public.profiles_credit_ledger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app    text := COALESCE(current_setting('application_name', true), '');
  v_reason text := CASE WHEN v_app LIKE 'sovereign:%' THEN substr(v_app, 11) ELSE '' END;
  v_uid    uuid := COALESCE(NEW.user_id, NEW.id);
  v_delta  integer;
  v_type   text;
  v_unit   text;
  v_meta   jsonb;
BEGIN
  -- The calling function writes its own, richer row (AI ledger, apply_credit_change, consume_credit, admin adjustment).
  IF v_reason = 'explicit' THEN
    RETURN NULL;
  END IF;

  FOR v_unit, v_delta IN
    SELECT 'credits',       COALESCE(NEW.remaining_credits, 0)    - COALESCE(OLD.remaining_credits, 0)
    UNION ALL SELECT 'pass',          COALESCE(NEW.single_pass_credits, 0)  - COALESCE(OLD.single_pass_credits, 0)
    UNION ALL SELECT 'free_proposal', COALESCE(NEW.free_proposals_left, 0)  - COALESCE(OLD.free_proposals_left, 0)
    UNION ALL SELECT 'free_cv',       COALESCE(NEW.free_cvs_left, 0)        - COALESCE(OLD.free_cvs_left, 0)
  LOOP
    CONTINUE WHEN v_delta = 0;
    v_type := CASE
      WHEN v_reason = 'monthly_grant'        THEN 'monthly_grant'
      WHEN v_reason = 'subscription_grant'   THEN 'subscription_grant'
      WHEN v_reason = 'single_pass_purchase' THEN 'single_pass_purchase'
      WHEN v_reason = 'billing_claim'        THEN CASE WHEN v_unit = 'pass' THEN 'single_pass_purchase' ELSE 'subscription_grant' END
      WHEN v_reason = 'purchase_refund'      THEN 'purchase_refund'
      WHEN v_reason = 'purchase_restore'     THEN 'purchase_restore'
      WHEN v_reason = 'usage' AND v_delta < 0 THEN 'usage'
      ELSE 'balance_change'
    END;
    v_meta := jsonb_build_object('source', CASE WHEN v_reason = '' THEN 'unattributed' ELSE v_reason END);
    IF v_unit = 'credits' THEN
      v_meta := v_meta || jsonb_build_object('previous_balance', COALESCE(OLD.remaining_credits, 0));
    END IF;
    PERFORM public.credit_ledger_write(
      v_uid, v_delta, v_unit, v_type,
      CASE v_unit
        WHEN 'credits'       THEN NEW.remaining_credits
        WHEN 'pass'          THEN NEW.single_pass_credits
        WHEN 'free_proposal' THEN NEW.free_proposals_left
        ELSE NEW.free_cvs_left
      END,
      'profile', NULL, NULL, NULL, v_meta
    );
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.profiles_credit_ledger() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS zzz_profiles_credit_ledger ON public.profiles;
CREATE TRIGGER zzz_profiles_credit_ledger
  AFTER UPDATE OF remaining_credits, credits_remaining, credits_balance, single_pass_credits, free_proposals_left, free_cvs_left
  ON public.profiles
  FOR EACH ROW
  WHEN (
    OLD.remaining_credits   IS DISTINCT FROM NEW.remaining_credits
    OR OLD.single_pass_credits IS DISTINCT FROM NEW.single_pass_credits
    OR OLD.free_proposals_left IS DISTINCT FROM NEW.free_proposals_left
    OR OLD.free_cvs_left       IS DISTINCT FROM NEW.free_cvs_left
  )
  EXECUTE FUNCTION public.profiles_credit_ledger();

-- ── 5. AI reservations: spend row at reservation, reversal row at refund ─────
-- ai_action_reserve / ai_action_settle (S8) stay as they are; they only change profile counters and ai_action_ledger.
-- The rows below are derived from ai_action_ledger inside the same transaction, so a spend with no ledger row (or a
-- ledger row without a spend) cannot exist. 'commit' keeps the spend row; 'refund' adds the reversal exactly once.
CREATE OR REPLACE FUNCTION public.ai_action_credit_rows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prof   public.profiles%ROWTYPE;
  v_unit   text;
  v_sign   integer;
  v_after  integer;
  v_type   text;
  v_key    text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_sign := -1; v_type := 'ai_spend'; v_key := 'ai:' || NEW.id::text || ':spend';
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'refunded' AND OLD.status IS DISTINCT FROM 'refunded' THEN
    v_sign := 1; v_type := 'ai_refund'; v_key := 'ai:' || NEW.id::text || ':refund';
  ELSE
    RETURN NULL;
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE user_id = NEW.user_id OR id = NEW.user_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_unit := CASE NEW.source
    WHEN 'monthly' THEN 'credits'
    WHEN 'pass'    THEN 'pass'
    WHEN 'free'    THEN CASE NEW.kind WHEN 'cv' THEN 'free_cv' ELSE 'free_proposal' END
  END;
  v_after := CASE v_unit
    WHEN 'credits'       THEN v_prof.remaining_credits
    WHEN 'pass'          THEN v_prof.single_pass_credits
    WHEN 'free_proposal' THEN v_prof.free_proposals_left
    ELSE v_prof.free_cvs_left
  END;

  PERFORM public.credit_ledger_write(
    NEW.user_id,
    v_sign * NEW.amount,
    v_unit,
    v_type,
    v_after,
    NEW.kind,
    NEW.request_id,
    CASE WHEN v_sign < 0 THEN 'AI action ' || NEW.kind ELSE 'Refund: AI action ' || NEW.kind || ' did not complete' END,
    v_key,
    jsonb_build_object('source', NEW.source, 'ai_action_id', NEW.id)
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_action_credit_rows() FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF to_regclass('public.ai_action_ledger') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS ai_action_credit_rows_ins ON public.ai_action_ledger;
    CREATE TRIGGER ai_action_credit_rows_ins AFTER INSERT ON public.ai_action_ledger
      FOR EACH ROW EXECUTE FUNCTION public.ai_action_credit_rows();
    DROP TRIGGER IF EXISTS ai_action_credit_rows_upd ON public.ai_action_ledger;
    CREATE TRIGGER ai_action_credit_rows_upd AFTER UPDATE OF status ON public.ai_action_ledger
      FOR EACH ROW EXECUTE FUNCTION public.ai_action_credit_rows();
  END IF;
END $$;

-- ── 6. Tell the profile trigger why a function changes a counter ─────────────
-- A function-level setting is visible to the trigger for the duration of the call and reverts afterwards. Functions
-- that are not installed are skipped. No function body is rewritten here.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig, m.reason
    FROM pg_proc p
    JOIN (VALUES
      ('apply_credit_change',                 'explicit'),
      ('consume_credit',                      'explicit'),
      ('ai_action_reserve',                   'explicit'),
      ('ai_action_settle',                    'explicit'),
      ('deduct_monthly_credit',               'usage'),
      ('consume_free_allowance',              'usage'),
      ('consume_free_allowance_for_user',     'usage'),
      ('reset_monthly_credits_if_due',        'monthly_grant'),
      ('apply_subscription_entitlements',     'subscription_grant'),
      ('grant_single_pass',                   'single_pass_purchase'),
      ('claim_pending_pass_grants',           'single_pass_purchase'),
      ('claim_pending_billing',               'billing_claim'),
      ('revoke_paddle_purchase',              'purchase_refund'),
      ('restore_paddle_purchase',             'purchase_restore')
    ) AS m(name, reason) ON m.name = p.proname
    WHERE p.pronamespace = 'public'::regnamespace
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET application_name = %L', r.sig, 'sovereign:' || r.reason);
  END LOOP;
END $$;

-- ── 7. Authorised manual correction (append-only) ────────────────────────────
-- Service role only. The actor must hold the admin role; the reason is mandatory and stored. The balance cannot go
-- negative. This is the only way to change a customer's balance by hand, and it leaves a permanent row.
CREATE OR REPLACE FUNCTION public.credit_admin_adjust(
  _target_user_id uuid,
  _delta          integer,
  _reason         text,
  _actor_user_id  uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET application_name = 'sovereign:explicit'
AS $$
DECLARE
  v_row     public.profiles%ROWTYPE;
  v_current integer;
  v_new     integer;
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF _target_user_id IS NULL OR _actor_user_id IS NULL OR _delta IS NULL OR _delta = 0 OR abs(_delta) > 100000 THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT' USING ERRCODE = '22023';
  END IF;
  IF _reason IS NULL OR char_length(btrim(_reason)) < 10 THEN
    RAISE EXCEPTION 'ADJUSTMENT_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF NOT public.has_role(_actor_user_id, 'admin') THEN
    RAISE EXCEPTION 'ACTOR_NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;

  v_row := public.billing_lock_profile(_target_user_id);
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  v_current := public.billing_canonical_monthly_credits(v_row.remaining_credits, v_row.credits_remaining, v_row.credits_balance);
  v_new := v_current + _delta;
  IF v_new < 0 THEN
    RAISE EXCEPTION 'ADJUSTMENT_WOULD_GO_NEGATIVE' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
  SET remaining_credits = v_new, credits_remaining = v_new, credits_balance = v_new, updated_at = now()
  WHERE id = v_row.id;

  PERFORM public.credit_ledger_write(
    _target_user_id, _delta, 'credits', 'admin_adjustment', v_new,
    'admin', _actor_user_id::text, btrim(_reason),
    NULL,
    jsonb_build_object('actor', _actor_user_id, 'previous_balance', v_current)
  );
  RETURN jsonb_build_object('status', 'adjusted', 'balance', v_new);
END;
$$;

REVOKE ALL ON FUNCTION public.credit_admin_adjust(uuid, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_admin_adjust(uuid, integer, text, uuid) TO service_role;

-- ── 8. Read-only reconciliation (operator) ───────────────────────────────────
-- Accounts whose stored credits balance differs from the sum of their credits ledger rows. Ids and numbers only.
-- Historical gaps (balance changes before this migration) appear here; they are corrected only by credit_admin_adjust
-- after review, never automatically.
CREATE OR REPLACE FUNCTION public.credit_ledger_reconciliation(_limit integer DEFAULT 500)
RETURNS TABLE (user_id uuid, balance integer, ledger_sum bigint, difference bigint, ledger_rows bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.billing_request_is_end_user() THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.user_id,
         public.billing_canonical_monthly_credits(p.remaining_credits, p.credits_remaining, p.credits_balance),
         COALESCE(l.s, 0),
         public.billing_canonical_monthly_credits(p.remaining_credits, p.credits_remaining, p.credits_balance) - COALESCE(l.s, 0),
         COALESCE(l.n, 0)
  FROM public.profiles p
  LEFT JOIN (
    SELECT t.user_id, sum(t.amount) AS s, count(*) AS n FROM public.credit_transactions t WHERE t.unit = 'credits' GROUP BY t.user_id
  ) l ON l.user_id = p.user_id
  WHERE public.billing_canonical_monthly_credits(p.remaining_credits, p.credits_remaining, p.credits_balance) <> COALESCE(l.s, 0)
  ORDER BY abs(public.billing_canonical_monthly_credits(p.remaining_credits, p.credits_remaining, p.credits_balance) - COALESCE(l.s, 0)) DESC
  LIMIT GREATEST(1, LEAST(COALESCE(_limit, 500), 5000));
END;
$$;

REVOKE ALL ON FUNCTION public.credit_ledger_reconciliation(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_ledger_reconciliation(integer) TO service_role;

-- ── 9. Signup: the welcome bonus is granted in the SPENDABLE balance, once ───
-- Defect found while building the ledger test: handle_new_user wrote credits_balance = 100 and the ledger row
-- "Welcome bonus +100 / balance after 100", but remaining_credits (the canonical column after trg_sync_profile_credit_aliases)
-- keeps its column default of 50. A new account therefore showed 100 in its history and could spend only 50.
-- The function below is the latest definition (202611140002) with the three balance columns set to the documented 100.
-- Existing accounts are NOT changed: credit_ledger_reconciliation() lists any whose stored balance differs from the history.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_ref TEXT;
  v_name TEXT;
  v_provider TEXT;
BEGIN
  v_ref := new.raw_user_meta_data ->> 'referred_by';
  v_name := COALESCE(
    NULLIF(new.raw_user_meta_data ->> 'full_name', ''),
    NULLIF(new.raw_user_meta_data ->> 'name', ''),
    NULLIF(new.raw_user_meta_data ->> 'given_name', ''),
    split_part(COALESCE(new.email, ''), '@', 1)
  );
  v_provider := COALESCE(new.raw_app_meta_data ->> 'provider', 'email');

  INSERT INTO public.profiles (
    user_id, full_name,
    credits_balance, remaining_credits, credits_remaining,
    free_credits_granted, plan_type, referred_by,
    free_proposals_left, free_cvs_left, auth_provider
  )
  VALUES (
    new.id, v_name,
    100, 100, 100,
    TRUE, 'FREE', v_ref,
    1, 1, v_provider
  )
  ON CONFLICT (user_id) DO NOTHING;

  -- At most one signup bonus per account (also enforced by credit_transactions_signup_once).
  IF NOT EXISTS (
    SELECT 1 FROM public.credit_transactions WHERE user_id = new.id AND transaction_type = 'signup_bonus'
  ) THEN
    INSERT INTO public.credit_transactions (user_id, amount, balance_after, transaction_type, reference_type, description)
    VALUES (new.id, 100, 100, 'signup_bonus', 'system', 'Welcome bonus – 100 credits');
  END IF;

  IF v_ref IS NOT NULL THEN
    UPDATE public.affiliate_codes
    SET total_referrals = total_referrals + 1
    WHERE code = UPPER(v_ref) AND is_active = TRUE;
  END IF;

  BEGIN
    PERFORM public.claim_pending_pass_grants(new.id, new.email);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN new;
END;
$fn$;
-- ── Rollback (manual; the ledger rows written meanwhile are kept) ────────────
--   DROP TRIGGER IF EXISTS zzz_profiles_credit_ledger ON public.profiles;
--   DROP TRIGGER IF EXISTS ai_action_credit_rows_ins ON public.ai_action_ledger;
--   DROP TRIGGER IF EXISTS ai_action_credit_rows_upd ON public.ai_action_ledger;
--   ALTER FUNCTION ... RESET application_name;   -- for each function listed in section 6
