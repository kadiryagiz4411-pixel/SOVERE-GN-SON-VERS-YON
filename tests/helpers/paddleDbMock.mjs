/**
 * In-memory emulation of the billing RPC semantics from
 * supabase/migration-drafts/20261220120000_paddle_state_integrity.sql, for handler-level tests.
 *
 * This is a MOCK. It mirrors the SQL rules (version check, refund marker, app pause, id ownership) so
 * the webhook handler can be exercised without a network. The SQL itself is exercised separately in
 * the isolated PGlite scripts (supabase/migration-drafts/isolated-db) - neither is the Supabase
 * Sandbox, and no test here may be reported as a Sandbox test.
 *
 * The store shape is { profiles: [...], fulfillmentKeys: [string, ...] }.
 */

export function compareVersions(a, b) {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta < tb ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

function reply(status, json) {
  return { status, json };
}

function findProfile(store, userId) {
  return store.profiles.find((row) => row.user_id === userId) || store.profiles.find((row) => row.id === userId);
}

function isAppsumo(profile) {
  return Number(profile.appsumo_tier || 0) >= 1
    || Number(profile.appsumo_codes_count || 0) >= 1
    || `${profile.appsumo_plan || ''} ${profile.plan_type || ''} ${profile.subscription_tier || ''}`.toLowerCase().includes('appsumo');
}

function idHeldByOther(store, profile, column, value) {
  return store.profiles.some((row) => row !== profile && row[column] === value);
}

/** apply_subscription_entitlements(...). `allocate({profile, body, already, paused})` -> credit result. */
export function emulateApply(store, body, allocate) {
  const profile = findProfile(store, body.user_id_input);
  if (!profile) return reply(404, { message: 'PROFILE_NOT_FOUND' });
  if (body.status_input !== 'active' && body.status_input !== 'trialing') {
    return reply(400, { message: 'INVALID_SUBSCRIPTION_STATUS' });
  }
  const sameSub = Boolean(body.subscription_id_input) && profile.paddle_subscription_id === body.subscription_id_input;
  if (body.version_input && sameSub && profile.paddle_subscription_version
    && compareVersions(body.version_input, profile.paddle_subscription_version) < 0) {
    return reply(200, { reason: 'stale', applied: false });
  }
  const grantKey = String(body.grant_key_input || '');
  if (grantKey && store.fulfillmentKeys.includes(`refund:${grantKey}`)) {
    return reply(200, { reason: 'refunded', applied: false });
  }

  const paddlePaused = profile.paddle_subscription_status === 'paused';
  const paused = profile.app_paused === true
    || profile.is_account_paused === true && !paddlePaused
    || (profile.subscription_status === 'paused' && !paddlePaused);
  const already = Boolean(grantKey) && store.fulfillmentKeys.includes(grantKey);
  if (grantKey && !already && !paused) store.fulfillmentKeys.push(grantKey);

  const allocated = allocate({ profile, body, already, paused });
  const agency = body.plan_input === 'B2B_ENTERPRISE';
  profile.plan_type = body.plan_input;
  profile.subscription_plan = body.plan_input;
  profile.subscription_tier = agency ? 'enterprise' : body.plan_input;
  profile.subscription_status = paused ? 'paused' : body.status_input;
  profile.billing_period = body.period_input === 'yearly' ? 'yearly' : 'monthly';
  profile.monthly_credit_limit = allocated.monthlyCreditLimit;
  if (allocated.reason !== 'duplicate') {
    profile.remaining_credits = allocated.remainingCredits;
    profile.credits_remaining = allocated.remainingCredits;
    profile.credits_balance = allocated.remainingCredits;
  }
  if (body.customer_id_input && !idHeldByOther(store, profile, 'paddle_customer_id', body.customer_id_input)) {
    profile.paddle_customer_id = body.customer_id_input;
  }
  if (body.subscription_id_input && !idHeldByOther(store, profile, 'paddle_subscription_id', body.subscription_id_input)) {
    profile.paddle_subscription_id = body.subscription_id_input;
  }
  profile.paddle_subscription_status = body.status_input;
  if (body.version_input) profile.paddle_subscription_version = body.version_input;
  profile.app_paused = paused;
  profile.is_account_paused = paused;
  if (agency) {
    profile.b2b_access = true;
    profile.b2b_subscription_status = 'active';
  }
  return reply(200, {
    reason: allocated.reason,
    applied: true,
    paused,
    plan: body.plan_input,
    monthly_credit_limit: allocated.monthlyCreditLimit,
    remaining_credits: allocated.remainingCredits,
  });
}

/** set_subscription_state(...): past_due / paused / canceled for the current subscription only. */
export function emulateSetState(store, body) {
  const profile = findProfile(store, body.user_id_input);
  if (!profile) return reply(404, { message: 'PROFILE_NOT_FOUND' });
  if (!['past_due', 'paused', 'canceled'].includes(body.status_input)) {
    return reply(400, { message: 'INVALID_SUBSCRIPTION_STATUS' });
  }
  if (isAppsumo(profile)) return reply(200, { result: 'appsumo_skipped' });
  if (!body.subscription_id_input) return reply(200, { result: 'not_current_subscription' });
  const paid = (plan) => ['standard', 'pro', 'elite', 'B2B_ENTERPRISE'].includes(String(plan || ''));
  if (!profile.paddle_subscription_id) {
    // A paid profile without a stored subscription id adopts it; any other profile ignores the event.
    if (!paid(profile.plan_type) && !paid(profile.subscription_plan)) return reply(200, { result: 'not_current_subscription' });
    if (!idHeldByOther(store, profile, 'paddle_subscription_id', body.subscription_id_input)) {
      profile.paddle_subscription_id = body.subscription_id_input;
    }
  } else if (profile.paddle_subscription_id !== body.subscription_id_input) {
    return reply(200, { result: 'not_current_subscription' });
  }
  if (body.version_input && profile.paddle_subscription_version
    && compareVersions(body.version_input, profile.paddle_subscription_version) < 0) {
    return reply(200, { result: 'stale' });
  }
  const paddlePaused = profile.paddle_subscription_status === 'paused';
  const priorAppPause = profile.app_paused === true || (profile.subscription_status === 'paused' && !paddlePaused);
  profile.subscription_status = body.status_input;
  profile.paddle_subscription_status = body.status_input;
  if (body.version_input) profile.paddle_subscription_version = body.version_input;
  profile.is_account_paused = body.status_input === 'paused';
  profile.app_paused = body.status_input === 'canceled' ? false : priorAppPause;
  if (body.agency_input) {
    profile.b2b_access = false;
    if (['past_due', 'canceled'].includes(body.status_input)) profile.b2b_subscription_status = body.status_input;
  }
  return reply(200, { result: 'updated' });
}

/** revoke_paddle_purchase(...) for subscriptions and Single Pass. */
export function emulateRevoke(store, body) {
  if (body.kind_input === 'subscription') {
    const key = `refund:${body.grant_key_input}`;
    const fresh = !store.fulfillmentKeys.includes(key);
    if (fresh) store.fulfillmentKeys.push(key);
    let result = 'recorded';
    if (body.current_period_input && fresh) {
      for (const row of store.upgrades || []) {
        if (row.sale_id === body.subscription_id_input && !row.processed) row.processed = true;
      }
      const profile = body.user_id_input ? findProfile(store, body.user_id_input) : null;
      if (profile && profile.paddle_subscription_id === body.subscription_id_input && !isAppsumo(profile)) {
        profile.subscription_status = 'canceled';
        profile.paddle_subscription_status = 'refunded';
        profile.is_account_paused = false;
        profile.app_paused = false;
        if (body.agency_input) {
          profile.b2b_access = false;
          profile.b2b_subscription_status = 'canceled';
        }
        result = 'revoked';
      }
    }
    return reply(200, { result: fresh ? result : 'already_recorded' });
  }
  const marker = `refund:single_pass:${body.transaction_id_input}`;
  if (store.fulfillmentKeys.includes(marker)) return reply(200, { result: 'already_recorded' });
  store.fulfillmentKeys.push(marker);
  const grantKey = `single_pass:${body.transaction_id_input}`;
  if (!store.fulfillmentKeys.includes(grantKey)) {
    store.fulfillmentKeys.push(grantKey); // blocks a later grant of the refunded pass
    return reply(200, { result: 'blocked_before_grant' });
  }
  const profile = body.user_id_input ? findProfile(store, body.user_id_input) : null;
  if (profile && Number(profile.single_pass_credits || 0) > 0) {
    profile.single_pass_credits -= 1;
    return reply(200, { result: 'revoked' });
  }
  return reply(200, { result: 'already_used' });
}

export function emulateRestore(store, body) {
  const key = `refund:${body.grant_key_input}`;
  const index = store.fulfillmentKeys.indexOf(key);
  if (index >= 0) store.fulfillmentKeys.splice(index, 1);
  return reply(200, null);
}
