#!/usr/bin/env node
/**
 * Read-only check of the Paddle SANDBOX configuration against what the code expects.
 *
 *   node --env-file=.env.sandbox scripts/checkPaddleSandbox.mjs
 *
 * Needs PADDLE_API_KEY (a `pdl_sdbx_` key; a live key is refused before any request) and the
 * PADDLE_PRICE_* variables of the Preview/Sandbox environment. It only issues GET requests and never
 * prints a key, a token or a Price ID value. Checks:
 *   1. every plan has a configured Price ID that exists, is active and has the expected amount / interval;
 *   2. the Price IDs are distinct and belong to Sandbox;
 *   3. at least one active notification destination is subscribed to every event the webhook handles
 *      (and, with --expect-url=<origin>, that one of them points at the deployment you are testing).
 */
import { pathToFileURL } from 'node:url';

const API = 'https://sandbox-api.paddle.com';

/** Plan -> [environment variable aliases, expected unit amount in cents, expected billing interval]. */
export const EXPECTED_PRICES = [
  ['Standard monthly', ['PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_STANDARD_MONTHLY'], 899, 'month'],
  ['Standard annual', ['PADDLE_PRICE_STARTER_ANNUAL', 'PADDLE_PRICE_STANDARD_ANNUAL'], 8291, 'year'],
  ['Pro monthly', ['PADDLE_PRICE_PRO_MONTHLY'], 1699, 'month'],
  ['Pro annual', ['PADDLE_PRICE_PRO_ANNUAL'], 15291, 'year'],
  ['Elite monthly', ['PADDLE_PRICE_ELITE_MONTHLY'], 4399, 'month'],
  ['Elite annual', ['PADDLE_PRICE_ELITE_ANNUAL'], 39591, 'year'],
  ['Agency monthly', ['PADDLE_PRICE_AGENCY_MONTHLY', 'PADDLE_PRICE_ENTERPRISE_MONTHLY'], 17899, 'month'],
  ['Agency annual', ['PADDLE_PRICE_AGENCY_ANNUAL', 'PADDLE_PRICE_ENTERPRISE_ANNUAL'], 161091, 'year'],
  ['Single Pass', ['PADDLE_PRICE_SINGLE_PASS', 'PADDLE_PRICE_PASS'], 199, null],
];

/** Events server/billing/webhook.ts acts on. */
export const REQUIRED_EVENTS = [
  'transaction.paid',
  'transaction.completed',
  'transaction.payment_failed',
  'subscription.created',
  'subscription.activated',
  'subscription.updated',
  'subscription.canceled',
  'subscription.paused',
  'subscription.resumed',
  'subscription.past_due',
  'adjustment.created',
  'adjustment.updated',
  'customer.created',
  'customer.updated',
];

export function refuseUnlessSandboxKey(key) {
  if (!key) return 'PADDLE_API_KEY is not set';
  if (key.startsWith('pdl_live_')) return 'refusing to run: PADDLE_API_KEY is a LIVE key (this check is Sandbox only)';
  if (!key.startsWith('pdl_sdbx_')) return 'refusing to run: PADDLE_API_KEY is not a Sandbox key (expected the pdl_sdbx_ prefix)';
  return null;
}

async function get(path, key) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`GET ${path.split('?')[0].replace(/pri_[a-z0-9]+/i, 'pri_…')} -> HTTP ${res.status}`);
  return (await res.json()).data;
}

async function main() {
  const key = (process.env.PADDLE_API_KEY || '').trim();
  const refusal = refuseUnlessSandboxKey(key);
  if (refusal) {
    console.error(`FAIL  ${refusal}`);
    process.exit(2);
  }
  const expectUrl = (process.argv.find((a) => a.startsWith('--expect-url=')) || '').slice('--expect-url='.length).replace(/\/$/, '');
  let failures = 0;
  const report = (ok, label, detail = '') => {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  - ${detail}` : ''}`);
  };

  const seen = new Set();
  for (const [label, names, cents, interval] of EXPECTED_PRICES) {
    const name = names.find((n) => (process.env[n] || '').trim());
    if (!name) {
      report(false, label, `missing environment variable ${names[0]}`);
      continue;
    }
    const id = process.env[name].trim();
    if (!/^pri_[a-z0-9]+$/i.test(id)) {
      report(false, label, `${name} must be a Paddle Price ID (pri_...)`);
      continue;
    }
    if (seen.has(id)) {
      report(false, label, `${name} reuses another plan's Price ID`);
      continue;
    }
    seen.add(id);
    try {
      const price = await get(`/prices/${id}`, key);
      const amount = Number(price.unit_price?.amount);
      const cycle = price.billing_cycle ? `${price.billing_cycle.frequency}${price.billing_cycle.interval}` : null;
      const problems = [];
      if (price.status !== 'active') problems.push(`status is ${price.status}`);
      if (amount !== cents) problems.push(`amount ${amount} cents, expected ${cents}`);
      if (price.unit_price?.currency_code !== 'USD') problems.push('currency is not USD');
      if (interval ? cycle !== `1${interval}` : cycle !== null) problems.push(`billing cycle ${cycle || 'one-time'}`);
      report(problems.length === 0, label, problems.join('; ') || `${name} ok`);
    } catch (err) {
      report(false, label, `${name}: ${err.message}`);
    }
  }

  try {
    const settings = await get('/notification-settings', key);
    const active = settings.filter((s) => s.active);
    report(active.length > 0, 'active notification destination', `${active.length} active`);
    const covering = active.filter((s) => {
      const events = new Set((s.subscribed_events || []).map((e) => e.name));
      return REQUIRED_EVENTS.every((e) => events.has(e));
    });
    report(covering.length > 0, 'a destination is subscribed to every handled event',
      covering.length ? '' : `missing e.g. ${REQUIRED_EVENTS.filter((e) => !(active[0]?.subscribed_events || []).some((x) => x.name === e)).join(', ') || 'n/a'}`);
    if (expectUrl) {
      const hit = active.some((s) => String(s.destination || '').replace(/\/$/, '').startsWith(expectUrl)
        && String(s.destination).includes('/api/billing/webhook'));
      report(hit, `a destination points at ${expectUrl}`, hit ? '' : 'update the Sandbox notification destination to this deployment');
    }
  } catch (err) {
    report(false, 'notification destinations', err.message);
  }

  console.log(failures ? `\n${failures} blocking problem(s).` : '\nSandbox Paddle configuration matches the code.');
  process.exit(failures ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`FAIL  ${err.message}`);
    process.exit(1);
  });
}
